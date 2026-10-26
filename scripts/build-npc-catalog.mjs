import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const mbRoot = path.join(root, 'assets', 'mb_data');
const serverRoot = path.resolve(root, '..', 'xunxian-dpk-test', 'server_dpk', 'mb_server_unpacked', 'server');
const outputRoot = path.join(root, 'public', 'npc-catalog');
const decode = (bytes) => new TextDecoder('gb18030').decode(bytes);
const rows = (text) => text.split(/\r?\n/).filter((line) => line.trim()).map((line) => line.split('\t'));
const [characters, appearances] = await Promise.all(['cha_list', 'cha_pic'].map(async (name) =>
  rows(decode(await readFile(path.join(mbRoot, `${name}.txt`))))));
const byCharacterId = new Map(characters.filter((row) => row[1]).map((row) => [row[1], row]));
const byAppearanceId = new Map(appearances.filter((row) => row[1]).map((row) => [row[1], row]));
const refreshByAlias = new Map();

async function addRefreshFile(filename, source) {
  const records = rows(decode(await readFile(filename)));
  for (const row of records.slice(1)) {
    const alias = row[7]?.trim().toLowerCase();
    const characterId = row[2]?.trim();
    if (!alias || !characterId) continue;
    const list = refreshByAlias.get(alias) ?? [];
    list.push({ characterId, source });
    refreshByAlias.set(alias, list);
  }
}

for (const kind of ['area_refresh', 'still_refresh']) {
  const directory = path.join(serverRoot, kind);
  if (!existsSync(directory)) continue;
  for (const file of await readdir(directory)) {
    if (file.endsWith('.txt')) await addRefreshFile(path.join(directory, file), `${kind}/${path.basename(file, '.txt')}`);
  }
}
// Keep the supplied small-village table usable when the unpacked server is absent.
if (!existsSync(path.join(serverRoot, 'area_refresh', 'nhx_xsc.txt'))) {
  await addRefreshFile(path.join(mbRoot, 'nhx_xsc.txt'), 'area_refresh/nhx_xsc');
}

await mkdir(outputRoot, { recursive: true });
let sceneCount = 0;
let mappedCount = 0;
let ambiguousCount = 0;
for (const scene of await readdir(path.join(root, 'assets', 'scn'), { withFileTypes: true })) {
  if (!scene.isDirectory()) continue;
  const markerFile = path.join(root, 'assets', 'scn', scene.name, 'mark.xml');
  if (!existsSync(markerFile)) continue;
  const bytes = await readFile(markerFile);
  const xml = bytes[0] === 0xff && bytes[1] === 0xfe
    ? new TextDecoder('utf-16le').decode(bytes) : new TextDecoder('utf-8').decode(bytes);
  const aliases = new Set([...xml.matchAll(/<value\b[^>]*>([\s\S]*?)<\/value>/gi)]
    .filter((match) => /<Type>\s*NPC\s*<\/Type>/i.test(match[1]))
    .map((match) => match[1].match(/<Alias>\s*([^<]+)\s*<\/Alias>/i)?.[1]?.trim().toLowerCase())
    .filter(Boolean));
  const entries = [];
  for (const alias of aliases) {
    const references = refreshByAlias.get(alias) ?? [];
    const preferredSource = scene.name === 'fb_xiaosangcun' ? 'nhx_xsc' : scene.name;
    const local = references.filter((reference) => reference.source.split('/')[1] === preferredSource);
    const candidates = local.length ? local : references;
    const ids = [...new Set(candidates.map((candidate) => candidate.characterId))];
    if (ids.length > 1) { ambiguousCount++; continue; }
    if (!ids.length) continue;
    const character = byCharacterId.get(ids[0]);
    const appearanceId = character?.[5]?.trim();
    const appearance = byAppearanceId.get(appearanceId);
    const cct = appearance?.[2]?.replaceAll('\\', '/').toLowerCase();
    if (!character || !appearance || !cct || !existsSync(path.join(root, 'assets', 'cha', cct))) continue;
    entries.push({
      alias, characterId: ids[0], name: character[0], appearanceId,
      cct: `cha/${cct}`,
      parts: appearance[3]?.split('*').map((part) => part.trim()).filter(Boolean) ?? [],
      scale: Number(appearance[4]) || 1,
    });
  }
  await writeFile(path.join(outputRoot, `${scene.name}.json`), JSON.stringify({ scene: scene.name, entries }));
  sceneCount++;
  mappedCount += entries.length;
}
console.log(`NPC catalog: ${mappedCount} mapped aliases in ${sceneCount} scenes; ${ambiguousCount} ambiguous aliases skipped`);
