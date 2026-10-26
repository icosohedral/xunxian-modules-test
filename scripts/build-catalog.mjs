import { access, mkdir, open, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { readAnimationNotes } from './read-animation-notes.mjs';

const root = process.cwd();
const assetsRoot = path.join(root, 'assets');
const modelsRoot = path.join(assetsRoot, 'cha', 'special');
const shareRoot = path.join(assetsRoot, 'cha', 'share');
const outputPath = path.join(root, 'public', 'model-catalog.json');
const supportedFormats = new Set([17, 23, 31, 81, 87, 95]);

async function collectFiles(directory, prefix = '') {
  const entries = await readdir(directory, { withFileTypes: true });
  const result = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) result.push(...await collectFiles(path.join(directory, entry.name), relative));
    else result.push(relative);
  }
  return result;
}

async function readPmfFormat(filename) {
  const handle = await open(filename, 'r');
  try {
    const buffer = Buffer.alloc(20);
    await handle.read(buffer, 0, buffer.length, 0);
    return buffer.length >= 16 ? buffer.readUInt32LE(12) : -1;
  } finally {
    await handle.close();
  }
}

async function referencedResourceExists(base, config, tagName) {
  if (!config) return false;
  try {
    const text = new TextDecoder('utf-16le').decode(await readFile(path.join(base, config)));
    const reference = text.match(new RegExp(`<${tagName}>([^<]+)</${tagName}>`, 'i'))?.[1];
    if (!reference) return false;
    const filename = resolveAssetReference(reference);
    if (!filename) return false;
    await access(filename);
    return true;
  } catch {
    return false;
  }
}

function animationPart(name) {
  const segmented = name.match(/^(.*)_(ca|hd|tk)$/i);
  return { name: segmented?.[1] ?? name, segment: segmented?.[2]?.toLowerCase() ?? 'full' };
}

function resolveAssetReference(reference) {
  const normalized = reference.replaceAll('\\', '/');
  const lower = normalized.toLowerCase();
  const shareMarker = '/cha/share/';
  const specialMarker = '/cha/special/';
  if (lower.includes(shareMarker)) return path.join(shareRoot, normalized.slice(lower.indexOf(shareMarker) + shareMarker.length));
  if (lower.includes(specialMarker)) return path.join(modelsRoot, normalized.slice(lower.indexOf(specialMarker) + specialMarker.length));
  return null;
}

async function findAnimationAliases(base, config) {
  const text = new TextDecoder('utf-16le').decode(await readFile(path.join(base, config)));
  const logical = new Map();
  const tags = [...text.matchAll(/<Animation\b[^>]*>/gi)].map((match) => match[0]);
  await Promise.all(tags.map(async (tag) => {
    const attributes = Object.fromEntries([...tag.matchAll(/(\w+)="([^"]*)"/g)].map((match) => [match[1], match[2]]));
    const filename = resolveAssetReference(attributes.AnimationFile ?? '');
    if (!attributes.Name || !filename) return;
    let size;
    try { size = (await stat(filename)).size; } catch { return; }
    const part = animationPart(attributes.Name);
    const entries = logical.get(part.name) ?? [];
    entries.push({ filename, segment: part.segment, size });
    logical.set(part.name, entries);
  }));

  const byShape = new Map();
  for (const [name, parts] of logical) {
    const shape = parts.sort((a, b) => a.segment.localeCompare(b.segment)).map((part) => `${part.segment}:${part.size}`).join('|');
    const candidates = byShape.get(shape) ?? [];
    candidates.push({ name, parts });
    byShape.set(shape, candidates);
  }

  const aliases = {};
  for (const candidates of byShape.values()) {
    if (candidates.length < 2) continue;
    const byContent = new Map();
    for (let start = 0; start < candidates.length; start += 16) {
      const batch = candidates.slice(start, start + 16);
      const signatures = await Promise.all(batch.map(async (candidate) => {
        const hash = createHash('sha256');
        const contents = await Promise.all(candidate.parts.map((part) => readFile(part.filename)));
        candidate.parts.forEach((part, index) => {
          hash.update(part.segment);
          hash.update(contents[index]);
        });
        return hash.digest('hex');
      }));
      signatures.forEach((signature, index) => {
        const matches = byContent.get(signature) ?? [];
        matches.push(batch[index].name);
        byContent.set(signature, matches);
      });
    }
    for (const matches of byContent.values()) {
      if (matches.length < 2) continue;
      matches.sort((a, b) => a.localeCompare(b));
      for (const alias of matches.slice(1)) aliases[alias] = matches[0];
    }
  }
  return aliases;
}

const directories = (await readdir(modelsRoot, { withFileTypes: true }))
  .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
  .sort((a, b) => a.name.localeCompare(b.name));

const { animationLabels, actionPrefixNotes } = await readAnimationNotes(root);

const models = [];
for (const directory of directories) {
  const base = path.join(modelsRoot, directory.name);
  const files = await collectFiles(base);
  const byExtension = (extension) => files.filter((file) => file.toLowerCase().endsWith(extension));
  const configs = byExtension('.cct').sort();
  const meshes = byExtension('.pmf');
  const skeletons = byExtension('.psf');
  const materials = byExtension('.cmf');
  const textures = byExtension('.dds');
  const animations = byExtension('.paf');
  const format = meshes.length ? await readPmfFormat(path.join(base, meshes[0])) : -1;
  const config = configs.find((file) => path.basename(file, '.cct').toLowerCase() === directory.name.toLowerCase()) ?? configs[0] ?? '';
  const hasMaterial = materials.length > 0 || await referencedResourceExists(base, config, 'Material');
  const hasSkeleton = skeletons.length > 0 || await referencedResourceExists(base, config, 'Skeleton');
  const complete = configs.length > 0 && meshes.length > 0 && hasSkeleton && hasMaterial && textures.length > 0;
  const animationAliases = config ? await findAnimationAliases(base, config) : {};
  models.push({
    id: directory.name,
    assetPath: `cha/special/${directory.name}`,
    category: directory.name.split('_', 1)[0],
    config,
    configVariants: configs,
    counts: { configs: configs.length, meshes: meshes.length, materials: materials.length, skeletons: skeletons.length, textures: textures.length, animations: animations.length },
    format,
    complete,
    supported: complete && supportedFormats.has(format),
    animationAliases,
  });
}

const summary = {
  generatedAt: new Date().toISOString(),
  total: models.length,
  complete: models.filter((model) => model.complete).length,
  supported: models.filter((model) => model.supported).length,
};
await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify({ summary, animationLabels, actionPrefixNotes, models })}\n`);
console.log(`模型目录：${summary.total}，完整：${summary.complete}，已知 PMF 格式候选：${summary.supported}`);
