import { readdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const root = path.join(process.cwd(), 'assets', 'scn');
const entries = await readdir(root, { withFileTypes: true });
const scenes = await Promise.all(entries.filter((entry) => entry.isDirectory()).map(async ({ name }) => {
  const directory = path.join(root, name);
  const children = await readdir(directory, { withFileTypes: true });
  const tiles = children.filter((entry) => entry.isDirectory() && /^\(\d+,\d+\)$/.test(entry.name));
  const files = new Set(children.filter((entry) => entry.isFile()).map((entry) => entry.name));
  let heightTiles = 0;
  let textureTiles = 0;
  for (const tile of tiles) {
    const tileFiles = new Set((await readdir(path.join(directory, tile.name))).filter((file) => file === 'height.short' || file === 'bits_alpha.byte'));
    if (tileFiles.has('height.short')) heightTiles++;
    if (tileFiles.has('bits_alpha.byte')) textureTiles++;
  }
  const preblend = children.some((entry) => entry.isDirectory() && entry.name === 'preblend')
    ? (await readdir(path.join(directory, 'preblend'))).filter((file) => file.toLowerCase().endsWith('.dds')).length : 0;
  const preblendFiles = preblend ? new Set(await readdir(path.join(directory, 'preblend'))) : new Set();
  let baseTexture = '';
  if (files.has('layer.xml')) {
    const bytes = await readFile(path.join(directory, 'layer.xml'));
    const xml = new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : 'utf-8').decode(bytes);
    for (const layer of xml.match(/<Layer>[\s\S]*?<Index>\s*0\s*<\/Index>[\s\S]*?<\/Layer>/i) ?? []) {
      baseTexture = layer.match(/<Texture>\s*([^<]+)\s*<\/Texture>/i)?.[1]?.trim() ?? '';
      break;
    }
  }
  const normalizedBase = baseTexture.replaceAll('\\', '/').replace(/^\$\(res\)\/?/i, '').replace(/^\//, '').toLowerCase();
  const hasBase = Boolean(normalizedBase) && existsSync(path.join(process.cwd(), 'assets', normalizedBase));
  let renderableTiles = 0;
  for (const tile of tiles) {
    if (preblendFiles.has(`${tile.name}.dds`) || (hasBase && existsSync(path.join(directory, tile.name, 'bits_alpha.byte')))) renderableTiles++;
  }
  return { name, tiles: tiles.length, heightTiles, textureTiles, preblend,
    available: files.has('unitlist.xml') && renderableTiles > 0 };
}));
scenes.sort((a, b) => a.name.localeCompare(b.name));
await writeFile(path.join(process.cwd(), 'public', 'scene-catalog.json'), JSON.stringify({ scenes }, null, 2));
console.log(`Scene catalog: ${scenes.length} directories, ${scenes.filter((scene) => scene.available).length} with ground sources`);
