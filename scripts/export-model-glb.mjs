import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { parsePaf, parsePmf, parsePsf } from '../src/parsers.ts';

const projectRoot = path.resolve(import.meta.dirname, '..');
const assetsRoot = path.join(projectRoot, 'assets');

// GLTFExporter uses FileReader for its final binary Blob, including in Node.
globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend?.();
  }
};

function xmlText(filename) {
  const bytes = fs.readFileSync(filename);
  return new TextDecoder('utf-16le').decode(bytes).replace(/^\uFEFF/, '');
}

function decodeXml(value) {
  return value.replace(/&(?:amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);/gi, (entity) => {
    const named = { '&amp;': '&', '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>' };
    if (named[entity.toLowerCase()]) return named[entity.toLowerCase()];
    const hex = entity.toLowerCase().startsWith('&#x');
    return String.fromCodePoint(Number.parseInt(entity.slice(hex ? 3 : 2, -1), hex ? 16 : 10));
  });
}

function elementText(xml, name) {
  const value = xml.match(new RegExp(`<${name}\\b[^>]*>([^<]*)</${name}>`, 'i'))?.[1];
  return value === undefined ? null : decodeXml(value.trim());
}

function attributes(tag) {
  return Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)]
    .map((match) => [match[1], decodeXml(match[2])]));
}

function assetFile(reference) {
  const normalized = reference.replaceAll('\\', '/');
  const marker = '/cha/';
  const markerAt = normalized.toLowerCase().indexOf(marker);
  if (markerAt < 0) throw new Error(`不是 cha 资源路径：${reference}`);
  const filename = path.resolve(assetsRoot, normalized.slice(markerAt + 1));
  if (!filename.startsWith(`${assetsRoot}${path.sep}`)) throw new Error(`资源路径越界：${reference}`);
  if (!fs.existsSync(filename)) throw new Error(`资源不存在：${filename}`);
  return filename;
}

function buffer(filename) {
  const bytes = fs.readFileSync(filename);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

async function animationClip(modelDir, animation, skeleton, animationFiles) {
  if (!animation) return null;
  const directory = path.join(modelDir, 'animation');
  const exact = path.join(directory, `${animation}.paf`);
  const files = animationFiles?.length ? animationFiles : fs.existsSync(exact)
    ? [exact]
    : ['ca', 'hd', 'tk'].map((segment) => path.join(directory, `${animation}_${segment}.paf`))
      .filter((filename) => fs.existsSync(filename));
  if (!files.length) throw new Error(`找不到 PAF 动画：${animation}`);
  const clips = await Promise.all(files.map(async (filename) => {
    if (filename.toLowerCase().endsWith('.paf')) return parsePaf(buffer(filename), skeleton, path.basename(filename, '.paf'));
    if (!filename.toLowerCase().endsWith('.glb')) throw new Error(`不支持的动画文件：${filename}`);
    const gltf = await new GLTFLoader().parseAsync(buffer(filename), '');
    const clip = gltf.animations[0];
    if (!clip) throw new Error(`GLB 中没有动画：${filename}`);
    const names = new Map(skeleton.bones.map((bone) => [bone.name.replaceAll(' ', '_'), bone.name]));
    const tracks = clip.tracks.map((track) => {
      const dot = track.name.lastIndexOf('.');
      const name = names.get(track.name.slice(0, dot));
      if (dot < 0 || !name) throw new Error(`GLB 动画骨骼与 PSF 不匹配：${track.name}`);
      const mapped = track.clone();
      mapped.name = `${name}${track.name.slice(dot)}`;
      return mapped;
    });
    return new THREE.AnimationClip(path.basename(filename, '.glb'), clip.duration, tracks);
  }));
  const tracks = clips.flatMap((clip) => clip.tracks);
  const names = tracks.map((track) => track.name);
  if (new Set(names).size !== names.length) throw new Error(`动画 ${animation} 的分段骨骼轨道重复，无法合并`);
  console.log(`动画源：${files.map((filename) => path.basename(filename)).join(' + ')}`);
  return new THREE.AnimationClip(animation, Math.max(...clips.map((clip) => clip.duration)), tracks);
}

function pad(bytes, fill = 0) {
  const count = (4 - bytes.length % 4) % 4;
  return count ? Buffer.concat([bytes, Buffer.alloc(count, fill)]) : bytes;
}

function embedTextures(glbBytes, imageFiles, materialsByName) {
  const jsonLength = glbBytes.readUInt32LE(12);
  const gltf = JSON.parse(glbBytes.subarray(20, 20 + jsonLength).toString('utf8'));
  const binHeader = 20 + jsonLength;
  const binLength = glbBytes.readUInt32LE(binHeader);
  const chunks = [glbBytes.subarray(binHeader + 8, binHeader + 8 + binLength)];
  let offset = chunks[0].length;
  const textureIndices = new Map();
  gltf.images ??= [];
  gltf.textures ??= [];
  gltf.samplers ??= [];
  const sampler = gltf.samplers.push({ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }) - 1;

  for (const [source, png] of imageFiles) {
    const bytes = fs.readFileSync(png);
    const view = gltf.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length }) - 1;
    const image = gltf.images.push({ name: path.basename(source, '.dds'), bufferView: view, mimeType: 'image/png' }) - 1;
    const texture = gltf.textures.push({ source: image, sampler }) - 1;
    textureIndices.set(source, texture);
    const padded = pad(bytes);
    chunks.push(padded);
    offset += padded.length;
  }

  for (const material of gltf.materials ?? []) {
    const source = materialsByName.get(material.name);
    if (!source) continue;
    material.pbrMetallicRoughness ??= {};
    material.pbrMetallicRoughness.baseColorTexture = { index: textureIndices.get(source), texCoord: 0 };
    material.pbrMetallicRoughness.metallicFactor = 0;
    material.pbrMetallicRoughness.roughnessFactor = 1;
    material.alphaMode = 'MASK';
    material.alphaCutoff = 0.5;
  }

  const binary = Buffer.concat(chunks);
  gltf.buffers[0].byteLength = binary.length;
  const json = pad(Buffer.from(JSON.stringify(gltf)), 0x20);
  const result = Buffer.alloc(12 + 8 + json.length + 8 + binary.length);
  result.writeUInt32LE(0x46546c67, 0);
  result.writeUInt32LE(2, 4);
  result.writeUInt32LE(result.length, 8);
  result.writeUInt32LE(json.length, 12);
  result.writeUInt32LE(0x4e4f534a, 16);
  json.copy(result, 20);
  const outputBinHeader = 20 + json.length;
  result.writeUInt32LE(binary.length, outputBinHeader);
  result.writeUInt32LE(0x004e4942, outputBinHeader + 4);
  binary.copy(result, outputBinHeader + 8);
  return result;
}

export async function exportModel({ model, cct = model, parts, animation, animationFiles, output }) {
  if (!/^[\w-]+$/.test(model) || !/^[\w-]+(?:\.cct)?$/.test(cct)) {
    throw new Error('model/cct 只能是目录名或 CCT 文件名，不能包含路径');
  }
  if (!parts?.length) throw new Error('请用 --parts 指定至少一个 CCT 部件名');
  if (animation && !/^[\w-]+$/.test(animation)) throw new Error('animation 只能是 PAF 文件名，不能包含路径');
  const names = [...new Set(parts)];
  const modelDir = path.join(assetsRoot, 'cha', 'special', model);
  const cctBase = cct.replace(/\.cct$/i, '');
  const cctFile = path.join(modelDir, 'config', `${cctBase}.cct`);
  if (!fs.existsSync(cctFile)) throw new Error(`找不到 CCT：${cctFile}`);
  const config = xmlText(cctFile);
  const skeletonFile = assetFile(elementText(config, 'Skeleton') ?? '');
  const materialFile = assetFile(elementText(config, 'Material') ?? '');
  const scaling = Number(elementText(config, 'Scaling') ?? 1);
  const modelEntries = [...config.matchAll(/<Model\b[^>]*\/?\s*>/gi)]
    .map((match) => attributes(match[0]));
  const models = new Map(modelEntries.map((entry) => [entry.Name.toLowerCase(), entry]));
  const materialsXml = xmlText(materialFile);
  const materials = new Map([...materialsXml.matchAll(/<Material\b[^>]*>\s*([\s\S]*?)<\/Material>/gi)]
    .map((match) => {
      const entry = attributes(match[0].slice(0, match[0].indexOf('>') + 1));
      return [entry.Name.toLowerCase(), {
        ...entry,
        texture: elementText(match[1], 'BaseMap0'),
        diffuse: elementText(match[1], 'Diffuse'),
      }];
    }));

  const psf = parsePsf(buffer(skeletonFile));
  const clip = await animationClip(modelDir, animation, psf, animationFiles);
  const root = new THREE.Group();
  root.name = model;
  root.scale.setScalar(Number.isFinite(scaling) && scaling > 0 ? scaling : 1);
  const bones = psf.bones.map((entry) => {
    const bone = new THREE.Bone();
    bone.name = entry.name;
    bone.position.fromArray(entry.position);
    bone.quaternion.fromArray(entry.quaternion);
    return bone;
  });
  psf.bones.forEach((entry, index) => {
    if (entry.parent >= 0) bones[entry.parent].add(bones[index]);
    else root.add(bones[index]);
  });
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  skeleton.calculateInverses();

  const resolvedMaterials = new Map();
  const neededImages = new Set();
  for (const requested of names) {
    const part = models.get(requested.toLowerCase());
    if (!part) throw new Error(`CCT 中没有部件：${requested}`);
    const material = materials.get((part.MatName ?? '').toLowerCase());
    if (!material) throw new Error(`CMF 中没有材质：${part.MatName}`);
    const textureFile = assetFile(material.texture ?? '');
    const geometry = parsePmf(buffer(assetFile(part.MeshFile ?? '')));
    const diffuse = (material.diffuse ?? '1,1,1').split(',').slice(0, 3).map(Number);
    const surface = new THREE.MeshStandardMaterial({
      name: part.MatName,
      color: new THREE.Color(...diffuse),
      metalness: 0,
      roughness: 1,
      side: part.MeshDual === 'Yes' ? THREE.DoubleSide : THREE.FrontSide,
    });
    const mesh = new THREE.SkinnedMesh(geometry, surface);
    mesh.name = part.Name;
    root.add(mesh);
    root.updateMatrixWorld(true);
    mesh.bind(skeleton, new THREE.Matrix4());
    resolvedMaterials.set(part.MatName, textureFile);
    neededImages.add(textureFile);
    console.log(`${part.Name}: ${geometry.getAttribute('position').count} 顶点，${geometry.index.count / 3} 面`);
  }

  const outputDir = path.resolve(output ?? path.join(projectRoot, 'generated', 'editable-parts', model));
  fs.mkdirSync(outputDir, { recursive: true });
  const convertedImages = new Map();
  for (const source of neededImages) {
    const imageFile = path.join(outputDir, `${path.basename(source, '.dds')}.png`);
    const converted = spawnSync('magick', [source, imageFile], { encoding: 'utf8' });
    if (converted.status !== 0) throw new Error(`DDS 转 PNG 失败：${source}\n${converted.stderr || converted.error}`);
    convertedImages.set(source, imageFile);
  }
  const exporter = new GLTFExporter();
  const raw = Buffer.from(await exporter.parseAsync(root, {
    binary: true,
    onlyVisible: false,
    animations: clip ? [clip] : [],
  }));
  const filename = `${cctBase}__${names.join('+')}${animation ? `__${animation}` : ''}.glb`;
  const glbFile = path.join(outputDir, filename);
  fs.writeFileSync(glbFile, embedTextures(raw, convertedImages, resolvedMaterials));
  console.log(`GLB：${glbFile}`);
  console.log(`骨骼：${bones.length} 根；贴图：${convertedImages.size} 张`);
  if (clip) console.log(`动画：${animation}，${clip.duration.toFixed(3)} 秒`);
  return glbFile;
}

function cliArguments(args) {
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (!['--model', '--cct', '--parts', '--animation', '--output'].includes(key) || !args[i + 1]) {
      throw new Error(`无法识别参数 ${key}；用法：node scripts/export-model-glb.mjs --model 目录名 --cct CCT名 --parts 部件1,部件2 [--animation 动画名]`);
    }
    options[key.slice(2)] = args[++i];
  }
  if (!options.model) throw new Error('缺少 --model');
  options.parts = options.parts?.split(',').map((name) => name.trim()).filter(Boolean);
  return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  exportModel(cliArguments(process.argv.slice(2))).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
