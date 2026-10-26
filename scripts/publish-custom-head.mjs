import fs from 'node:fs';
import path from 'node:path';

const model = 'zj_waiguoren_035';
const name = `${model}_dark_skin_curls`;
const inputDir = path.resolve('generated/editable-parts', model);
const outputDir = path.resolve('public/custom-parts');
const source = fs.readFileSync(path.join(inputDir, `${name}.glb`));
const image = fs.readFileSync(path.join(inputDir, `${name}.png`));

if (source.readUInt32LE(0) !== 0x46546c67 || source.readUInt32LE(4) !== 2) {
  throw new Error('自定义部件不是 glTF 2.0 GLB');
}
const jsonLength = source.readUInt32LE(12);
const gltf = JSON.parse(source.subarray(20, 20 + jsonLength).toString('utf8'));
const binHeader = 20 + jsonLength;
const binLength = source.readUInt32LE(binHeader);
const originalBin = source.subarray(binHeader + 8, binHeader + 8 + binLength);
if (gltf.images?.length !== 1 || gltf.buffers?.length !== 1) {
  throw new Error('预期 GLB 中恰好有一张嵌入贴图和一个二进制缓冲区');
}

// Blender may export the original packed image even after an image datablock
// was repainted and saved to disk. Publish the verified PNG instead.
gltf.images[0].bufferView = gltf.bufferViews.push({
  buffer: 0,
  byteOffset: originalBin.length,
  byteLength: image.length,
}) - 1;
gltf.images[0].mimeType = 'image/png';
const pad = (buffer, fill = 0) => Buffer.concat([buffer, Buffer.alloc((4 - buffer.length % 4) % 4, fill)]);
const binary = pad(Buffer.concat([originalBin, image]));
gltf.buffers[0].byteLength = binary.length;
const json = pad(Buffer.from(JSON.stringify(gltf)), 0x20);
const result = Buffer.alloc(12 + 8 + json.length + 8 + binary.length);
result.writeUInt32LE(0x46546c67, 0);
result.writeUInt32LE(2, 4);
result.writeUInt32LE(result.length, 8);
result.writeUInt32LE(json.length, 12);
result.writeUInt32LE(0x4e4f534a, 16);
json.copy(result, 20);
const resultBinHeader = 20 + json.length;
result.writeUInt32LE(binary.length, resultBinHeader);
result.writeUInt32LE(0x004e4942, resultBinHeader + 4);
binary.copy(result, resultBinHeader + 8);

fs.mkdirSync(outputDir, { recursive: true });
const output = path.join(outputDir, `${name}.glb`);
fs.writeFileSync(output, result);
console.log(`网页自定义部件：${output}`);
