#!/usr/bin/env node
// Convert an animation-only GLB exported from the original PSF rig to PAF v101.
// The GLB is a bridge for Blender/FBX; the original PSF and PMF stay untouched.
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

function args() {
  const result = {};
  for (let i = 2; i < process.argv.length; i += 2) {
    const key = process.argv[i];
    if (!['--psf', '--glb', '--output', '--fps'].includes(key) || !process.argv[i + 1]) {
      throw new Error('用法：node scripts/write-paf-from-glb.mjs --psf 原骨架.psf --glb 动画.glb --output 动画.paf [--fps 30]');
    }
    result[key.slice(2)] = process.argv[i + 1];
  }
  if (!result.psf || !result.glb || !result.output) throw new Error('必须提供 --psf、--glb 和 --output');
  result.fps = Number(result.fps ?? 30);
  if (!Number.isInteger(result.fps) || result.fps < 1 || result.fps > 240) throw new Error('无效帧率');
  return result;
}

function psfBones(bytes) {
  if (bytes.toString('ascii', 0, 3) !== 'PSF' || bytes.readUInt32LE(4) !== 200) throw new Error('需要 PSF v200 骨架');
  const groups = bytes.readUInt32LE(8);
  if (!groups || groups > 4096) throw new Error('PSF 组数异常');
  const count = bytes.readUInt32LE(16 + (groups - 1) * 4);
  let offset = 16 + groups * 4;
  const bones = [];
  for (let i = 0; i < count; i++) {
    const length = bytes.readUInt32LE(offset); offset += 4;
    const name = bytes.subarray(offset, offset + length * 2).toString('utf16le').replace(/\0+$/, '');
    offset += length * 2;
    const parent = bytes.readInt32LE(offset); offset += 4;
    const position = Array.from({ length: 3 }, (_, j) => bytes.readFloatLE(offset + j * 4));
    const rotation = Array.from({ length: 4 }, (_, j) => bytes.readFloatLE(offset + (j + 3) * 4));
    offset += 64 + 16 + 4;
    const children = bytes.readUInt32LE(offset); offset += 4 + children * 4;
    bones.push({ name, parent, position, rotation });
  }
  if (offset !== bytes.length) throw new Error('PSF 内容长度异常');
  return bones;
}

function glbData(bytes) {
  if (bytes.toString('ascii', 0, 4) !== 'glTF' || bytes.readUInt32LE(4) !== 2) throw new Error('需要 GLB v2');
  const jsonLength = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8'));
  const binHeader = 20 + jsonLength;
  const binLength = bytes.readUInt32LE(binHeader);
  const bin = bytes.subarray(binHeader + 8, binHeader + 8 + binLength);
  if (json.animations?.length !== 1) throw new Error('GLB 必须恰好包含一个动画');
  return { json, bin };
}

function accessorData(json, bin, id) {
  const accessor = json.accessors[id];
  if (accessor.componentType !== 5126 || accessor.sparse) throw new Error(`访问器 ${id} 必须为非稀疏 float32`);
  const components = { SCALAR: 1, VEC3: 3, VEC4: 4 }[accessor.type];
  if (!components) throw new Error(`不支持的访问器类型：${accessor.type}`);
  const view = json.bufferViews[accessor.bufferView];
  const stride = view.byteStride ?? components * 4;
  const offset = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const values = [];
  for (let i = 0; i < accessor.count; i++) {
    const at = offset + i * stride;
    if (at + components * 4 > bin.length) throw new Error(`访问器 ${id} 越界`);
    values.push(Array.from({ length: components }, (_, j) => bin.readFloatLE(at + j * 4)));
  }
  return values;
}

function animationTracks(json, bin) {
  const tracks = new Map();
  const animation = json.animations[0];
  let start = Infinity;
  let end = -Infinity;
  for (const channel of animation.channels) {
    const node = json.nodes[channel.target.node];
    const property = channel.target.path;
    if (!node?.name || !['translation', 'rotation', 'scale'].includes(property)) throw new Error('动画含未知节点或轨道');
    const sampler = animation.samplers[channel.sampler];
    if (!['LINEAR', 'STEP'].includes(sampler.interpolation ?? 'LINEAR')) throw new Error('暂不支持 CUBICSPLINE 轨道');
    const times = accessorData(json, bin, sampler.input).map((value) => value[0]);
    const values = accessorData(json, bin, sampler.output);
    if (times.length !== values.length || !times.length) throw new Error(`轨道 ${node.name}.${property} 数据不完整`);
    for (let i = 1; i < times.length; i++) if (times[i] <= times[i - 1]) throw new Error(`轨道 ${node.name}.${property} 时间未递增`);
    start = Math.min(start, times[0]);
    end = Math.max(end, times.at(-1));
    const byNode = tracks.get(node.name) ?? {};
    if (byNode[property]) throw new Error(`重复轨道：${node.name}.${property}`);
    byNode[property] = { times, values, interpolation: sampler.interpolation ?? 'LINEAR' };
    tracks.set(node.name, byNode);
  }
  if (!(end > start)) throw new Error('动画没有有效时长');
  return { tracks, start, end };
}

function sample(track, time, fallback, rotation = false) {
  if (!track) return fallback;
  const { times, values } = track;
  if (time <= times[0]) return values[0];
  if (time >= times.at(-1)) return values.at(-1);
  let hi = 1;
  while (times[hi] < time) hi++;
  const lo = hi - 1;
  if (track.interpolation === 'STEP') return values[lo];
  const alpha = (time - times[lo]) / (times[hi] - times[lo]);
  if (rotation) {
    return new THREE.Quaternion().slerpQuaternions(
      new THREE.Quaternion(...values[lo]), new THREE.Quaternion(...values[hi]), alpha,
    ).toArray();
  }
  return values[lo].map((v, i) => v + (values[hi][i] - v) * alpha);
}

function checkRig(bones, json, tracks) {
  const nodes = new Map(json.nodes.map((node, i) => [node.name, { ...node, id: i }]));
  const parents = new Map();
  json.nodes.forEach((node, index) => node.children?.forEach((child) => parents.set(child, index)));
  for (const [id, bone] of bones.entries()) {
    const node = nodes.get(bone.name);
    if (!node) throw new Error(`GLB 缺少骨骼：${bone.name}`);
    const parentName = json.nodes[parents.get(node.id)]?.name;
    const expectedParent = bone.parent < 0 ? undefined : bones[bone.parent].name;
    if (bone.parent >= 0 && expectedParent !== parentName) throw new Error(`骨骼层级不同：${bone.name}`);
    if (bone.parent < 0 && bones.some((entry) => entry.name === parentName)) throw new Error(`根骨骼层级不同：${bone.name}`);
    const position = node.translation ?? [0, 0, 0];
    const rotation = node.rotation ?? [0, 0, 0, 1];
    const distance = Math.hypot(...position.map((value, i) => value - bone.position[i]));
    const dot = Math.abs(rotation.reduce((sum, value, i) => sum + value * bone.rotation[i], 0));
    if (distance > 0.001 || dot < 0.9999) throw new Error(`GLB 与 PSF 静止姿势不一致：${bone.name}`);
    if (node.scale?.some((value) => Math.abs(value - 1) > 0.001)) throw new Error(`骨骼静止缩放无法写入 PAF：${bone.name}`);
  }
  const boneNames = new Set(bones.map((bone) => bone.name));
  for (const [name, channels] of tracks) {
    if (!boneNames.has(name)) throw new Error(`动画包含 PSF 外的骨骼：${name}`);
    if (channels.scale && channels.scale.values.some((scale) => scale.some((value) => Math.abs(value - 1) > 0.001))) {
      throw new Error(`骨骼动画缩放无法写入 PAF：${name}`);
    }
  }
}

function writePaf(bones, tracks, start, end, fps) {
  const frameCount = Math.round((end - start) * fps) + 1;
  if (frameCount < 2 || frameCount > 10000) throw new Error('采样帧数超出 PAF 范围');
  const duration = (frameCount - 1) / fps;
  const header = Buffer.alloc(20);
  header.write('PAF', 0, 'ascii');
  header.writeUInt32LE(101, 4);
  header.writeUInt32LE(fps, 8);
  header.writeFloatLE(duration, 12);
  header.writeUInt32LE(bones.length, 16);
  const chunks = [header];
  for (const [id, bone] of bones.entries()) {
    const channel = tracks.get(bone.name) ?? {};
    const rotations = [];
    const positions = [];
    for (let frame = 0; frame < frameCount; frame++) {
      const time = Math.min(end, start + frame / fps);
      rotations.push(new THREE.Quaternion(...sample(channel.rotation, time, bone.rotation, true)).normalize().toArray());
      positions.push(sample(channel.translation, time, bone.position));
    }
    // Native PAF files use one translation key for stationary bones.
    const stationary = positions.every((position) => position.every((value, axis) => Math.abs(value - positions[0][axis]) < 1e-6));
    const positionKeys = stationary ? positions.slice(0, 1) : positions;
    const data = Buffer.alloc(8 + frameCount * 8 + 4 + positionKeys.length * 12);
    data.writeUInt32LE(id, 0);
    data.writeUInt32LE(frameCount, 4);
    let offset = 8;
    for (const rotation of rotations) {
      for (const value of rotation) {
        data.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(value * 32767))), offset);
        offset += 2;
      }
    }
    data.writeUInt32LE(positionKeys.length, offset); offset += 4;
    for (const position of positionKeys) {
      for (const value of position) { data.writeFloatLE(value, offset); offset += 4; }
    }
    chunks.push(data);
  }
  return { bytes: Buffer.concat(chunks), frameCount, duration };
}

const options = args();
const bones = psfBones(fs.readFileSync(options.psf));
const { json, bin } = glbData(fs.readFileSync(options.glb));
const { tracks, start, end } = animationTracks(json, bin);
checkRig(bones, json, tracks);
const result = writePaf(bones, tracks, start, end, options.fps);
fs.mkdirSync(path.dirname(options.output), { recursive: true });
fs.writeFileSync(options.output, result.bytes);
console.log(`PAF：${options.output}；${bones.length} 根骨骼；${result.frameCount} 帧；${options.fps} FPS；${result.duration.toFixed(3)} 秒`);
