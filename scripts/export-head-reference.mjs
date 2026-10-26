import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { parsePmf, parsePsf } from '../src/parsers.ts';

// First editable reference: the two original parts share one atlas and rig.
const model = 'zj_waiguoren_035';
const source = path.resolve('assets/cha/special', model);
const output = path.resolve('generated/editable-parts', model);
const atlas = 'zj_zjhd_035_h';
const partFiles = [
  ['M_hd001_hd_001', 'hd_001.pmf', false],
  ['m_mz001_mz_001', 'mz_001.pmf', true],
];

function fileArrayBuffer(filename) {
  const bytes = fs.readFileSync(filename);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

// GLTFExporter uses the browser FileReader API for the final binary Blob.
globalThis.FileReader = class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend?.();
  }
};

function pad(bytes, fill = 0) {
  const padding = (4 - (bytes.length % 4)) % 4;
  return padding ? Buffer.concat([bytes, Buffer.alloc(padding, fill)]) : bytes;
}

function embedPng(glbBytes, pngBytes) {
  const jsonLength = glbBytes.readUInt32LE(12);
  const json = JSON.parse(glbBytes.subarray(20, 20 + jsonLength).toString('utf8'));
  const binStart = 20 + jsonLength;
  const binLength = glbBytes.readUInt32LE(binStart);
  const originalBin = glbBytes.subarray(binStart + 8, binStart + 8 + binLength);
  const imageOffset = originalBin.length;
  const imageView = json.bufferViews.push({
    buffer: 0,
    byteOffset: imageOffset,
    byteLength: pngBytes.length,
  }) - 1;
  json.images = [{ name: atlas, bufferView: imageView, mimeType: 'image/png' }];
  json.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }];
  json.textures = [{ name: atlas, sampler: 0, source: 0 }];
  for (const material of json.materials ?? []) {
    material.pbrMetallicRoughness ??= {};
    material.pbrMetallicRoughness.baseColorTexture = { index: 0, texCoord: 0 };
    material.pbrMetallicRoughness.metallicFactor = 0;
    material.pbrMetallicRoughness.roughnessFactor = 1;
    material.alphaMode = 'MASK';
    material.alphaCutoff = 0.5;
  }
  const binary = pad(Buffer.concat([originalBin, pngBytes]));
  json.buffers[0].byteLength = binary.length;
  const jsonBytes = pad(Buffer.from(JSON.stringify(json)), 0x20);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonBytes.length + 8 + binary.length, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonBytes.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binary.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonHeader, jsonBytes, binHeader, binary]);
}

const psf = parsePsf(fileArrayBuffer(path.join(source, 'skeleton', `${model}.psf`)));
const root = new THREE.Group();
root.name = model;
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

for (const [partName, fileName, doubleSided] of partFiles) {
  const geometry = parsePmf(fileArrayBuffer(path.join(source, 'mesh', fileName)));
  const material = new THREE.MeshStandardMaterial({
    name: atlas,
    metalness: 0,
    roughness: 1,
    side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.name = partName;
  root.add(mesh);
  root.updateMatrixWorld(true);
  mesh.bind(skeleton, new THREE.Matrix4());
  console.log(`${partName}: ${geometry.getAttribute('position').count} vertices, ${geometry.index.count / 3} triangles`);
}

fs.mkdirSync(output, { recursive: true });
const sourceDds = path.join(source, 'textrue', `${atlas}.dds`);
const pngPath = path.join(output, `${atlas}.png`);
const convert = spawnSync('magick', [sourceDds, pngPath], { encoding: 'utf8' });
if (convert.status !== 0) throw new Error(`DDS → PNG failed: ${convert.stderr || convert.error}`);
const exporter = new GLTFExporter();
const glb = await exporter.parseAsync(root, { binary: true, onlyVisible: false });
const glbPath = path.join(output, `${model}_head_hair_reference.glb`);
fs.writeFileSync(glbPath, embedPng(Buffer.from(glb), fs.readFileSync(pngPath)));
console.log(`Reference GLB: ${glbPath}`);
console.log(`Texture PNG: ${pngPath}`);
