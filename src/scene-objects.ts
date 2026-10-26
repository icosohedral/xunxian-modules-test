import * as THREE from 'three';
import { DDSLoader } from 'three/addons/loaders/DDSLoader.js';
import { unzipSync } from 'fflate';
import { parsePmf } from './parsers';
import type { NativeSceneObjectEdit } from './custom-scene-storage';

type Tile = { x: number; z: number };
type Kind = 'ornaments2' | 'sites2' | 'citys2';
type Part = {
  mesh: string; texture: string; lightMap: string; leaf: boolean; foliage: boolean; plant: boolean;
  transparent: boolean; doubleSided: boolean; solid: boolean; collisionOnly: boolean; matrix: THREE.Matrix4;
};
type Bucket = { part: Part; matrices: THREE.Matrix4[]; baseMatrices: THREE.Matrix4[]; objectIds: string[]; clusterX: number; clusterZ: number };
export type NativeSceneObjectHandle = {
  id: string;
  reference: string;
  baseMatrix: THREE.Matrix4;
  parts: { mesh: THREE.InstancedMesh; index: number; baseMatrix: THREE.Matrix4 }[];
};
export type SceneCollider = {
  minX: number; maxX: number; minZ: number; maxZ: number; minY: number; maxY: number;
  geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; wallTriangles: Uint32Array;
  blocksMovement: boolean; blocksCamera: boolean;
};
type SceneSurface = {
  ax: number; ay: number; az: number; bx: number; by: number; bz: number; cx: number; cy: number; cz: number;
  maskTerrain: boolean;
};
export type SceneSurfaceIndex = Map<string, SceneSurface[]>;
const surfaceCellSize = 4;

const sceneRoot = (name: string) => `/model-assets/scn/${name}`;
const kindInfo: { kind: Kind; stride: number; index: number }[] = [
  { kind: 'sites2', stride: 7, index: 4 },
  { kind: 'ornaments2', stride: 15, index: 12 },
  { kind: 'citys2', stride: 7, index: 4 },
];
const yAxis = new THREE.Vector3(0, 1, 0);
const mirrorX = new THREE.Matrix4().makeScale(-1, 1, 1);

export function nativeSceneObjectTransform(baseMatrix: THREE.Matrix4, edit?: NativeSceneObjectEdit): THREE.Matrix4 {
  if (!edit) return baseMatrix.clone();
  const worldMatrix = mirrorX.clone().multiply(baseMatrix).multiply(mirrorX);
  const originalPosition = new THREE.Vector3();
  const originalQuaternion = new THREE.Quaternion();
  const originalScale = new THREE.Vector3();
  worldMatrix.decompose(originalPosition, originalQuaternion, originalScale);
  const originalYaw = new THREE.Euler().setFromQuaternion(originalQuaternion, 'YXZ').y;
  const rotation = new THREE.Quaternion().setFromAxisAngle(yAxis, edit.rotationY - originalYaw).multiply(originalQuaternion);
  const desiredWorld = new THREE.Matrix4().compose(new THREE.Vector3(...edit.position), rotation,
    new THREE.Vector3(edit.scale, edit.scale, edit.scale));
  return mirrorX.clone().multiply(desiredWorld).multiply(mirrorX);
}

export function nativeSceneObjectPose(baseMatrix: THREE.Matrix4, edit?: NativeSceneObjectEdit):
  { position: THREE.Vector3; quaternion: THREE.Quaternion; rotationY: number; scale: number } {
  const matrix = mirrorX.clone().multiply(nativeSceneObjectTransform(baseMatrix, edit)).multiply(mirrorX);
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  matrix.decompose(position, quaternion, scale);
  return { position, quaternion, rotationY: new THREE.Euler().setFromQuaternion(quaternion, 'YXZ').y, scale: scale.x };
}

export function applyNativeSceneObjectEdit(handle: NativeSceneObjectHandle, edit?: NativeSceneObjectEdit): void {
  const transform = nativeSceneObjectTransform(handle.baseMatrix, edit).multiply(handle.baseMatrix.clone().invert());
  const hidden = edit?.hidden === true;
  for (const part of handle.parts) {
    const matrix = hidden ? new THREE.Matrix4().makeScale(0, 0, 0) : transform.clone().multiply(part.baseMatrix);
    part.mesh.setMatrixAt(part.index, matrix);
    part.mesh.instanceMatrix.needsUpdate = true;
    part.mesh.computeBoundingSphere();
  }
}
const loader = new DDSLoader();
const xmlCache = new Map<string, Promise<Document>>();
const templateCache = new Map<string, Promise<Part[]>>();
const geometryCache = new Map<string, Promise<THREE.BufferGeometry>>();
const collisionGeometryCache = new Map<string, Promise<THREE.BufferGeometry>>();
const textureCache = new Map<string, Promise<THREE.CompressedTexture>>();
const wallTriangleCache = new WeakMap<THREE.BufferGeometry, Uint32Array>();

declare global {
  interface Window { __fightSceneObjectAssets?: Set<string> }
  interface ImportMeta { readonly env: { readonly DEV: boolean } }
}

type SceneObjectBundlePart = { file: string; files: string[] };
let sceneObjectBundleManifestPromise: Promise<{ sceneObjectBundleParts: SceneObjectBundlePart[] }> | null = null;
const sceneObjectBundlePromises = new Map<string, Promise<Record<string, Uint8Array>>>();

function sceneObjectAssetPath(url: string): string | null {
  try {
    const pathname = decodeURIComponent(new URL(url, window.location.href).pathname);
    const prefix = '/model-assets/';
    if (!pathname.startsWith(prefix)) return null;
    const relative = pathname.slice(prefix.length).toLowerCase();
    return relative.startsWith('obj/') ? relative : null;
  } catch {
    return null;
  }
}

async function fetchSceneObjectAsset(url: string): Promise<ArrayBuffer> {
  const assetPath = sceneObjectAssetPath(url);
  if (!assetPath) {
    const response = await fetch(url);
    if (!response.ok || response.headers.get('Content-Type')?.includes('text/html')) throw new Error(`资源不存在：${url}`);
    return response.arrayBuffer();
  }

  (window.__fightSceneObjectAssets ??= new Set()).add(assetPath);
  if (import.meta.env.DEV) {
    const response = await fetch(url);
    if (!response.ok || response.headers.get('Content-Type')?.includes('text/html')) throw new Error(`资源不存在：${url}`);
    return response.arrayBuffer();
  }

  sceneObjectBundleManifestPromise ??= fetch('/asset-manifest.json').then(async (response) => {
    if (!response.ok) throw new Error('场景物件资源索引加载失败');
    return response.json();
  });
  const manifest = await sceneObjectBundleManifestPromise;
  const part = manifest.sceneObjectBundleParts.find((candidate) => candidate.files.includes(assetPath));
  if (!part) throw new Error(`场景物件资源索引缺少文件：${assetPath}`);
  let bundlePromise = sceneObjectBundlePromises.get(part.file);
  if (!bundlePromise) {
    bundlePromise = fetch(`/${part.file}`).then(async (response) => {
      if (!response.ok) throw new Error(`场景物件资源包加载失败：${part.file}`);
      const bytes = await response.arrayBuffer();
      return unzipSync(new Uint8Array(bytes));
    });
    sceneObjectBundlePromises.set(part.file, bundlePromise);
  }
  const bundle = await bundlePromise;
  const entry = bundle[assetPath];
  if (!entry) throw new Error(`场景物件资源包缺少文件：${assetPath}`);
  const copy = new Uint8Array(entry.byteLength);
  copy.set(entry);
  return copy.buffer;
}

function wallTrianglesFor(geometry: THREE.BufferGeometry): Uint32Array {
  const cached = wallTriangleCache.get(geometry);
  if (cached) return cached;
  const positions = geometry.getAttribute('position');
  const indices = geometry.getIndex();
  if (!indices) return new Uint32Array();
  const result: number[] = [];
  for (let i = 0; i < indices.count; i += 3) {
    const a = indices.getX(i);
    const b = indices.getX(i + 1);
    const c = indices.getX(i + 2);
    const ax = positions.getX(a), ay = positions.getY(a), az = positions.getZ(a);
    const bx = positions.getX(b), by = positions.getY(b), bz = positions.getZ(b);
    const cx = positions.getX(c), cy = positions.getY(c), cz = positions.getZ(c);
    if (Math.max(ay, by, cy) - Math.min(ay, by, cy) < 0.2) continue;
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const length = Math.hypot(nx, ny, nz);
    if (length && Math.abs(ny) / length < 0.65) result.push(a, b, c);
  }
  const triangles = Uint32Array.from(result);
  wallTriangleCache.set(geometry, triangles);
  return triangles;
}

function surfaceCell(x: number, z: number): string {
  return `${Math.floor(x / surfaceCellSize)},${Math.floor(z / surfaceCellSize)}`;
}

function addSceneSurfaces(index: SceneSurfaceIndex, geometry: THREE.BufferGeometry, matrix: THREE.Matrix4, maskTerrain: boolean,
  minimumUpwardNormal = 0.55): void {
  const positions = geometry.getAttribute('position');
  const indices = geometry.getIndex();
  if (!indices) return;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), normal = new THREE.Vector3();
  for (let i = 0; i < indices.count; i += 3) {
    a.fromBufferAttribute(positions, indices.getX(i)).applyMatrix4(matrix);
    b.fromBufferAttribute(positions, indices.getX(i + 1)).applyMatrix4(matrix);
    c.fromBufferAttribute(positions, indices.getX(i + 2)).applyMatrix4(matrix);
    normal.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a));
    if (!normal.lengthSq() || Math.abs(normal.y) / normal.length() < minimumUpwardNormal) continue;
    const surface: SceneSurface = {
      ax: a.x, ay: a.y, az: a.z, bx: b.x, by: b.y, bz: b.z, cx: c.x, cy: c.y, cz: c.z, maskTerrain,
    };
    const minX = Math.floor(Math.min(a.x, b.x, c.x) / surfaceCellSize);
    const maxX = Math.floor(Math.max(a.x, b.x, c.x) / surfaceCellSize);
    const minZ = Math.floor(Math.min(a.z, b.z, c.z) / surfaceCellSize);
    const maxZ = Math.floor(Math.max(a.z, b.z, c.z) / surfaceCellSize);
    for (let cellX = minX; cellX <= maxX; cellX++) for (let cellZ = minZ; cellZ <= maxZ; cellZ++) {
      const key = `${cellX},${cellZ}`;
      const bucket = index.get(key) ?? [];
      bucket.push(surface);
      index.set(key, bucket);
    }
  }
}

// Third-party GLB scenes have no separate collision files. Reuse the same
// walkable-triangle and wall tests as the native scene objects.
export function indexSceneMesh(surfaces: SceneSurfaceIndex, colliders: SceneCollider[], mesh: THREE.Mesh): void {
  const geometry = mesh.geometry;
  if (!geometry.getIndex() || !geometry.getAttribute('position')) return;
  const matrix = mesh.matrixWorld.clone();
  addSceneSurfaces(surfaces, geometry, matrix, false);
  const box = new THREE.Box3().setFromObject(mesh);
  if (box.isEmpty()) return;
  const wallTriangles = wallTrianglesFor(geometry);
  const transparent = (Array.isArray(mesh.material) ? mesh.material : [mesh.material])
    .every((material) => material.transparent);
  colliders.push({
    minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z,
    minY: box.min.y, maxY: box.max.y, geometry, matrix, wallTriangles,
    blocksMovement: !transparent && wallTriangles.length > 0,
    blocksCamera: !transparent,
  });
}

export function sceneSurfaceHeightAt(index: SceneSurfaceIndex, x: number, z: number, currentFootY: number,
  maxStepUp = 0.95, maxDrop = 1.5, floorOnly = false): number | undefined {
  let best: number | undefined;
  for (const surface of index.get(surfaceCell(x, z)) ?? []) {
    if (floorOnly && !surface.maskTerrain) continue;
    const denominator = (surface.bz - surface.cz) * (surface.ax - surface.cx)
      + (surface.cx - surface.bx) * (surface.az - surface.cz);
    if (Math.abs(denominator) < 0.000001) continue;
    const wa = ((surface.bz - surface.cz) * (x - surface.cx) + (surface.cx - surface.bx) * (z - surface.cz)) / denominator;
    const wb = ((surface.cz - surface.az) * (x - surface.cx) + (surface.ax - surface.cx) * (z - surface.cz)) / denominator;
    const wc = 1 - wa - wb;
    if (wa < -0.0001 || wb < -0.0001 || wc < -0.0001) continue;
    const y = wa * surface.ay + wb * surface.by + wc * surface.cy;
    if (y > currentFootY + maxStepUp || y < currentFootY - maxDrop) continue;
    if (best === undefined || y > best) best = y;
  }
  return best;
}

function distanceToSegmentSquared(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az;
  const lengthSquared = dx * dx + dz * dz;
  const t = lengthSquared ? THREE.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / lengthSquared, 0, 1) : 0;
  return (x - ax - t * dx) ** 2 + (z - az - t * dz) ** 2;
}

function distanceToTriangleSquared(x: number, z: number, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): number {
  const cross = (px: number, pz: number, qx: number, qz: number) => (px - x) * (qz - z) - (pz - z) * (qx - x);
  const ab = cross(a.x, a.z, b.x, b.z);
  const bc = cross(b.x, b.z, c.x, c.z);
  const ca = cross(c.x, c.z, a.x, a.z);
  const projectedArea = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
  if (Math.abs(projectedArea) > 1e-7 && ((ab >= 0 && bc >= 0 && ca >= 0) || (ab <= 0 && bc <= 0 && ca <= 0))) return 0;
  return Math.min(
    distanceToSegmentSquared(x, z, a.x, a.z, b.x, b.z),
    distanceToSegmentSquared(x, z, b.x, b.z, c.x, c.z),
    distanceToSegmentSquared(x, z, c.x, c.z, a.x, a.z),
  );
}

export function blocksSceneMovement(colliders: SceneCollider[], previous: THREE.Vector3, next: THREE.Vector3, footY: number, radius = 0.35, height = 1.7): boolean {
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const radiusSquared = radius * radius;
  for (const collider of colliders) {
    if (!collider.blocksMovement || next.x < collider.minX - radius || next.x > collider.maxX + radius
      || next.z < collider.minZ - radius || next.z > collider.maxZ + radius
      || footY + height < collider.minY || footY + 0.25 > collider.maxY) continue;
    const position = collider.geometry.getAttribute('position');
    const triangles = collider.wallTriangles;
    for (let i = 0; i < triangles.length; i += 3) {
      a.fromBufferAttribute(position, triangles[i]).applyMatrix4(collider.matrix);
      b.fromBufferAttribute(position, triangles[i + 1]).applyMatrix4(collider.matrix);
      c.fromBufferAttribute(position, triangles[i + 2]).applyMatrix4(collider.matrix);
      if (Math.max(a.y, b.y, c.y) < footY + 0.25 || Math.min(a.y, b.y, c.y) > footY + height) continue;
      const distance = distanceToTriangleSquared(next.x, next.z, a, b, c);
      if (distance >= radiusSquared) continue;
      // Spawn markers can sit inside old scenery. Let the player move out.
      if (distance + 0.0001 < distanceToTriangleSquared(previous.x, previous.z, a, b, c)) return true;
    }
  }
  return false;
}

export function sceneCameraObstructionDistance(colliders: SceneCollider[], origin: THREE.Vector3, direction: THREE.Vector3, maxDistance: number): number {
  const ray = new THREE.Ray(origin, direction);
  const bounds = new THREE.Box3();
  const point = new THREE.Vector3();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let nearest = maxDistance;
  for (const collider of colliders) {
    if (!collider.blocksCamera) continue;
    bounds.min.set(collider.minX, collider.minY, collider.minZ);
    bounds.max.set(collider.maxX, collider.maxY, collider.maxZ);
    if (!ray.intersectBox(bounds, point)) continue;
    const positions = collider.geometry.getAttribute('position');
    const indices = collider.geometry.getIndex();
    if (!indices) continue;
    for (let i = 0; i < indices.count; i += 3) {
      a.fromBufferAttribute(positions, indices.getX(i)).applyMatrix4(collider.matrix);
      b.fromBufferAttribute(positions, indices.getX(i + 1)).applyMatrix4(collider.matrix);
      c.fromBufferAttribute(positions, indices.getX(i + 2)).applyMatrix4(collider.matrix);
      if (!ray.intersectTriangle(a, b, c, false, point)) continue;
      const distance = point.distanceTo(origin);
      if (distance > 0.12 && distance < nearest) nearest = distance;
    }
  }
  return nearest;
}

function assetUrl(reference: string): string {
  const normalized = reference.replaceAll('\\', '/').replace(/^\$\(res\)\/?/i, '').replace(/\/+/g, '/');
  return `/model-assets/${normalized.toLowerCase()}`;
}

async function fetchBytes(url: string): Promise<ArrayBuffer> {
  return fetchSceneObjectAsset(url);
}

function readXml(url: string): Promise<Document> {
  let promise = xmlCache.get(url);
  if (!promise) {
    promise = fetchBytes(url).then((bytes) => {
      const view = new DataView(bytes);
      const utf16 = bytes.byteLength >= 2 && view.getUint16(0, true) === 0xfeff;
      const text = new TextDecoder(utf16 ? 'utf-16le' : 'utf-8').decode(bytes);
      const xml = new DOMParser().parseFromString(text, 'application/xml');
      if (xml.querySelector('parsererror')) throw new Error(`XML 无法解析：${url}`);
      return xml;
    });
    xmlCache.set(url, promise);
  }
  return promise;
}

function childText(element: Element, name: string): string {
  return element.querySelector(`:scope > ${name}`)?.textContent?.trim() ?? '';
}

function numbers(text: string, expected: number): number[] {
  const values = text.replace(/[{}]/g, '').split(',').map(Number);
  return values.length === expected && values.every(Number.isFinite) ? values : [];
}

function localMatrix(pos: string, rot: string, scale = 1): THREE.Matrix4 {
  const p = numbers(pos, 3);
  const r = numbers(rot, 4);
  const quaternion = r.length ? new THREE.Quaternion(r[0], r[1], r[2], r[3]).normalize() : new THREE.Quaternion();
  return new THREE.Matrix4().compose(
    new THREE.Vector3(...(p.length ? p : [0, 0, 0]) as [number, number, number]),
    quaternion,
    new THREE.Vector3(scale, scale, scale),
  );
}

function loadTemplate(reference: string): Promise<Part[]> {
  const url = reference.startsWith('/model-assets/') ? reference : assetUrl(reference);
  let promise = templateCache.get(url);
  if (promise) return promise;
  promise = (async () => {
    const xml = await readXml(url);
    const extension = url.split('.').pop();
    if (extension === 'ort') {
      const model = xml.querySelector('Model')?.textContent?.trim();
      if (!model) throw new Error(`ORT 缺少 Model：${url}`);
      return loadTemplate(model);
    }
    if (extension === 'cct') {
      const scaling = Number(xml.querySelector('Scaling')?.textContent ?? 1) || 1;
      const solid = Number(xml.querySelector('SolidRange')?.textContent ?? 0) >= 0.25;
      const renderItems = new Set((xml.querySelector('RenderItem')?.textContent ?? '').split(/[,*]/).map((item) => item.trim()).filter(Boolean));
      const plants = [...xml.querySelectorAll('Plant')].filter((plant) => !renderItems.size || renderItems.has(plant.getAttribute('Name') ?? ''));
      const buildings = [...xml.querySelectorAll('Building')];
      if (!plants.length && !buildings.length) throw new Error(`CCT 没有静态网格：${url}`);
      const plantParts: Part[] = plants.flatMap((plant) => {
        const mesh = childText(plant, 'MeshFile');
        if (!mesh) return [];
        const meshType = childText(plant, 'MeshType').toLowerCase();
        const foliage = meshType === 'leaf' || meshType === 'grass';
        return [{
          mesh: assetUrl(mesh),
          texture: childText(plant, 'TextureFile') ? assetUrl(childText(plant, 'TextureFile')) : '',
          lightMap: '',
          leaf: meshType === 'leaf',
          foliage,
          plant: true,
          transparent: childText(plant, 'Transparent').toLowerCase() === 'yes',
          doubleSided: childText(plant, 'Dual').toLowerCase() === 'yes',
          solid: solid && !foliage,
          collisionOnly: false,
          matrix: new THREE.Matrix4().makeScale(scaling, scaling, scaling),
        }];
      });
      const buildingParts: Part[] = buildings.flatMap((building) => {
        const mesh = childText(building, 'MeshFile');
        if (!mesh) return [];
        const texture = childText(building, 'BaseMap');
        return [{
          mesh: assetUrl(mesh),
          texture: texture ? assetUrl(texture) : '',
          lightMap: childText(building, 'LightMap') ? assetUrl(childText(building, 'LightMap')) : '',
          leaf: false,
          foliage: false,
          plant: false,
          transparent: childText(building, 'SemiTransparent').toLowerCase() === 'yes',
          // Many building walls only have outward-facing triangles. Keep their
          // reverse side visible when the camera enters a room.
          doubleSided: true,
          solid: true,
          collisionOnly: false,
          matrix: new THREE.Matrix4().makeScale(scaling, scaling, scaling),
        }];
      });
      return [...plantParts, ...buildingParts];
    }
    if (extension === 'sit' || extension === 'cty') {
      const elements = [...(extension === 'sit' ? xml.querySelectorAll('Brick') : xml.querySelectorAll('Fitment, Villa'))];
      const parts: Part[] = [];
      const childName = extension === 'sit' ? 'Model' : 'Bld';
      const references = [...new Set(elements.map((element) => childText(element, childName)).filter(Boolean))];
      // Fetch each distinct child once before placing the repeated instances.
      for (let start = 0; start < references.length; start += 32) {
        await Promise.allSettled(references.slice(start, start + 32).map(loadTemplate));
      }
      for (const element of elements) {
        const child = childText(element, childName);
        if (!child) continue;
        try {
          const childParts = await loadTemplate(child);
          const transform = localMatrix(childText(element, 'Pos'), childText(element, 'Rot'), Number(childText(element, 'Scale')) || 1);
          for (const part of childParts) parts.push({ ...part, matrix: transform.clone().multiply(part.matrix) });
          const physics = extension === 'sit' ? childText(element, 'Phy') : '';
          if (/\.pmf$/i.test(physics)) parts.push({
            mesh: assetUrl(physics), texture: '', lightMap: '', leaf: false, foliage: false, plant: false,
            transparent: false, doubleSided: false, solid: true, collisionOnly: true,
            matrix: transform,
          });
        } catch {
          // A missing nested effect or asset should not hide the rest of the building.
        }
      }
      if (!parts.length) throw new Error(`${extension.toUpperCase()} 没有可载入部件：${url}`);
      return parts;
    }
    throw new Error(`尚未支持的场景物件：${url}`);
  })();
  templateCache.set(url, promise);
  return promise;
}

// Expand a placed building while filtering its nested .cty decorations in
// world space. The building's own components and .sit mesh internals remain
// intact. This intentionally bypasses templateCache because the selected
// decorations depend on the building instance's position.
async function loadTemplateWithinRadius(
  reference: string,
  parentMatrix: THREE.Matrix4,
  center: { x: number; z: number },
  radius: number,
  collisionMeshAllowlist?: Set<string> | null,
  collisionMeshPrefixes: string[] = [],
): Promise<Part[]> {
  const url = reference.startsWith('/model-assets/') ? reference : assetUrl(reference);
  const xml = await readXml(url);
  const extension = url.split('.').pop()?.toLowerCase();
  if (extension === 'ort') {
    const model = xml.querySelector('Model')?.textContent?.trim();
    if (!model) throw new Error(`ORT 缺少 Model：${url}`);
    return loadTemplateWithinRadius(model, parentMatrix, center, radius, collisionMeshAllowlist, collisionMeshPrefixes);
  }
  if (extension !== 'cty') return loadTemplate(url);

  const elements = [...xml.querySelectorAll('Fitment, Villa')];
  const parentDirectory = url.slice(0, url.lastIndexOf('/'));
  const radiusSquared = radius * radius;
  const selected: { element: Element; child: string; transform: THREE.Matrix4; childWorld: THREE.Matrix4 }[] = [];
  for (const element of elements) {
    const child = childText(element, 'Bld');
    if (!child) continue;
    const transform = localMatrix(childText(element, 'Pos'), childText(element, 'Rot'), Number(childText(element, 'Scale')) || 1);
    const childWorld = parentMatrix.clone().multiply(transform);
    const origin = new THREE.Vector3().setFromMatrixPosition(childWorld);
    const childUrl = assetUrl(child);
    const childDirectory = childUrl.slice(0, childUrl.lastIndexOf('/'));
    const isBuildingComponent = element.tagName.toLowerCase() === 'villa' || childDirectory === parentDirectory;
    const outsideRadius = (origin.x - center.x) ** 2 + (origin.z - center.z) ** 2 > radiusSquared;
    if (!isBuildingComponent && outsideRadius) {
      // Some buildings place their walkable floor as a large child whose
      // origin is farther away than the prop radius. Keep it when its solid
      // geometry still covers the arena; small distant decorations stay out.
      const parts = await loadTemplate(child).catch(() => []);
      let overlapsArena = false;
      for (const part of parts) {
        if (!part.solid && !part.collisionOnly) continue;
        if (part.collisionOnly && collisionMeshAllowlist && !collisionMeshAllowlist.has(part.mesh)
          && !collisionMeshPrefixes.some((prefix) => part.mesh.startsWith(prefix))) continue;
        const geometry = await (part.collisionOnly ? loadCollisionGeometry(part.mesh) : loadGeometry(part.mesh)).catch(() => null);
        if (!geometry) continue;
        geometry.computeBoundingBox();
        if (!geometry.boundingBox) continue;
        const bounds = geometry.boundingBox.clone().applyMatrix4(childWorld.clone().multiply(part.matrix));
        const dx = Math.max(bounds.min.x - center.x, 0, center.x - bounds.max.x);
        const dz = Math.max(bounds.min.z - center.z, 0, center.z - bounds.max.z);
        if (dx * dx + dz * dz <= radiusSquared) {
          overlapsArena = true;
          break;
        }
      }
      if (!overlapsArena) continue;
    }
    selected.push({ element, child, transform, childWorld });
  }
  const parts: Part[] = [];
  for (let start = 0; start < selected.length; start += 32) {
    const expanded = await Promise.all(selected.slice(start, start + 32).map(async ({ element, child, transform, childWorld }) => {
      try {
        const childParts = await loadTemplateWithinRadius(child, childWorld, center, radius, collisionMeshAllowlist, collisionMeshPrefixes);
        const childPartsInParent = childParts.map((part) => ({ ...part, matrix: transform.clone().multiply(part.matrix) }));
        return childPartsInParent;
      } catch {
        // A missing nested effect or asset should not hide the rest of the building.
        return [];
      }
    }));
    parts.push(...expanded.flat());
  }
  return parts;
}

function parseInstances(xml: Document, kind: Kind, stride: number, indexColumn: number, centerX: number, centerZ: number,
  tileX: number, tileZ: number): { id: string; reference: string; matrix: THREE.Matrix4 }[] {
  const names = [...xml.querySelectorAll('NameTable > value')].map((node) => node.textContent?.trim() ?? '');
  const raw = xml.querySelector('Instance')?.textContent?.trim() ?? '';
  if (!raw) return [];
  const values = raw.split(',').filter((value) => value !== '').map(Number);
  if (values.length % stride !== 0) throw new Error(`${kind} 实例数组长度异常`);
  const instances = [];
  for (let offset = 0; offset < values.length; offset += stride) {
    const record = values.slice(offset, offset + stride);
    const reference = names[record[indexColumn]];
    if (!reference || !record.every(Number.isFinite)) continue;
    const position = kind === 'ornaments2'
      ? new THREE.Vector3(record[1] - centerX, record[2], record[3] - centerZ)
      : new THREE.Vector3(record[0] - centerX, record[1], record[2] - centerZ);
    const rotation = kind === 'ornaments2'
      ? new THREE.Quaternion(record[4], record[5], record[6], record[7]).normalize()
      : new THREE.Quaternion().setFromAxisAngle(yAxis, record[3] * Math.PI / 2);
    const scale = kind === 'ornaments2' ? record[0] : 1;
    instances.push({ id: `${kind}:${tileX},${tileZ}:${offset / stride}`, reference,
      matrix: new THREE.Matrix4().compose(position, rotation, new THREE.Vector3(scale, scale, scale)) });
  }
  return instances;
}

async function loadGeometry(url: string): Promise<THREE.BufferGeometry> {
  let promise = geometryCache.get(url);
  if (!promise) {
    promise = fetchBytes(url).then(parsePmf);
    geometryCache.set(url, promise);
  }
  return promise;
}

function loadCollisionGeometry(url: string): Promise<THREE.BufferGeometry> {
  let promise = collisionGeometryCache.get(url);
  if (promise) return promise;
  promise = fetchBytes(url).then((bytes) => {
    const view = new DataView(bytes);
    if (view.byteLength < 48 || String.fromCharCode(...new Uint8Array(bytes, 4, 3)) !== 'PMF') throw new Error(`碰撞网格头异常：${url}`);
    const format = view.getUint32(12, true);
    if (format !== 1) return parsePmf(bytes);
    const vertexCount = view.getUint32(16, true);
    const triangleCount = view.getUint32(20, true);
    const indexStart = view.byteLength - triangleCount * 6;
    if (!vertexCount || indexStart < 48 + vertexCount * 12) throw new Error(`碰撞网格长度异常：${url}`);
    const positions = new Float32Array(vertexCount * 3);
    for (let i = 0; i < positions.length; i++) positions[i] = view.getFloat32(48 + i * 4, true);
    const indices = new Uint16Array(triangleCount * 3);
    for (let i = 0; i < indices.length; i++) indices[i] = view.getUint16(indexStart + i * 2, true);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    return geometry;
  });
  collisionGeometryCache.set(url, promise);
  return promise;
}

function loadTexture(url: string, role: 'base' | 'light'): Promise<THREE.CompressedTexture> {
  const cacheKey = `${role}|${url}`;
  let promise = textureCache.get(cacheKey);
  if (!promise) {
    promise = fetchBytes(url).then(async (bytes) => {
      if (bytes.byteLength < 4 || new DataView(bytes).getUint32(0, true) !== 0x20534444) throw new Error(`DDS 贴图无效：${url}`);
      const localUrl = URL.createObjectURL(new Blob([bytes]));
      try {
        return await loader.loadAsync(localUrl);
      } finally {
        URL.revokeObjectURL(localUrl);
      }
    }).then((texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.channel = role === 'light' ? 1 : 0;
      if (role === 'base') texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.anisotropy = 16;
      texture.magFilter = THREE.LinearFilter;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.needsUpdate = true;
      return texture;
    });
    textureCache.set(cacheKey, promise);
  }
  return promise;
}

export async function loadSpecialObjectPreview(reference: string): Promise<{ group: THREE.Group; parts: number; missing: number }> {
  if (!/^obj\/special\/[\w-]+\/(?:brick|bld)\/[\w.-]+\.(?:ort|cct|sit|cty)$/i.test(reference)) {
    throw new Error(`物品路径无效：${reference}`);
  }
  const parts = (await loadTemplate(`/model-assets/${reference}`)).filter((part) => !part.collisionOnly);
  const group = new THREE.Group();
  let missing = 0;
  for (let start = 0; start < parts.length; start += 8) {
    const batch = parts.slice(start, start + 8);
    const results = await Promise.allSettled(batch.map(async (part) => {
      const geometry = await loadGeometry(part.mesh);
      const texture = part.texture ? await loadTexture(part.texture, 'base').catch(() => null) : null;
      const lightMap = part.lightMap && geometry.hasAttribute('uv2') ? await loadTexture(part.lightMap, 'light').catch(() => null) : null;
      return { geometry, texture, lightMap };
    }));
    for (let i = 0; i < batch.length; i++) {
      const result = results[i];
      if (result.status !== 'fulfilled') { missing++; continue; }
      const part = batch[i];
      const material = new THREE.MeshLambertMaterial({
        map: result.value.texture,
        lightMap: result.value.lightMap,
        lightMapIntensity: result.value.lightMap ? 1 : 0,
        color: result.value.texture ? 0xffffff : 0x9aa99a,
        alphaTest: part.plant || part.transparent ? 0.42 : 0,
        side: part.foliage || part.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
        fog: false,
      });
      const mesh = new THREE.Mesh(result.value.geometry, material);
      mesh.name = part.mesh.split('/').pop() ?? part.mesh;
      mesh.matrix.copy(part.matrix);
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
  }
  if (!group.children.length) throw new Error(`物品没有可显示的网格：${reference}`);
  group.updateMatrixWorld(true);
  return { group, parts: group.children.length, missing };
}

export async function loadSceneObjects(
  name: string,
  tiles: Tile[],
  centerX: number,
  centerZ: number,
  onProgress: (message: string) => void,
  options: {
    spatialCellSize?: number;
    shadowRadius?: number;
    placementRadius?: number;
    placementRadii?: Partial<Record<Kind, number>>;
    nestedPlacementRadius?: number;
    collisionMeshAllowlist?: string[];
    collisionMeshPrefixes?: string[];
    surfaceMeshPrefixes?: string[];
    surfaceSlopeThreshold?: number;
    placementCenter?: { x: number; z: number };
    placementExclusions?: { bounds: { minX: number; maxX: number; minZ: number; maxZ: number }; exceptKinds?: Kind[] }[];
    nativeObjectEdits?: NativeSceneObjectEdit[];
    editableObjects?: boolean;
  } = {},
): Promise<{
  group: THREE.Group; placements: number; instances: number; missingTemplates: number; missingMeshes: number;
  colliders: SceneCollider[]; surfaces: SceneSurfaceIndex; updateWind: (time: number) => void;
  objectHandles: Map<string, NativeSceneObjectHandle>;
}> {
  if (!/^[\w-]+$/.test(name)) throw new Error(`场景目录名无效：${name}`);
  const clusterTiles = 2;
  const spatialCellSize = options.spatialCellSize;
  const placements = new Map<string, { reference: string; kind: Kind; clusterX: number; clusterZ: number;
    instances: { id: string; matrix: THREE.Matrix4; blocking: boolean }[] }>();
  const edits = new Map((options.nativeObjectEdits ?? []).map((edit) => [edit.id, edit]));
  const objectHandles = new Map<string, NativeSceneObjectHandle>();
  for (const { kind, stride, index } of kindInfo) {
    const results = await Promise.allSettled(tiles.map(async ({ x, z }) => {
      const xml = await readXml(`${sceneRoot(name)}/(${x},${z})/${kind}.xml`);
      return { x, z, instances: parseInstances(xml, kind, stride, index, centerX, centerZ, x, z) };
    }));
    for (const result of results) {
      if (result.status !== 'fulfilled') continue;
      const { x, z, instances } = result.value;
      const placementRadius = options.placementRadii?.[kind] ?? options.placementRadius;
      for (const instance of instances) {
        if (edits.get(instance.id)?.hidden && !options.editableObjects) continue;
        if (placementRadius !== undefined && options.placementCenter) {
          const dx = instance.matrix.elements[12] - options.placementCenter.x;
          const dz = instance.matrix.elements[14] - options.placementCenter.z;
          if (dx * dx + dz * dz > placementRadius ** 2) continue;
        }
        const edit = edits.get(instance.id);
        const x = edit ? -edit.position[0] : instance.matrix.elements[12];
        const z = edit ? edit.position[2] : instance.matrix.elements[14];
        if (options.placementExclusions?.some(({ bounds, exceptKinds = [] }) =>
          !exceptKinds.includes(kind)
          && x >= bounds.minX && x <= bounds.maxX
          && z >= bounds.minZ && z <= bounds.maxZ,
        )) continue;
        const clusterX = spatialCellSize
          ? Math.floor(x / spatialCellSize)
          : Math.floor((x + centerX) / (clusterTiles * 256));
        const clusterZ = spatialCellSize
          ? Math.floor(z / spatialCellSize)
          : Math.floor((z + centerZ) / (clusterTiles * 256));
        const reference = assetUrl(instance.reference);
        const key = `${kind}|${reference}|${clusterX},${clusterZ}`;
        const bucket = placements.get(key) ?? { reference, kind, clusterX, clusterZ, instances: [] };
        bucket.instances.push({ id: instance.id, matrix: instance.matrix, blocking: kind !== 'ornaments2' });
        placements.set(key, bucket);
        if (options.editableObjects) objectHandles.set(instance.id, {
          id: instance.id, reference, baseMatrix: instance.matrix.clone(), parts: [],
        });
      }
    }
  }

  const buckets = new Map<string, Bucket>();
  const placementsCount = [...placements.values()].reduce((sum, batch) => sum + batch.instances.length, 0);
  const colliders: SceneCollider[] = [];
  const surfaces: SceneSurfaceIndex = new Map();
  const collisionMeshAllowlist = options.collisionMeshAllowlist
    ? new Set(options.collisionMeshAllowlist.map((mesh) => assetUrl(mesh)))
    : null;
  const collisionMeshPrefixes = (options.collisionMeshPrefixes ?? []).map((prefix) => assetUrl(prefix));
  const surfaceMeshPrefixes = (options.surfaceMeshPrefixes ?? []).map((prefix) => assetUrl(prefix));
  const windTime = { value: 0 };
  let missingTemplates = 0;
  const templateIssues: string[] = [];
  const meshIssues: string[] = [];
  const entries = [...placements.values()];
  // Most time on a cold scene is spent waiting for template and mesh requests.
  // Keep several independent references in flight without flooding the browser.
  const templateBatchSize = 16;
  for (let start = 0; start < entries.length; start += templateBatchSize) {
    const batch = entries.slice(start, start + templateBatchSize);
    const templates = await Promise.allSettled(batch.map(async (entry) => {
      if (entry.kind === 'citys2' && options.nestedPlacementRadius !== undefined && options.placementCenter) {
        return Promise.all(entry.instances.map(async (instance) => ({
        parts: await loadTemplateWithinRadius(entry.reference, instance.matrix, options.placementCenter!, options.nestedPlacementRadius!, collisionMeshAllowlist, collisionMeshPrefixes),
          instances: [{ ...instance, blocking: true }],
        })));
      }
      return [{ parts: await loadTemplate(entry.reference), instances: entry.instances }];
    }));
    const expandedEntries: { source: typeof batch[number]; parts: Part[]; instances: typeof batch[number]['instances'] }[] = [];
    for (let i = 0; i < batch.length; i++) {
      const result = templates[i];
      if (result.status !== 'fulfilled') {
        missingTemplates += batch[i].instances.length;
        if (templateIssues.length < 5) templateIssues.push(`${batch[i].reference}: ${String(result.reason)}`);
        continue;
      }
      expandedEntries.push(...result.value.map((item) => ({ source: batch[i], ...item })));
    }
    const meshes = new Map<string, { mesh: string; collisionOnly: boolean }>();
    for (const entry of expandedEntries) for (const part of entry.parts) {
      if (part.collisionOnly && collisionMeshAllowlist && !collisionMeshAllowlist.has(part.mesh)
        && !collisionMeshPrefixes.some((prefix) => part.mesh.startsWith(prefix))) continue;
      meshes.set(`${part.collisionOnly}|${part.mesh}`, part);
    }
    const meshList = [...meshes.values()];
    for (let meshStart = 0; meshStart < meshList.length; meshStart += 32) {
      await Promise.allSettled(meshList.slice(meshStart, meshStart + 32).map((part) =>
        part.collisionOnly ? loadCollisionGeometry(part.mesh) : loadGeometry(part.mesh)));
    }
    for (const expandedEntry of expandedEntries) {
      const entriesForReference = expandedEntry.source;
      for (const part of expandedEntry.parts) {
        if (part.collisionOnly && collisionMeshAllowlist && !collisionMeshAllowlist.has(part.mesh)
          && !collisionMeshPrefixes.some((prefix) => part.mesh.startsWith(prefix))) continue;
        const key = `${entriesForReference.clusterX},${entriesForReference.clusterZ}|${part.mesh}|${part.texture}|${part.lightMap}|${part.foliage}|${part.plant}|${part.transparent}|${part.doubleSided}`;
        const bucket = buckets.get(key) ?? { part, matrices: [], baseMatrices: [], objectIds: [],
          clusterX: entriesForReference.clusterX, clusterZ: entriesForReference.clusterZ };
        let sourceBox: THREE.Box3 | null = null;
        let collisionGeometry: THREE.BufferGeometry | null = null;
        let wallTriangles: Uint32Array = new Uint32Array();
        const renderMeshCollisionEnabled = !collisionMeshAllowlist && !part.collisionOnly && !part.foliage
          && expandedEntry.instances.some((entry) => entry.blocking || part.solid);
        const collisionPartEnabled = part.collisionOnly && (!collisionMeshAllowlist || collisionMeshAllowlist.has(part.mesh)
          || collisionMeshPrefixes.some((prefix) => part.mesh.startsWith(prefix)));
        const floorTexture = /(?:dimian|gx_jzdi_|diban)/i.test(part.texture);
        const taggedWalkableSurface = surfaceMeshPrefixes.some((prefix) => part.mesh.startsWith(prefix));
        const floorSurfaceEnabled = Boolean(collisionMeshAllowlist) && !part.collisionOnly && (floorTexture || taggedWalkableSurface);
        if (collisionPartEnabled || renderMeshCollisionEnabled || floorSurfaceEnabled) {
          const geometry = await (part.collisionOnly ? loadCollisionGeometry(part.mesh) : loadGeometry(part.mesh)).catch(() => null);
          if (geometry) {
            geometry.computeBoundingBox();
            sourceBox = geometry.boundingBox?.clone() ?? null;
            collisionGeometry = geometry;
            if (collisionPartEnabled || renderMeshCollisionEnabled) wallTriangles = wallTrianglesFor(geometry);
          }
        }
        for (const entry of expandedEntry.instances) {
          const baseMatrix = entry.matrix.clone().multiply(part.matrix);
          const edit = edits.get(entry.id);
          const matrix = edit?.hidden ? new THREE.Matrix4().makeScale(0, 0, 0)
            : edit ? nativeSceneObjectTransform(entry.matrix, edit).multiply(entry.matrix.clone().invert()).multiply(baseMatrix)
              : baseMatrix.clone();
          if (!part.collisionOnly) {
            bucket.matrices.push(matrix);
            if (options.editableObjects) {
              bucket.baseMatrices.push(baseMatrix);
              bucket.objectIds.push(entry.id);
            }
          }
          const blocksMovement = part.collisionOnly
            ? collisionPartEnabled && !part.foliage
            : renderMeshCollisionEnabled && (entry.blocking || part.solid);
          const blocksCamera = collisionMeshAllowlist
            ? collisionPartEnabled && !part.foliage
            : !part.foliage && !part.collisionOnly;
          if (!edit?.hidden && collisionGeometry && (collisionPartEnabled || floorSurfaceEnabled)) {
            addSceneSurfaces(surfaces, collisionGeometry, matrix, floorTexture && !part.collisionOnly, options.surfaceSlopeThreshold);
          }
          if (!edit?.hidden && (blocksMovement || blocksCamera) && sourceBox && collisionGeometry) {
            const box = sourceBox.clone().applyMatrix4(matrix);
            if ((blocksMovement && wallTriangles.length && box.max.y - box.min.y > (part.collisionOnly ? 0.25 : 0.5))
              || (blocksCamera && box.max.y - box.min.y > 0.05)) {
              colliders.push({ minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z, minY: box.min.y, maxY: box.max.y,
                geometry: collisionGeometry, matrix, wallTriangles, blocksMovement, blocksCamera });
            }
          }
        }
        if (!part.collisionOnly) buckets.set(key, bucket);
      }
    }
    onProgress(`正在解析物件 ${Math.min(start + templateBatchSize, entries.length)}/${entries.length} 类`);
  }

  const group = new THREE.Group();
  group.name = `${name} objects`;
  const clusterGroups = new Map<string, THREE.Group>();
  let instances = 0;
  let missingMeshes = 0;
  const drawable = [...buckets.values()];
  const meshBatchSize = 16;
  for (let start = 0; start < drawable.length; start += meshBatchSize) {
    const batch = drawable.slice(start, start + meshBatchSize);
    const loaded = await Promise.allSettled(batch.map(async ({ part }) => {
      const geometry = await loadGeometry(part.mesh);
      const texture = part.texture ? await loadTexture(part.texture, 'base').catch(() => null) : null;
      const lightMap = part.lightMap && geometry.hasAttribute('uv2') ? await loadTexture(part.lightMap, 'light').catch(() => null) : null;
      return { geometry, texture, lightMap };
    }));
    for (let i = 0; i < batch.length; i++) {
      const result = loaded[i];
      const { part, matrices, baseMatrices, objectIds } = batch[i];
      if (result.status !== 'fulfilled') {
        missingMeshes += matrices.length;
        if (meshIssues.length < 5) meshIssues.push(`${part.mesh}: ${String(result.reason)}`);
        continue;
      }
      const material = new THREE.MeshLambertMaterial({
        map: result.value.texture,
        lightMap: result.value.lightMap,
        lightMapIntensity: result.value.lightMap ? 1 : 0,
        color: result.value.texture ? 0xffffff : 0x9aa99a,
        alphaTest: part.plant || part.transparent ? 0.42 : 0,
        alphaToCoverage: part.plant,
        side: part.foliage || part.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
        fog: false,
      });
      if (part.foliage) {
        const bounds = result.value.geometry.boundingBox ?? (result.value.geometry.computeBoundingBox(), result.value.geometry.boundingBox!);
        material.onBeforeCompile = (shader) => {
          shader.uniforms.windTime = windTime;
          shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float windTime;');
          shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `
            #include <begin_vertex>
            float windWeight = clamp((position.y - ${bounds.min.y.toFixed(6)}) / ${Math.max(0.1, bounds.max.y - bounds.min.y).toFixed(6)}, 0.0, 1.0);
            float windPhase = windTime * 1.4 + position.x * 0.65 + position.z * 0.37;
            #ifdef USE_INSTANCING
              windPhase += instanceMatrix[3].x * 0.13 + instanceMatrix[3].z * 0.09;
            #endif
            transformed.x += sin(windPhase) * windWeight * 0.07;
            transformed.z += cos(windPhase * 0.83) * windWeight * 0.045;
          `);
        };
      }
      const mesh = new THREE.InstancedMesh(result.value.geometry, material, matrices.length);
      mesh.name = part.mesh.split('/').pop() ?? 'object';
      // Keep the shadow pass bounded: large decoration batches can contain
      // thousands of instances spread across the whole village.
      const shadowEligible = part.solid && !part.plant && !part.foliage && matrices.length <= 64;
      if (spatialCellSize && options.shadowRadius !== undefined) {
        const cellCenterX = -(batch[i].clusterX + 0.5) * spatialCellSize;
        const cellCenterZ = (batch[i].clusterZ + 0.5) * spatialCellSize;
        const cellRadius = spatialCellSize * Math.SQRT1_2;
        mesh.castShadow = shadowEligible && Math.hypot(cellCenterX, cellCenterZ) <= options.shadowRadius + cellRadius;
      } else {
        mesh.castShadow = shadowEligible;
      }
      mesh.receiveShadow = part.solid && !part.plant && !part.foliage;
      matrices.forEach((matrix, index) => mesh.setMatrixAt(index, matrix));
      if (options.editableObjects) {
        mesh.userData.sceneObjectIds = objectIds;
        objectIds.forEach((id, index) => objectHandles.get(id)?.parts.push({ mesh, index, baseMatrix: baseMatrices[index] }));
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      const clusterKey = `${batch[i].clusterX},${batch[i].clusterZ}`;
      let cluster = clusterGroups.get(clusterKey);
      if (!cluster) {
        cluster = new THREE.Group();
        cluster.name = `${name} objects ${clusterKey}`;
        if (spatialCellSize) {
          cluster.userData.sceneVisibilityCenter = new THREE.Vector3(
            -(batch[i].clusterX + 0.5) * spatialCellSize, 0, (batch[i].clusterZ + 0.5) * spatialCellSize,
          );
          cluster.userData.sceneVisibilityRadius = spatialCellSize * Math.SQRT1_2;
        } else {
          const tileWorldSize = 256 * clusterTiles;
          const absoluteX = (batch[i].clusterX * clusterTiles + clusterTiles / 2) * 256;
          const absoluteZ = (batch[i].clusterZ * clusterTiles + clusterTiles / 2) * 256;
          cluster.userData.sceneVisibilityCenter = new THREE.Vector3(centerX - absoluteX, 0, absoluteZ - centerZ);
          cluster.userData.sceneVisibilityRadius = tileWorldSize * Math.SQRT1_2;
        }
        clusterGroups.set(clusterKey, cluster);
      }
      cluster.add(mesh);
      instances += matrices.length;
    }
    onProgress(`正在装配物件 ${Math.min(start + meshBatchSize, drawable.length)}/${drawable.length} 种网格`);
  }
  group.add(...clusterGroups.values());
  if (templateIssues.length || meshIssues.length) console.warn(`${name} 尚未支持的物体资源样本\n${[...templateIssues, ...meshIssues].join('\n')}`);
  return { group, placements: placementsCount, instances, missingTemplates, missingMeshes, colliders, surfaces, objectHandles,
    updateWind: (time) => { windTime.value = time; } };
}

export function updateSceneObjectVisibility(group: THREE.Group, viewerX: number, viewerZ: number, maxDistance = 500): void {
  const maxDistanceSquared = maxDistance * maxDistance;
  for (const cluster of group.children) {
    const center = cluster.userData.sceneVisibilityCenter as THREE.Vector3 | undefined;
    if (!center) continue;
    const radius = Number(cluster.userData.sceneVisibilityRadius) || 0;
    const dx = center.x - viewerX;
    const dz = center.z - viewerZ;
    cluster.visible = dx * dx + dz * dz <= (maxDistance + radius) ** 2;
  }
}
