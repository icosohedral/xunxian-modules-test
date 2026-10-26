import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.join(process.cwd(), 'assets', 'terr');
const files = (await readdir(root, { withFileTypes: true }))
  .filter((entry) => entry.isFile() && /(?:dimian|lumian).*\.dds$/i.test(entry.name))
  .map((entry) => `terr/${entry.name}`)
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

const output = path.join(process.cwd(), 'public');
await mkdir(output, { recursive: true });
await writeFile(path.join(output, 'ground-texture-catalog.json'), JSON.stringify({ textures: files }));
console.log(`Ground texture catalog: ${files.length} DDS textures`);
