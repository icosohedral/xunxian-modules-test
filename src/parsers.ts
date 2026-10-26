import * as THREE from 'three';
import type { CharacterConfig, MaterialEntry, SkeletonData } from './types';

export function resolveResourcePath(input: string): string {
  const normalized = input.replaceAll('\\', '/');
  const lower = normalized.toLowerCase();
  const specialMarker = '/cha/special/';
  const specialIndex = lower.indexOf(specialMarker);
  if (specialIndex >= 0) return `/model-assets/cha/special/${normalized.slice(specialIndex + specialMarker.length).toLowerCase()}`;
  const shareMarker = '/cha/share/';
  const shareIndex = lower.indexOf(shareMarker);
  if (shareIndex >= 0) return `/model-assets/cha/share/${normalized.slice(shareIndex + shareMarker.length).toLowerCase()}`;
  return `/model-assets/${normalized.replace(/^\$\(res\)\//i, '').toLowerCase()}`;
}

async function fetchUtf16Xml(path: string): Promise<Document> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`无法读取 ${path} (${response.status})`);
  const bytes = await response.arrayBuffer();
  const text = new TextDecoder('utf-16le').decode(bytes).replace(/^\uFEFF/, '');
  const xml = new DOMParser().parseFromString(text, 'application/xml');
  const error = xml.querySelector('parsererror');
  if (error) throw new Error(`${path} XML 解析失败：${error.textContent ?? ''}`);
  return xml;
}

export async function parseCharacter(path: string): Promise<CharacterConfig> {
  const xml = await fetchUtf16Xml(path);
  const vector = (value: string | null, count: 3 | 4): number[] => {
    const values = (value ?? '').split(',').map(Number);
    return values.length === count && values.every(Number.isFinite) ? values : count === 3 ? [0, 0, 0] : [0, 0, 0, 1];
  };
  const models = new Map(
    [...xml.querySelectorAll('Model')].map((node) => {
      const name = node.getAttribute('Name') ?? '';
      return [name, {
        name,
        meshFile: resolveResourcePath(node.getAttribute('MeshFile') ?? ''),
        materialName: node.getAttribute('MatName') ?? '',
        doubleSided: node.getAttribute('MeshDual') === 'Yes',
      }];
    }),
  );
  return {
    filename: path.split('/').pop() ?? path,
    scaling: Number(xml.querySelector('Scaling')?.textContent ?? 1),
    skeletonFile: resolveResourcePath(xml.querySelector('Skeleton')?.textContent ?? ''),
    materialFile: resolveResourcePath(xml.querySelector('Material')?.textContent ?? ''),
    models,
    gfxs: new Map([...xml.querySelectorAll('GFX')].map((node) => {
      const name = node.getAttribute('Name') ?? '';
      return [name, {
        name,
        file: resolveResourcePath(node.getAttribute('GFXFile') ?? ''),
        translation: vector(node.getAttribute('RelTrans'), 3) as [number, number, number],
        rotation: vector(node.getAttribute('RelRot'), 4) as [number, number, number, number],
        scaling: Number(node.getAttribute('Scaling') ?? 1) || 1,
      }];
    })),
    cloths: new Map([...xml.querySelectorAll('Cloth')].map((node) => {
      const name = node.getAttribute('Name') ?? '';
      return [name, {
        name,
        meshFile: resolveResourcePath(node.getAttribute('MeshFile') ?? ''),
        materialName: node.getAttribute('MatName') ?? '',
        doubleSided: true,
      }];
    })),
    equips: new Map([...xml.querySelectorAll('Equip')].map((node) => {
      const name = node.getAttribute('Name') ?? '';
      return [name, {
        name,
        hingePointName: node.getAttribute('HingePointName') ?? '',
        translation: vector(node.getAttribute('RelTrans'), 3) as [number, number, number],
        rotation: vector(node.getAttribute('RelRot'), 4) as [number, number, number, number],
        scaling: Number(node.getAttribute('Scaling') ?? 1) || 1,
        parts: (node.getAttribute('Equip') ?? '').split('*').map((part) => part.trim()).filter(Boolean),
        templateFile: resolveResourcePath(node.getAttribute('TemplateFile') ?? ''),
      }];
    })),
    hingePoints: new Map([...xml.querySelectorAll('HingePoint')].map((node) => {
      const name = node.getAttribute('Name') ?? '';
      return [name, {
        name,
        boneId: Number(node.getAttribute('BoneId') ?? -1),
        translation: vector(node.getAttribute('RelTrans'), 3) as [number, number, number],
        rotation: vector(node.getAttribute('RelRot'), 4) as [number, number, number, number],
      }];
    })),
    animations: [...xml.querySelectorAll('Animation')].map((node) => ({
      name: node.getAttribute('Name') ?? '',
      file: resolveResourcePath(node.getAttribute('AnimationFile') ?? ''),
    })),
    hinges: xml.querySelectorAll('HingePoint').length,
    particles: [...xml.querySelectorAll('Particle')].map((node) => ({
      name: node.getAttribute('Name') ?? '',
      file: resolveResourcePath(node.getAttribute('ParticleFile') ?? ''),
      hingePointName: node.getAttribute('HingePointName') ?? '',
      translation: vector(node.getAttribute('RelTrans'), 3) as [number, number, number],
      rotation: vector(node.getAttribute('RelRot'), 4) as [number, number, number, number],
      scaling: Number(node.getAttribute('Scaling') ?? 1) || 1,
    })),
  };
}

export async function parseMaterials(path: string): Promise<Map<string, MaterialEntry>> {
  const xml = await fetchUtf16Xml(path);
  const colorValues = (node: Element, selector: string, fallback: string): [number, number, number] =>
    (node.querySelector(selector)?.textContent ?? fallback).split(',').slice(0, 3).map(Number) as [number, number, number];
  return new Map([...xml.querySelectorAll('Material')].map((node) => {
    const name = node.getAttribute('Name') ?? '';
    return [name, {
      name,
      textureFile: resolveResourcePath(node.querySelector('BaseMap0')?.textContent ?? ''),
      ambient: colorValues(node, 'Ambient', '1,1,1'),
      diffuse: colorValues(node, 'Diffuse', '1,1,1'),
      specular: colorValues(node, 'Specular', '0,0,0'),
      emissive: colorValues(node, 'Emissive', '0,0,0'),
      power: Number(node.querySelector('Power')?.textContent ?? 40),
    }];
  }));
}

function assertRange(view: DataView, offset: number, byteLength: number, label: string): void {
  if (offset < 0 || offset + byteLength > view.byteLength) {
    throw new Error(`二进制数据 ${label} 越界：${offset} + ${byteLength} > ${view.byteLength}`);
  }
}

export function parsePmf(buffer: ArrayBuffer): THREE.BufferGeometry {
  const view = new DataView(buffer);
  if (view.byteLength < 48) throw new Error('PMF 文件短于 48 字节头');
  const headerSize = view.getUint32(0, true);
  const magic = String.fromCharCode(view.getUint8(4), view.getUint8(5), view.getUint8(6));
  const version = view.getUint32(8, true);
  const format = view.getUint32(12, true);
  const vertexCount = view.getUint32(16, true);
  const triangleCount = view.getUint32(20, true);
  const groupCount = view.getUint32(28, true);
  const supportedFormats = new Set([9, 17, 23, 25, 31, 81, 87, 95]);
  if (headerSize !== 28 || magic !== 'PMF' || version !== 200 || !supportedFormats.has(format)) {
    throw new Error(`不支持的 PMF 头：size=${headerSize}, magic=${magic}, version=${version}, format=${format}`);
  }
  if (groupCount < 1 || groupCount > 4096 || vertexCount === 0) {
    throw new Error(`PMF 分组或顶点数异常：groups=${groupCount}, vertices=${vertexCount}`);
  }
  // Each mesh group contributes a 16-byte descriptor after the 32-byte base header.
  const vertexStart = 32 + groupCount * 16;
  assertRange(view, 0, vertexStart, '分组表');
  const groups: { triangleStart: number; triangleCount: number; vertexStart: number; vertexCount: number }[] = [];
  let groupedTriangles = 0;
  let groupedVertices = 0;
  for (let group = 0; group < groupCount; group++) {
    const descriptor = 32 + group * 16;
    const triangleStart = view.getUint32(descriptor, true);
    const groupTriangles = view.getUint32(descriptor + 4, true);
    const groupVertexStart = view.getUint32(descriptor + 8, true);
    const groupVertices = view.getUint32(descriptor + 12, true);
    if (triangleStart !== groupedTriangles || groupVertexStart !== groupedVertices) {
      throw new Error(`PMF 分组 ${group} 的索引范围异常`);
    }
    groups.push({ triangleStart, triangleCount: groupTriangles, vertexStart: groupVertexStart, vertexCount: groupVertices });
    groupedTriangles += groupTriangles;
    groupedVertices += groupVertices;
  }
  if (groupedTriangles !== triangleCount || groupedVertices !== vertexCount) {
    throw new Error('PMF 分组计数与文件头不一致');
  }
  const vertexBytes = view.byteLength - vertexStart - triangleCount * 6;
  const stride = vertexBytes / vertexCount;
  const skinned = [23, 31, 87, 95].includes(format);
  // Static object format 9 commonly omits normals and stores a 4-byte scalar
  // followed by UVs; a 32-byte variant uses the ordinary static layout.
  const compactStatic = format === 9 && stride === 24;
  const baseStride = skinned ? 52 : compactStatic ? 24 : 32;
  const extraStride = stride - baseStride;
  if (!Number.isInteger(stride) || extraStride < 0 || extraStride > 28 || extraStride % 4 !== 0) {
    throw new Error(`PMF 顶点布局异常：format=${format}, stride=${stride}`);
  }

  let offset = vertexStart;
  assertRange(view, offset, vertexCount * 12, '坐标');
  const positions = new Float32Array(vertexCount * 3);
  for (let i = 0; i < positions.length; i++, offset += 4) positions[i] = view.getFloat32(offset, true);

  const weights = new Float32Array(vertexCount * 4);
  const joints = new Uint16Array(vertexCount * 4);
  if (skinned) {
    assertRange(view, offset, vertexCount * 12, '权重');
    for (let vertex = 0; vertex < vertexCount; vertex++) {
      let sum = 0;
      for (let influence = 0; influence < 3; influence++, offset += 4) {
        const value = view.getFloat32(offset, true);
        weights[vertex * 4 + influence] = value;
        sum += value;
      }
      weights[vertex * 4 + 3] = Math.max(0, 1 - sum);
    }
    assertRange(view, offset, vertexCount * 8, '骨骼索引');
    for (let i = 0; i < joints.length; i++, offset += 2) joints[i] = view.getUint16(offset, true);
  } else {
    for (let vertex = 0; vertex < vertexCount; vertex++) weights[vertex * 4] = 1;
  }

  assertRange(view, offset, vertexCount * (compactStatic ? 4 : 12), compactStatic ? '静态顶点属性' : '法线');
  const normals = new Float32Array(vertexCount * 3);
  if (compactStatic) offset += vertexCount * 4;
  else for (let i = 0; i < normals.length; i++, offset += 4) normals[i] = view.getFloat32(offset, true);

  assertRange(view, offset, vertexCount * extraStride, '扩展顶点属性');
  // These layouts store packed vertex colors, then repeating base-map UVs,
  // followed by 0..1 light-map UVs. Reading the last set as the base UVs
  // stretches a light-map atlas fragment across an entire building.
  const hasVertexColorAndSecondaryUvs = (format === 87 && extraStride >= 12)
    || (format === 81 && stride === 44);
  // Static format 17 with two or more UV sets stores tiled diffuse UVs first,
  // then the packed 0..1 light-map atlas UVs. Longer layouts append other
  // vertex data after those two sets.
  const hasStaticLightMapUvs = format === 17 && stride >= 40;
  const uvPrefixBytes = hasVertexColorAndSecondaryUvs ? 4 : hasStaticLightMapUvs ? 0 : extraStride;
  offset += vertexCount * uvPrefixBytes;

  assertRange(view, offset, vertexCount * 8, 'UV');
  const uvs = new Float32Array(vertexCount * 2);
  for (let i = 0; i < uvs.length; i += 2, offset += 8) {
    uvs[i] = view.getFloat32(offset, true);
    // DDSLoader keeps compressed DirectX textures unflipped (`flipY = false`).
    // PMF UVs therefore map directly; flipping V here mirrors the atlas twice.
    uvs[i + 1] = view.getFloat32(offset + 4, true);
  }
  const secondaryUvBytes = Math.max(0, extraStride - uvPrefixBytes);
  const uv2 = secondaryUvBytes >= 8 ? new Float32Array(vertexCount * 2) : null;
  if (uv2) {
    for (let i = 0; i < uv2.length; i += 2, offset += 8) {
      uv2[i] = view.getFloat32(offset, true);
      uv2[i + 1] = view.getFloat32(offset + 4, true);
    }
    offset += vertexCount * (secondaryUvBytes - 8);
  } else {
    offset += vertexCount * secondaryUvBytes;
  }

  assertRange(view, offset, triangleCount * 6, '三角形');
  const indices = new Uint32Array(triangleCount * 3);
  for (const group of groups) {
    for (let i = group.triangleStart * 3; i < (group.triangleStart + group.triangleCount) * 3; i++, offset += 2) {
      const localIndex = view.getUint16(offset, true);
      if (localIndex >= group.vertexCount) throw new Error(`PMF 分组索引 ${localIndex} 超出顶点数 ${group.vertexCount}`);
      indices[i] = group.vertexStart + localIndex;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (uv2) geometry.setAttribute('uv2', new THREE.BufferAttribute(uv2, 2));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4));
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(joints, 4));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  if (compactStatic) geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

export function parsePsf(buffer: ArrayBuffer): SkeletonData {
  const view = new DataView(buffer);
  if (view.byteLength < 20) throw new Error('PSF 文件头不完整');
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2));
  const version = view.getUint32(4, true);
  const headerCount = view.getUint32(8, true);
  // The header contains one cumulative bone count per skeleton group. This
  // can be much longer than the two- or three-entry tables seen in early files.
  if (magic !== 'PSF' || version !== 200 || headerCount === 0 || headerCount > 4096) {
    throw new Error(`不支持的 PSF：magic=${magic}, version=${version}, groups=${headerCount}`);
  }
  assertRange(view, 16, headerCount * 4, 'PSF 骨骼计数表');
  const counts = Array.from({ length: headerCount }, (_, index) => view.getUint32(16 + index * 4, true));
  if (!counts.every((count, index) => count > 0 && count <= 4096 && (index === 0 || count > counts[index - 1]))) {
    throw new Error('PSF 骨骼计数表异常');
  }
  const boneCount = counts[counts.length - 1];
  let offset = 16 + headerCount * 4;

  const decoder = new TextDecoder('utf-16le');
  const bones: SkeletonData['bones'] = [];
  for (let index = 0; index < boneCount; index++) {
    assertRange(view, offset, 4, `骨骼 ${index} 名称长度`);
    const nameLength = view.getUint32(offset, true);
    offset += 4;
    assertRange(view, offset, nameLength * 2 + 4 + 64 + 16 + 4 + 4, `骨骼 ${index}`);
    const nameBytes = new Uint8Array(buffer, offset, nameLength * 2);
    const name = decoder.decode(nameBytes).replace(/\0+$/, '');
    offset += nameLength * 2;
    const parent = view.getInt32(offset, true);
    offset += 4;
    const values = Array.from({ length: 16 }, () => {
      const value = view.getFloat32(offset, true);
      offset += 4;
      return value;
    });
    offset += 16; // four rotation-limit floats; not required for playback
    offset += 4; // per-channel flags
    const childCount = view.getUint32(offset, true);
    offset += 4;
    assertRange(view, offset, childCount * 4, `骨骼 ${index} 子节点`);
    const children = Array.from({ length: childCount }, () => {
      const child = view.getUint32(offset, true);
      offset += 4;
      return child;
    });
    if (parent >= boneCount || children.some((child) => child >= boneCount)) {
      throw new Error(`PSF 骨骼 ${index} 的层级索引越界`);
    }
    const quaternion = new THREE.Quaternion(values[3], values[4], values[5], values[6]).normalize();
    bones.push({
      name,
      parent,
      position: [values[0], values[1], values[2]],
      quaternion: [quaternion.x, quaternion.y, quaternion.z, quaternion.w],
      children,
    });
  }
  if (offset !== view.byteLength) throw new Error(`PSF 尾部有 ${view.byteLength - offset} 个未解析字节`);
  return { bones };
}

export function parsePaf(buffer: ArrayBuffer, skeleton: SkeletonData, clipName: string): THREE.AnimationClip {
  const view = new DataView(buffer);
  if (view.byteLength < 20) throw new Error('PAF 文件头不完整');
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2));
  const version = view.getUint32(4, true);
  const fps = view.getUint32(8, true);
  const duration = view.getFloat32(12, true);
  const boneCount = view.getUint32(16, true);
  if (magic !== 'PAF' || (version !== 100 && version !== 101) || fps <= 0 || boneCount === 0 || boneCount > skeleton.bones.length) {
    throw new Error(`不支持的 PAF：magic=${magic}, version=${version}, fps=${fps}, bones=${boneCount}`);
  }

  let offset = 20;
  const tracks: THREE.KeyframeTrack[] = [];
  for (let index = 0; index < boneCount; index++) {
    assertRange(view, offset, 8, `PAF 骨骼 ${index} 旋转头`);
    const boneId = view.getUint32(offset, true);
    const rotationCount = view.getUint32(offset + 4, true);
    offset += 8;
    if (boneId >= skeleton.bones.length || rotationCount === 0 || rotationCount > 10000) {
      throw new Error(`PAF 骨骼轨道异常：骨骼 ${boneId}，旋转帧 ${rotationCount}`);
    }
    const rotationStride = version === 100 ? 16 : 8;
    assertRange(view, offset, rotationCount * rotationStride, `PAF 骨骼 ${index} 旋转帧`);
    const rotationTimes = new Float32Array(rotationCount);
    const rotationValues = new Float32Array(rotationCount * 4);
    for (let frame = 0; frame < rotationCount; frame++) {
      rotationTimes[frame] = frame / fps;
      const quaternion = version === 100
        ? new THREE.Quaternion(
          view.getFloat32(offset, true),
          view.getFloat32(offset + 4, true),
          view.getFloat32(offset + 8, true),
          view.getFloat32(offset + 12, true),
        )
        : new THREE.Quaternion(
          view.getInt16(offset, true) / 32767,
          view.getInt16(offset + 2, true) / 32767,
          view.getInt16(offset + 4, true) / 32767,
          view.getInt16(offset + 6, true) / 32767,
        );
      quaternion.normalize();
      offset += rotationStride;
      quaternion.toArray(rotationValues, frame * 4);
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${skeleton.bones[boneId].name}.quaternion`, rotationTimes, rotationValues));

    assertRange(view, offset, 4, `PAF 骨骼 ${index} 位移头`);
    const positionCount = view.getUint32(offset, true);
    offset += 4;
    if (positionCount === 0 || positionCount > 10000) throw new Error(`PAF 骨骼 ${index} 位移帧异常：${positionCount}`);
    assertRange(view, offset, positionCount * 12, `PAF 骨骼 ${index} 位移帧`);
    const positionTimes = new Float32Array(positionCount);
    const positionValues = new Float32Array(positionCount * 3);
    for (let frame = 0; frame < positionCount; frame++) {
      positionTimes[frame] = positionCount === 1 ? 0 : frame / fps;
      positionValues[frame * 3] = view.getFloat32(offset, true);
      positionValues[frame * 3 + 1] = view.getFloat32(offset + 4, true);
      positionValues[frame * 3 + 2] = view.getFloat32(offset + 8, true);
      offset += 12;
    }
    tracks.push(new THREE.VectorKeyframeTrack(`${skeleton.bones[boneId].name}.position`, positionTimes, positionValues));
  }
  if (offset !== view.byteLength) throw new Error(`PAF 尾部有 ${view.byteLength - offset} 个未解析字节`);
  return new THREE.AnimationClip(clipName, duration, tracks);
}
