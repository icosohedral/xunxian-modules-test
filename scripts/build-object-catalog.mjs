import { readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.join(process.cwd(), 'assets', 'obj', 'special');
const directories = (await readdir(root, { withFileTypes: true })).filter((entry) => entry.isDirectory());
const extensionRank = { ort: 0, sit: 1, cty: 2, cct: 3 };
const objects = await Promise.all(directories.map(async ({ name }) => {
  const files = [];
  for (const subdir of ['brick', 'bld']) {
    let entries;
    try { entries = await readdir(path.join(root, name, subdir), { withFileTypes: true }); }
    catch { continue; }
    for (const entry of entries) {
      if (!entry.isFile() || !/\.(?:ort|cct|sit|cty)$/i.test(entry.name)) continue;
      files.push(`obj/special/${name}/${subdir}/${entry.name}`);
    }
  }
  files.sort((a, b) => {
    const aBase = path.basename(a).replace(/\.[^.]+$/, '');
    const bBase = path.basename(b).replace(/\.[^.]+$/, '');
    const aMatch = aBase === name ? 0 : 1;
    const bMatch = bBase === name ? 0 : 1;
    return aMatch - bMatch || aBase.localeCompare(bBase, undefined, { numeric: true })
      || extensionRank[path.extname(a).slice(1).toLowerCase()] - extensionRank[path.extname(b).slice(1).toLowerCase()];
  });
  return { id: name, files };
}));
objects.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
await writeFile(path.join(process.cwd(), 'public', 'object-catalog.json'), JSON.stringify({ objects: objects.filter((entry) => entry.files.length) }));
console.log(`Object catalog: ${objects.length} directories, ${objects.filter((entry) => entry.files.length).length} with preview files`);
