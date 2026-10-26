import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const model = 'zj_waiguoren_035';
const root = path.resolve('assets/cha/special', model, 'textrue');
const edited = path.resolve('generated/editable-parts', model);
const output = path.resolve('public/custom-parts');
const atlases = [
  { name: 'zj_zjgb_035_h', size: 64 },
  { name: 'zj_zjst_035_h', size: 128 },
  { name: 'zj_zjxz_035_h', size: 128, preserveGarment: true },
];

fs.mkdirSync(output, { recursive: true });
for (const { name, size, preserveGarment } of atlases) {
  const source = path.join(root, `${name}.dds`);
  const decoded = spawnSync('magick', [source, '-alpha', 'on', '-depth', '8', 'rgba:-'], {
    maxBuffer: 4 * 1024 * 1024,
  });
  if (decoded.status !== 0 || decoded.stdout.length !== size * size * 4) {
    throw new Error(`无法解码 ${source}: ${decoded.stderr.toString()}`);
  }
  const pixels = Buffer.from(decoded.stdout);
  for (let i = 0; i < pixels.length; i += 4) {
    const [red, green, blue, alpha] = pixels.subarray(i, i + 4);
    if (alpha < 8) continue;
    // The trousers in the shared leg atlas are olive/brown and have almost no
    // blue component. Preserve them and recolor only the exposed leg/foot skin.
    if (preserveGarment && blue < Math.max(48, red * 0.36)) continue;
    // Channel scaling keeps the source's painted highlights and shadows.
    // The ratios are calibrated against the custom head's cheek/neck pixels.
    pixels[i] = Math.round(red * 0.60);
    pixels[i + 1] = Math.round(green * 0.44);
    pixels[i + 2] = Math.round(blue * 0.36);
  }
  const filename = path.join(output, `${name}_dark_skin.png`);
  const encoded = spawnSync('magick', [
    '-size', `${size}x${size}`, '-depth', '8', 'rgba:-',
    '-define', 'png:compression-level=9', filename,
  ], { input: pixels, maxBuffer: 4 * 1024 * 1024 });
  if (encoded.status !== 0) throw new Error(`无法写入 ${filename}: ${encoded.stderr.toString()}`);
  console.log(`身体贴图：${filename}`);
}

// The edited head atlas also contains the default hand UV island.
fs.copyFileSync(
  path.join(edited, `${model}_dark_skin_curls.png`),
  path.join(output, 'zj_zjhd_035_h_dark_skin.png'),
);
