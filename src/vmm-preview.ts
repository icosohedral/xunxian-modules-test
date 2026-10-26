import * as THREE from 'three';

export type VmmGeometryData = {
  geometry: THREE.BufferGeometry;
  vertexCount: number;
  frameCount: number;
  frames: Float32Array[];
};

/** Reads the VMM mesh layout used by GFX eMesh and MGX mesh layers. */
export function parseVmmGeometry(buffer: ArrayBuffer): VmmGeometryData {
  const view = new DataView(buffer);
  if (buffer.byteLength < 40 || new TextDecoder().decode(new Uint8Array(buffer, 4, 4)) !== 'VMM\0') {
    throw new Error('VMM 网格格式不受支持');
  }
  const vertexCount = view.getUint32(16, true);
  const triangleCount = view.getUint32(20, true);
  const frameCount = Math.max(1, view.getUint32(24, true));
  const indexOffset = 36;
  const frameBytes = vertexCount * 8 * Float32Array.BYTES_PER_ELEMENT;
  const firstFrameOffset = indexOffset + triangleCount * 3 * Uint16Array.BYTES_PER_ELEMENT + 4;
  if (!vertexCount || !triangleCount || firstFrameOffset + frameBytes > buffer.byteLength) {
    throw new Error('VMM 网格数据长度无效');
  }
  const indices = new Uint16Array(triangleCount * 3);
  for (let index = 0; index < indices.length; index++) indices[index] = view.getUint16(indexOffset + index * 2, true);
  if ([...indices].some((index) => index >= vertexCount)) throw new Error('VMM 网格索引超出顶点范围');

  const frames: Float32Array[] = [];
  const frameStride = frameBytes + 4;
  const maxFrames = Math.min(frameCount, 300);
  for (let frame = 0; frame < maxFrames; frame++) {
    const offset = firstFrameOffset + frame * frameStride;
    if (offset + frameBytes > buffer.byteLength) break;
    const values = new Float32Array(vertexCount * 8);
    for (let index = 0; index < values.length; index++) values[index] = view.getFloat32(offset + index * 4, true);
    frames.push(values);
  }
  if (!frames.length) throw new Error('VMM 中没有有效网格帧');

  const geometry = new THREE.BufferGeometry();
  const first = frames[0];
  geometry.setAttribute('position', new THREE.BufferAttribute(first.slice(0, vertexCount * 3), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(first.slice(vertexCount * 3, vertexCount * 6), 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(first.slice(vertexCount * 6), 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  return { geometry, vertexCount, frameCount: frames.length, frames };
}

export async function loadVmmGeometry(path: string): Promise<VmmGeometryData> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`VMM 网格不存在 (${response.status})`);
  return parseVmmGeometry(await response.arrayBuffer());
}

export function applyVmmFrame(geometry: THREE.BufferGeometry, frame: Float32Array, vertexCount: number): void {
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  const normal = geometry.getAttribute('normal') as THREE.BufferAttribute;
  for (let index = 0; index < vertexCount * 3; index++) {
    position.array[index] = frame[index];
    normal.array[index] = frame[vertexCount * 3 + index];
  }
  position.needsUpdate = true;
  normal.needsUpdate = true;
  geometry.computeBoundingSphere();
}
