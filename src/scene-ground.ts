import * as THREE from 'three';
import { DDSLoader } from 'three/addons/loaders/DDSLoader.js';

type Layer = { url: string; scaleX: number; scaleZ: number };
export type GroundPass = { id: number; map: THREE.CompressedTexture; alphaMap: THREE.DataTexture | null };

const sceneRoot = (name: string) => `/model-assets/scn/${name}`;
const loader = new DDSLoader();
const textureCache = new Map<string, Promise<THREE.CompressedTexture>>();
const placedTextureCache = new Map<string, Promise<THREE.CompressedTexture>>();

async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok || response.headers.get('Content-Type')?.includes('text/html')) throw new Error(`地表资源读取失败：${url}`);
  return response.arrayBuffer();
}

function childText(element: Element, name: string): string {
  return element.querySelector(`:scope > ${name}`)?.textContent?.trim() ?? '';
}

function assetUrl(reference: string): string {
  return `/model-assets/${reference.replaceAll('\\', '/').replace(/^\$\(res\)\/?/i, '').replace(/\/+/g, '/').toLowerCase()}`;
}

export async function loadGroundLayers(name = 'fb_xiaosangcun'): Promise<Map<number, Layer>> {
  const bytes = await fetchBytes(`${sceneRoot(name)}/layer.xml`);
  const utf16 = bytes.byteLength >= 2 && new DataView(bytes).getUint16(0, true) === 0xfeff;
  const xml = new DOMParser().parseFromString(new TextDecoder(utf16 ? 'utf-16le' : 'utf-8').decode(bytes), 'application/xml');
  if (xml.querySelector('parsererror')) throw new Error('地表 layer.xml 无法解析');
  const layers = new Map<number, Layer>();
  for (const element of xml.querySelectorAll('Layer')) {
    const index = Number(childText(element, 'Index'));
    const texture = childText(element, 'Texture');
    const alias = childText(element, 'Alias').toLowerCase();
    const scale = childText(element, 'Scale').replace(/[{}]/g, '').split(',').map(Number);
    // These are unassigned game-editor slots that point to a red checker DDS.
    if (!Number.isInteger(index) || !texture || alias === 'no') continue;
    layers.set(index, { url: assetUrl(texture), scaleX: scale[0] || 8, scaleZ: scale[2] || 8 });
  }
  return layers;
}

function loadLayerTexture(layer: Layer, tileX: number, tileZ: number): Promise<THREE.CompressedTexture> {
  let source = textureCache.get(layer.url);
  if (!source) {
    source = fetchBytes(layer.url).then((bytes) => {
      if (bytes.byteLength < 4 || new DataView(bytes).getUint32(0, true) !== 0x20534444) throw new Error(`DDS 贴图无效：${layer.url}`);
      return loader.loadAsync(layer.url);
    });
    textureCache.set(layer.url, source);
  }
  const key = `${layer.url}|${layer.scaleX}|${layer.scaleZ}|${tileX}|${tileZ}`;
  let promise = placedTextureCache.get(key);
  if (!promise) {
    promise = source.then((original) => {
      const texture = original.clone();
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      // Layer.Scale is the world-space size of one texture repeat, not the
      // number of repeats across an entire 256-unit tile.
      texture.repeat.set(256 / layer.scaleX, 256 / layer.scaleZ);
      texture.offset.set((tileX * 256 / layer.scaleX) % 1, (tileZ * 256 / layer.scaleZ) % 1);
      texture.anisotropy = 8;
      texture.userData.groundPlacementKey = key;
      texture.needsUpdate = true;
      return texture;
    });
    placedTextureCache.set(key, promise);
  }
  return promise;
}

function makeAlphaMap(source: Uint8Array): THREE.DataTexture {
  const rgba = new Uint8Array(256 * 256 * 4);
  for (let z = 0; z < 256; z++) for (let x = 0; x < 256; x++) {
    const alpha = source[x * 256 + z];
    const offset = (z * 256 + x) * 4;
    rgba[offset] = rgba[offset + 1] = rgba[offset + 2] = alpha;
    rgba[offset + 3] = 255;
  }
  const texture = new THREE.DataTexture(rgba, 256, 256, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export async function loadTileGround(x: number, z: number, layers: Map<number, Layer>, name = 'fb_xiaosangcun'): Promise<GroundPass[]> {
  const base = layers.get(0);
  if (!base) throw new Error('地表缺少基础纹理层');
  const bytes = await fetchBytes(`${sceneRoot(name)}/(${x},${z})/bits_alpha.byte`);
  const view = new DataView(bytes);
  const mask = view.getUint32(0, true);
  const ids = Array.from({ length: 32 }, (_, id) => id).filter((id) => mask & (1 << id));
  if (bytes.byteLength !== 4 + ids.length * 256 * 256) throw new Error('地表 alpha 层长度异常');
  const overlays = ids.flatMap((id, index) => {
    const layer = layers.get(id);
    if (id === 0 || !layer) return [];
    const alpha = new Uint8Array(bytes, 4 + index * 256 * 256, 256 * 256);
    return alpha.some((value) => value !== 0) ? [{ id, layer, alpha }] : [];
  });
  const baseMap = await loadLayerTexture(base, x, z);
  const maps = await Promise.allSettled(overlays.map(({ layer }) => loadLayerTexture(layer, x, z)));
  return [{ id: 0, map: baseMap, alphaMap: null }, ...overlays.flatMap(({ id, alpha }, index) =>
    maps[index].status === 'fulfilled' ? [{ id, map: maps[index].value, alphaMap: makeAlphaMap(alpha) }] : [])];
}

/** Drop the per-tile clones after a detailed tile returns to its preblended map. */
export function releaseTileGround(passes: GroundPass[]): void {
  const maps = new Set<THREE.CompressedTexture>();
  for (const pass of passes) {
    pass.alphaMap?.dispose();
    maps.add(pass.map);
  }
  for (const map of maps) {
    const key = map.userData.groundPlacementKey as string | undefined;
    if (key && placedTextureCache.has(key)) placedTextureCache.delete(key);
    map.dispose();
  }
}
