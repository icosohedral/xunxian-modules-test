import * as THREE from 'three';
import { DDSLoader } from 'three/addons/loaders/DDSLoader.js';
import { loadGroundLayers, loadTileGround, releaseTileGround } from './scene-ground';
import type { GroundPass } from './scene-ground';
import { parsePmf } from './parsers';

const tileSize = 256;
const renderSegments = 128;
const heightScale = 50;
const sceneRoot = (name: string) => `/model-assets/scn/${name}`;

type Tile = { x: number; z: number };
export type TerrainHeightSampler = (x: number, z: number) => number | undefined;
export type SceneSpawn = { position: THREE.Vector3; tile: Tile; source: 'mark' | 'center' };
type Valley = { height: number; color: THREE.Color; material: string };
type WaterLayer = {
  frames: THREE.CompressedTexture[];
  frameLengths: number[];
  fps: number;
  color: THREE.Color;
  materials: THREE.MeshPhongMaterial[];
  currentFrame: number;
};

function assetUrl(reference: string): string {
  return `/model-assets/${reference.replaceAll('\\', '/').replace(/^\$\(res\)\//i, '').replace(/\/+/g, '/').toLowerCase()}`;
}

async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok || response.headers.get('Content-Type')?.includes('text/html')) throw new Error(`场景资源读取失败：${url} (${response.status})`);
  return response.arrayBuffer();
}

async function fetchTiles(name: string): Promise<Tile[]> {
  const xml = await fetchXml(`${sceneRoot(name)}/unitlist.xml`);
  if (xml.querySelector('parsererror')) throw new Error('场景 unitlist.xml 无法解析');
  return [...xml.querySelectorAll('Unit')].map((unit) => ({
    x: Number(unit.querySelector('XIndex')?.textContent),
    z: Number(unit.querySelector('ZIndex')?.textContent),
  })).filter((tile) => Number.isInteger(tile.x) && Number.isInteger(tile.z));
}

async function fetchXml(url: string): Promise<Document> {
  const bytes = await fetchBytes(url);
  const utf16 = bytes.byteLength >= 2 && new DataView(bytes).getUint16(0, true) === 0xfeff;
  const xml = new DOMParser().parseFromString(new TextDecoder(utf16 ? 'utf-16le' : 'utf-8').decode(bytes), 'application/xml');
  if (xml.querySelector('parsererror')) throw new Error(`XML 无法解析：${url}`);
  return xml;
}

export async function loadSceneSpawn(name: string, tiles: Tile[], centerX: number, centerZ: number, heightAt: TerrainHeightSampler): Promise<SceneSpawn> {
  const markers = await fetchXml(`${sceneRoot(name)}/mark.xml`).then((xml) => [...xml.querySelectorAll('Mark > Nodes > value')])
    .catch(() => [] as Element[]);
  for (const marker of markers) {
    if (childText(marker, 'Alias').toLowerCase() !== 'playerbegin') continue;
    const position = childText(marker, 'Pos').replace(/[{}]/g, '').split(',').map(Number);
    if (position.length !== 3 || !position.every(Number.isFinite)) continue;
    const x = position[0] - centerX;
    const z = position[2] - centerZ;
    if (heightAt(x, z) === undefined) continue;
    return { position: new THREE.Vector3(-x, 0, z), tile: { x: Math.floor(position[0] / tileSize), z: Math.floor(position[2] / tileSize) }, source: 'mark' };
  }
  const candidates = tiles.map((tile) => ({ tile, x: (tile.x + 0.5) * tileSize - centerX, z: (tile.z + 0.5) * tileSize - centerZ }))
    .sort((a, b) => a.x * a.x + a.z * a.z - b.x * b.x - b.z * b.z);
  const chosen = candidates.find(({ x, z }) => heightAt(x, z) !== undefined);
  if (!chosen) throw new Error(`场景 ${name} 没有可站立的地块`);
  return { position: new THREE.Vector3(-chosen.x, 0, chosen.z), tile: chosen.tile, source: 'center' };
}

function childText(element: Element, name: string): string {
  return element.querySelector(`:scope > ${name}`)?.textContent?.trim() ?? '';
}

function sceneColor(value: string, fallback: THREE.Color): THREE.Color {
  const rgb = value.replace(/[{}]/g, '').split(',').slice(0, 3).map(Number);
  return rgb.length === 3 && rgb.every(Number.isFinite)
    ? new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace)
    : fallback.clone();
}

export async function loadSceneAtmosphere(name = 'fb_xiaosangcun'): Promise<{ sky: THREE.Mesh; ambient: THREE.Color; diffuse: THREE.Color; sun: THREE.Vector3 }> {
  const xml = await fetchXml(`${sceneRoot(name)}/sky.xml`);
  const midday = xml.querySelector('Time_0');
  if (!midday) throw new Error('天空配置缺少 Time_0');
  const color = (tag: string, fallback: number) => sceneColor(childText(midday, tag), new THREE.Color(fallback));
  const horizon = color('SkyColor_4', 0xd8eef6);
  const mid = color('SkyColor_5', 0x78bded);
  const zenith = color('SkyColor_7', 0x3269bf);
  const geometry = new THREE.SphereGeometry(4000, 40, 24);
  const positions = geometry.getAttribute('position');
  const colors = new Float32Array(positions.count * 3);
  for (let i = 0; i < positions.count; i++) {
    const y = positions.getY(i) / 4000;
    const shade = horizon.clone().lerp(mid, THREE.MathUtils.smoothstep(y, -0.6, 0.45))
      .lerp(zenith, THREE.MathUtils.smoothstep(y, 0.4, 1));
    colors.set(shade.toArray(), i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  let sky: THREE.Mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthWrite: false, fog: false }));
  sky.name = `${name} sky`;
  sky.renderOrder = -100;
  try {
    const skyboxReference = childText(midday, 'SkyBox');
    if (skyboxReference) {
      const cct = await fetchXml(assetUrl(skyboxReference));
      const skybox = cct.querySelector('SkyBox');
      const meshReference = skybox ? childText(skybox, 'MeshFile') : '';
      const textureReference = skybox ? childText(skybox, 'TextureFile') : '';
      if (!meshReference || !textureReference) throw new Error(`天空盒 CCT 缺少网格或贴图：${skyboxReference}`);
      const meshUrl = assetUrl(meshReference);
      const textureUrl = assetUrl(textureReference);
      const [meshBytes, texture] = await Promise.all([
        fetchBytes(meshUrl), new DDSLoader().loadAsync(textureUrl),
      ]);
      texture.colorSpace = THREE.SRGBColorSpace;
      const skyboxMesh = new THREE.Mesh(parsePmf(meshBytes), new THREE.MeshBasicMaterial({
        map: texture, side: THREE.DoubleSide, depthWrite: false, fog: false,
      }));
      skyboxMesh.name = `${name} skybox`;
      skyboxMesh.renderOrder = -100;
      skyboxMesh.scale.setScalar(Number(cct.querySelector('Scaling')?.textContent) || 1);
      skyboxMesh.rotation.y = THREE.MathUtils.degToRad(Number(childText(midday, 'SkyBoxRotY')) || 0);
      skyboxMesh.userData.followCamera = true;
      skyboxMesh.userData.biasY = Number(childText(midday, 'SkyBoxBiasY')) || 0;
      sky.geometry.dispose();
      (sky.material as THREE.Material).dispose();
      sky = skyboxMesh;
    }
  } catch (error) {
    console.warn(`场景 ${name} 天空盒加载失败，使用天空渐变回退`, error);
  }
  const pitch = Number(childText(midday, 'DiffusePitch')) || Math.PI / 3;
  const yaw = Number(childText(midday, 'DiffuseYaw')) || Math.PI / 3;
  const sun = new THREE.Vector3(Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw)).multiplyScalar(500);
  return { sky, ambient: color('AmbientColor', 0xe5edf1), diffuse: color('DiffuseColor', 0xfff9e9), sun };
}

function terrainHeight(heights: DataView, x: number, z: number): number {
  return heights.getInt16((Math.min(255, Math.max(0, x)) * tileSize + Math.min(255, Math.max(0, z))) * 2, true) / heightScale;
}

function waterCellIndex(mask: Uint8Array, heights: DataView, valleys: Map<number, Valley>): (x: number, z: number) => number {
  const score = (transposed: boolean): number => {
    let plausible = 0;
    for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
      const valley = valleys.get(mask[transposed ? z * 16 + x : x * 16 + z]);
      if (valley && terrainHeight(heights, x * 16 + 8, z * 16 + 8) <= valley.height + 2) plausible++;
    }
    return plausible;
  };
  const transposed = score(true) > score(false);
  return (x, z) => mask[transposed ? z * 16 + x : x * 16 + z];
}

function pair(text: string, fallback: [number, number]): [number, number] {
  const values = text.split(',').map(Number);
  return values.length === 2 && values.every(Number.isFinite) ? [values[0], values[1]] : fallback;
}

async function loadWaterMaterialLayers(reference: string): Promise<WaterLayer[]> {
  if (!reference) return [];
  const xml = await fetchXml(assetUrl(reference));
  const frameLists = new Map<string, Promise<{ url: string; length: number }[]>>();
  const sourceTextures = new Map<string, Promise<THREE.CompressedTexture>>();
  const loader = new DDSLoader();
  return Promise.all([...xml.querySelectorAll('WaterMaterial > Layer')].map(async (element) => {
    const listUrl = assetUrl(childText(element, 'TextureName'));
    let frameList = frameLists.get(listUrl);
    if (!frameList) {
      frameList = fetchXml(listUrl).then((list) => [...list.querySelectorAll('KeyFrame')].map((frame) => ({
        url: assetUrl(childText(frame, 'TextureName')),
        length: Math.max(1, Number(frame.getAttribute('FrameLength')) || 1),
      })).filter((frame) => frame.url !== '/model-assets/'));
      frameLists.set(listUrl, frameList);
    }
    const definitions = await frameList;
    if (!definitions.length) throw new Error(`水纹帧表为空：${listUrl}`);
    const [scaleX, scaleZ] = pair(childText(element, 'Scale'), [4, 4]);
    const [offsetX, offsetZ] = pair(childText(element, 'Offset'), [0, 0]);
    const frames = await Promise.all(definitions.map(async ({ url }) => {
      let source = sourceTextures.get(url);
      if (!source) {
        source = loader.loadAsync(url);
        sourceTextures.set(url, source);
      }
      const texture = (await source).clone();
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.repeat.set(tileSize / scaleX, tileSize / scaleZ);
      texture.offset.set(offsetX, offsetZ);
      texture.anisotropy = 8;
      texture.needsUpdate = true;
      return texture;
    }));
    return {
      frames,
      frameLengths: definitions.map((frame) => frame.length),
      fps: Number(childText(element, 'PlayRate')) || 30,
      color: sceneColor(childText(element, 'Color'), new THREE.Color(0xffffff)),
      materials: [],
      currentFrame: 0,
    };
  }));
}

export async function loadSceneWater(name: string, tiles: Tile[], centerX: number, centerZ: number): Promise<{ group: THREE.Group; tileCount: number; update: (time: number) => void }> {
  const valleyXml = await fetchXml(`${sceneRoot(name)}/valley.xml`);
  const valleys = new Map<number, Valley>();
  for (const element of valleyXml.querySelectorAll('Valley')) {
    const id = Number(childText(element, 'Index'));
    const height = Number(childText(element, 'LevelHeight'));
    const argb = Number(childText(element, 'LevelColor'));
    if (!Number.isInteger(id) || !Number.isFinite(height) || !argb) continue;
    valleys.set(id, {
      height,
      color: new THREE.Color().setRGB(((argb >>> 16) & 255) / 255, ((argb >>> 8) & 255) / 255, (argb & 255) / 255, THREE.SRGBColorSpace),
      material: childText(element, 'LevelMaterial'),
    });
  }
  const materialRef = [...valleys.values()].find((valley) => valley.material)?.material;
  const waterLayers = await loadWaterMaterialLayers(materialRef ?? '').catch((error) => {
    console.warn('场景水纹贴图读取失败，使用水域颜色', error);
    return [] as WaterLayer[];
  });
  const group = new THREE.Group();
  group.name = `${name} water`;
  let tileCount = 0;
  for (const { x, z } of tiles) {
    const key = `(${x},${z})`;
    let mask: Uint8Array;
    let heights: DataView;
    try {
      const [maskBytes, heightBytes] = await Promise.all([
        fetchBytes(`${sceneRoot(name)}/${key}/water.byte`),
        fetchBytes(`${sceneRoot(name)}/${key}/height.short`),
      ]);
      if (maskBytes.byteLength !== 256 || heightBytes.byteLength !== tileSize * tileSize * 2) continue;
      mask = new Uint8Array(maskBytes);
      heights = new DataView(heightBytes);
    } catch { continue; }
    const indexAt = waterCellIndex(mask, heights, valleys);
    const surfaces = new Map<number, { positions: number[]; uvs: number[] }>();
    for (let cellX = 0; cellX < 16; cellX++) for (let cellZ = 0; cellZ < 16; cellZ++) {
      const id = indexAt(cellX, cellZ);
      const valley = valleys.get(id);
      if (!valley) continue;
      const surface = surfaces.get(id) ?? { positions: [], uvs: [] };
      surfaces.set(id, surface);
      for (let dz = 0; dz < 8; dz++) for (let dx = 0; dx < 8; dx++) {
        const localX = cellX * 16 + dx * 2;
        const localZ = cellZ * 16 + dz * 2;
        if (terrainHeight(heights, localX + 1, localZ + 1) > valley.height + 0.25) continue;
        const x0 = x * tileSize - centerX + localX;
        const z0 = z * tileSize - centerZ + localZ;
        const y = valley.height + 0.12;
        surface.positions.push(x0, y, z0, x0 + 2, y, z0, x0, y, z0 + 2, x0 + 2, y, z0, x0 + 2, y, z0 + 2, x0, y, z0 + 2);
        const u = x + localX / tileSize;
        const v = z + localZ / tileSize;
        const du = 2 / tileSize;
        surface.uvs.push(u, v, u + du, v, u, v + du, u + du, v, u + du, v + du, u, v + du);
      }
    }
    for (const [id, surface] of surfaces) {
      if (!surface.positions.length) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(surface.positions, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(surface.uvs, 2));
      geometry.computeVertexNormals();
      const layers = waterLayers.length ? waterLayers : [null];
      layers.forEach((layer, index) => {
        const waterColor = valleys.get(id)!.color.clone().lerp(new THREE.Color(0x398fb9), 0.78);
        const base = index === 0;
        const material = new THREE.MeshPhongMaterial({
          map: layer?.frames[0] ?? null,
          color: base ? waterColor : layer?.color ?? new THREE.Color(0xffffff),
          emissive: base ? 0x123d55 : 0x000000,
          emissiveIntensity: base ? 0.22 : 0,
          transparent: !base,
          opacity: base ? 1 : 0.5,
          blending: base ? THREE.NormalBlending : THREE.AdditiveBlending,
          depthWrite: base,
          side: THREE.DoubleSide,
          shininess: base ? 60 : 10,
          specular: base ? 0x8bc6d8 : 0x000000,
          polygonOffset: !base,
          polygonOffsetFactor: -index,
          polygonOffsetUnits: -index,
          fog: false,
        });
        if (base && layer) {
          // The DDS RGB encodes moving ripples, while its sparse alpha is not
          // suitable for the water body's coverage. Remap the grey RGB into
          // blue brightness variation and keep the base fully opaque.
          material.onBeforeCompile = (shader) => {
            shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
              #ifdef USE_MAP
                vec4 sampledDiffuseColor = texture2D(map, vMapUv);
                float ripple = dot(sampledDiffuseColor.rgb, vec3(0.299, 0.587, 0.114));
                diffuseColor.rgb *= mix(0.78, 1.28, smoothstep(0.12, 0.72, ripple));
              #endif
            `);
          };
        }
        layer?.materials.push(material);
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = `${key} water ${id} layer ${index}`;
        mesh.renderOrder = 2 + index;
        group.add(mesh);
      });
    }
    if (surfaces.size) tileCount++;
  }
  const update = (time: number): void => {
    for (const layer of waterLayers) {
      const cycle = layer.frameLengths.reduce((sum, length) => sum + length, 0);
      let frameTime = (time * layer.fps) % cycle;
      let frame = 0;
      while (frame < layer.frameLengths.length - 1 && frameTime >= layer.frameLengths[frame]) {
        frameTime -= layer.frameLengths[frame];
        frame++;
      }
      if (frame === layer.currentFrame) continue;
      layer.currentFrame = frame;
      for (const material of layer.materials) {
        material.map = layer.frames[frame];
      }
    }
  };
  return { group, tileCount, update };
}

function makeTerrainGeometry(bytes: ArrayBufferLike, flipTextureX: boolean, segments = renderSegments, sampleScale = heightScale, sampleOffset = 0): THREE.BufferGeometry {
  if (bytes.byteLength !== tileSize * tileSize * 2) {
    throw new Error(`height.short 长度异常：${bytes.byteLength} 字节`);
  }
  const heights = new DataView(bytes);
  const vertexWidth = segments + 1;
  const positions = new Float32Array(vertexWidth * vertexWidth * 3);
  const uvs = new Float32Array(vertexWidth * vertexWidth * 2);
  const indices = new Uint16Array(segments * segments * 6);

  for (let z = 0; z <= segments; z++) {
    for (let x = 0; x <= segments; x++) {
      const localX = Math.min(x * tileSize / segments, tileSize - 1);
      const localZ = Math.min(z * tileSize / segments, tileSize - 1);
      // Scene height arrays are X-major signed shorts, stored at 50 units per metre.
      const height = heights.getInt16((Math.floor(localX) * tileSize + Math.floor(localZ)) * 2, true) / sampleScale + sampleOffset;
      const vertex = z * vertexWidth + x;
      positions.set([x * tileSize / segments, height, z * tileSize / segments], vertex * 3);
      uvs.set([flipTextureX ? 1 - x / segments : x / segments, z / segments], vertex * 2);
    }
  }
  let offset = 0;
  for (let z = 0; z < segments; z++) {
    for (let x = 0; x < segments; x++) {
      const a = z * vertexWidth + x;
      const b = a + 1;
      const c = a + vertexWidth;
      const d = c + 1;
      indices.set([a, c, b, b, c, d], offset);
      offset += 6;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  return geometry;
}

function stitchTerrainEdges(meshes: THREE.Mesh[], segments = renderSegments): void {
  const width = segments + 1;
  const shared = new Map<string, { geometry: THREE.BufferGeometry; index: number }[]>();
  for (const mesh of meshes) {
    const tile = mesh.name.match(/^\((\d+),(\d+)\)$/);
    if (!tile) continue;
    const tileX = Number(tile[1]);
    const tileZ = Number(tile[2]);
    const geometry = mesh.geometry as THREE.BufferGeometry;
    for (let z = 0; z <= segments; z++) for (let x = 0; x <= segments; x++) {
      if (x !== 0 && x !== segments && z !== 0 && z !== segments) continue;
      const key = `${tileX * tileSize + x * tileSize / segments},${tileZ * tileSize + z * tileSize / segments}`;
      const entries = shared.get(key) ?? [];
      entries.push({ geometry, index: z * width + x });
      shared.set(key, entries);
    }
  }
  // Each tile stores only samples 0..255 but its mesh extends to 256. At a
  // shared coordinate the two edge heights can therefore differ by metres.
  for (const entries of shared.values()) {
    if (entries.length < 2) continue;
    const height = entries.reduce((sum, entry) => sum + (entry.geometry.getAttribute('position') as THREE.BufferAttribute).getY(entry.index), 0) / entries.length;
    for (const entry of entries) (entry.geometry.getAttribute('position') as THREE.BufferAttribute).setY(entry.index, height);
  }
  for (const mesh of meshes) {
    const geometry = mesh.geometry as THREE.BufferGeometry;
    (geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    geometry.computeVertexNormals();
  }
  // Match edge normals as well, so the repaired seam does not remain visible
  // as a thin lighting line.
  for (const entries of shared.values()) {
    if (entries.length < 2) continue;
    const normal = new THREE.Vector3();
    for (const entry of entries) {
      const attribute = entry.geometry.getAttribute('normal') as THREE.BufferAttribute;
      normal.add(new THREE.Vector3(attribute.getX(entry.index), attribute.getY(entry.index), attribute.getZ(entry.index)));
    }
    normal.normalize();
    for (const entry of entries) {
      (entry.geometry.getAttribute('normal') as THREE.BufferAttribute).setXYZ(entry.index, normal.x, normal.y, normal.z);
    }
  }
  for (const mesh of meshes) ((mesh.geometry as THREE.BufferGeometry).getAttribute('normal') as THREE.BufferAttribute).needsUpdate = true;
}

export async function loadSceneTerrain(name = 'fb_xiaosangcun', options: {
  groundOnly?: boolean;
  distanceLod?: boolean;
  tile?: [number, number];
  tiles?: [number, number][];
  heightScale?: number;
  heightOffset?: number;
  onProgress?: (done: number, total: number) => void;
} = {}): Promise<{ group: THREE.Group; tiles: Tile[]; tileCount: number; missingTiles: string[]; centerX: number; centerZ: number; center: THREE.Vector3; heightAt: TerrainHeightSampler; updateLod: (viewerX: number, viewerZ: number) => void; updateTextureDetail: (viewerX: number, viewerZ: number, enabled: boolean) => void }> {
  const allTiles = await fetchTiles(name);
  if (!allTiles.length) throw new Error('场景 unitlist.xml 中没有地块');
  const requestedTiles = options.tiles ?? (options.tile ? [options.tile] : undefined);
  const tiles = requestedTiles
    ? allTiles.filter((tile) => requestedTiles.some(([x, z]) => tile.x === x && tile.z === z))
    : allTiles;
  if (!tiles.length) throw new Error(`场景 ${name} 中不存在请求的地块 (${requestedTiles?.map((tile) => tile.join(',')).join(';')})`);
  // fb_menpai stores absolute elevations around 250 in height.short, while its
  // scene markers and placed objects use a local datum around Y=229. Align the
  // terrain to those scene records and retain its full vertical variation.
  const terrainHeightScale = options.heightScale ?? (name === 'fb_menpai' ? 1 : heightScale);
  const terrainHeightOffset = options.heightOffset ?? (name === 'fb_menpai' ? -21 : 0);
  const loader = new DDSLoader();
  const layers = await loadGroundLayers(name).catch(() => new Map());
  const group = new THREE.Group();
  group.name = `${name} terrain`;
  const xIndices = allTiles.map((tile) => tile.x);
  const zIndices = allTiles.map((tile) => tile.z);
  const centerX = (Math.min(...xIndices) + Math.max(...xIndices) + 1) * tileSize / 2;
  const centerZ = (Math.min(...zIndices) + Math.max(...zIndices) + 1) * tileSize / 2;
  const heightData = new Map<string, DataView>();
  const lodSegments = options.groundOnly && tiles.length > 40 ? [64, 32, 16] : [renderSegments, 64, 32];
  const segments = options.distanceLod ? lodSegments[0] : options.groundOnly && tiles.length > 40 ? 32 : renderSegments;
  const loadTile = async ({ x, z }: Tile) => {
    const key = `(${x},${z})`;
    const tileLayers = async () => {
      try {
        return await loadTileGround(x, z, layers, name);
      } catch (error) {
        if (!options.groundOnly) console.warn(`地表 ${key} 分层贴图失败，回退到预混合 DDS`, error);
        return null;
      }
    };
    const heightBytes = await fetchBytes(`${sceneRoot(name)}/${key}/height.short`).catch(() => null);
    if (heightBytes) heightData.set(key, new DataView(heightBytes));
    let passes = !options.groundOnly || tiles.length <= 40 ? await tileLayers() : null;
    let fallback: THREE.CompressedTexture | null = null;
    if (!passes) {
      const url = `${sceneRoot(name)}/preblend/${key}.dds`;
      const bytes = await fetchBytes(url).catch(() => null);
      if (bytes && bytes.byteLength >= 4 && new DataView(bytes).getUint32(0, true) === 0x20534444) {
        fallback = await loader.loadAsync(url).catch(() => null);
      }
    }
    if (!passes && !fallback) passes = await tileLayers();
    if (!passes && !fallback) throw new Error(`地块 ${key} 缺少可用地面贴图`);
    if (fallback) {
      fallback.colorSpace = THREE.SRGBColorSpace;
      fallback.anisotropy = 8;
    }
    if (!heightBytes && !options.groundOnly) throw new Error(`地块 ${key} 缺少高度数据`);
    const geometry = heightBytes ? makeTerrainGeometry(heightBytes, !passes, segments, terrainHeightScale, terrainHeightOffset)
      : new THREE.PlaneGeometry(tileSize, tileSize, 1, 1).rotateX(-Math.PI / 2).translate(tileSize / 2, 0, tileSize / 2);
    if (!heightBytes) {
      const uv = geometry.getAttribute('uv');
      if (passes) for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
      else for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
    }
    const material = new THREE.MeshLambertMaterial({ map: passes?.[0].map ?? fallback, side: THREE.DoubleSide, fog: false });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    mesh.userData.flipTextureX = !passes;
    mesh.userData.preblendMap = fallback;
    if (passes) for (let i = 1; i < passes.length; i++) {
      const pass = passes[i];
      const overlay = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({
        map: pass.map,
        alphaMap: pass.alphaMap,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
        side: THREE.DoubleSide,
        fog: false,
      }));
      overlay.name = `${key} layer ${pass.id}`;
      overlay.renderOrder = i;
      overlay.receiveShadow = true;
      mesh.add(overlay);
    }
    mesh.name = key;
    mesh.position.set(x * tileSize - centerX, 0, z * tileSize - centerZ);
    return mesh;
  };
  const results: PromiseSettledResult<THREE.Mesh>[] = [];
  for (let start = 0; start < tiles.length; start += 8) {
    results.push(...await Promise.allSettled(tiles.slice(start, start + 8).map(loadTile)));
    options.onProgress?.(results.length, tiles.length);
  }
  const meshes = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
  const missingTiles = results.flatMap((result, index) => result.status === 'rejected' ? [`(${tiles[index].x},${tiles[index].z})`] : []);
  if (!meshes.length) {
    const firstError = results.find((result): result is PromiseRejectedResult => result.status === 'rejected')?.reason;
    throw new Error(`场景地形全部读取失败：${firstError instanceof Error ? firstError.message : String(firstError)}`);
  }
  if (heightData.size === meshes.length) stitchTerrainEdges(meshes, segments);
  const lodMeshes = new Map<string, THREE.Mesh>();
  if (options.distanceLod && heightData.size === meshes.length) {
    const mediumMeshes: THREE.Mesh[] = [];
    const lowMeshes: THREE.Mesh[] = [];
    for (const mesh of meshes) {
      const bytes = heightData.get(mesh.name);
      if (!bytes) continue;
      const flipTextureX = Boolean(mesh.userData.flipTextureX);
      const variants = lodSegments.slice(1).map((lodSegmentsValue) => {
        const geometry = makeTerrainGeometry(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
          flipTextureX, lodSegmentsValue, terrainHeightScale, terrainHeightOffset);
        const variant = new THREE.Mesh(geometry, mesh.material);
        variant.name = mesh.name;
        variant.position.copy(mesh.position);
        return variant;
      });
      mediumMeshes.push(variants[0]);
      lowMeshes.push(variants[1]);
      lodMeshes.set(mesh.name, mesh);
      mesh.userData.distanceLod = { high: mesh.geometry, medium: variants[0].geometry, low: variants[1].geometry,
        overlays: mesh.children.map((child) => child as THREE.Mesh) };
    }
    stitchTerrainEdges(mediumMeshes, lodSegments[1]);
    stitchTerrainEdges(lowMeshes, lodSegments[2]);
  }
  group.add(...meshes);
  const heightAt: TerrainHeightSampler = (worldX, worldZ) => {
    const absoluteX = worldX + centerX;
    const absoluteZ = worldZ + centerZ;
    const tileX = Math.floor(absoluteX / tileSize);
    const tileZ = Math.floor(absoluteZ / tileSize);
    const view = heightData.get(`(${tileX},${tileZ})`);
    if (!view) return meshes.some((mesh) => mesh.name === `(${tileX},${tileZ})`) ? 0 : undefined;
    const localX = THREE.MathUtils.clamp(absoluteX - tileX * tileSize, 0, tileSize - 1);
    const localZ = THREE.MathUtils.clamp(absoluteZ - tileZ * tileSize, 0, tileSize - 1);
    const x0 = Math.floor(localX);
    const z0 = Math.floor(localZ);
    const x1 = Math.min(tileSize - 1, x0 + 1);
    const z1 = Math.min(tileSize - 1, z0 + 1);
    const tx = localX - x0;
    const tz = localZ - z0;
    const sample = (x: number, z: number) => view.getInt16((x * tileSize + z) * 2, true) / terrainHeightScale + terrainHeightOffset;
    const top = THREE.MathUtils.lerp(sample(x0, z0), sample(x1, z0), tx);
    const bottom = THREE.MathUtils.lerp(sample(x0, z1), sample(x1, z1), tx);
    return THREE.MathUtils.lerp(top, bottom, tz);
  };
  let currentLod = new Map<string, 'high' | 'medium' | 'low'>();
  const updateLod = (viewerX: number, viewerZ: number) => {
    if (!lodMeshes.size) return;
    for (const [key, mesh] of lodMeshes) {
      const dx = -mesh.position.x - viewerX;
      const dz = mesh.position.z - viewerZ;
      const distance = Math.hypot(dx, dz);
      const level = distance < 320 ? 'high' : distance < 800 ? 'medium' : 'low';
      if (currentLod.get(key) === level) continue;
      const lod = mesh.userData.distanceLod as { high: THREE.BufferGeometry; medium: THREE.BufferGeometry; low: THREE.BufferGeometry; overlays: THREE.Mesh[] };
      mesh.geometry = lod[level];
      for (const overlay of lod.overlays) overlay.geometry = lod[level];
      currentLod.set(key, level);
    }
  };
  const detailedMeshes = new Map(meshes.filter((mesh) => mesh.userData.preblendMap)
    .map((mesh) => [mesh.name, mesh] as const));
  const activeDetails = new Map<string, GroundPass[]>();
  const desiredDetails = new Set<string>();
  const queuedDetails: Tile[] = [];
  const queuedKeys = new Set<string>();
  const loadingKeys = new Set<string>();
  const failedDetails = new Set<string>();
  let activeLoads = 0;
  let detailCenter = '';

  const flipTerrainUvs = (mesh: THREE.Mesh) => {
    const lod = mesh.userData.distanceLod as { high: THREE.BufferGeometry; medium: THREE.BufferGeometry; low: THREE.BufferGeometry } | undefined;
    for (const geometry of new Set([mesh.geometry as THREE.BufferGeometry, lod?.high, lod?.medium, lod?.low])) {
      if (!geometry) continue;
      const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
      for (let index = 0; index < uv.count; index++) uv.setX(index, 1 - uv.getX(index));
      uv.needsUpdate = true;
    }
  };
  const removeDetail = (key: string) => {
    const passes = activeDetails.get(key);
    const mesh = detailedMeshes.get(key);
    if (!passes || !mesh) return;
    activeDetails.delete(key);
    const material = mesh.material as THREE.MeshLambertMaterial;
    material.map = mesh.userData.preblendMap as THREE.CompressedTexture;
    material.needsUpdate = true;
    for (const overlay of [...mesh.children] as THREE.Mesh[]) {
      mesh.remove(overlay);
      (overlay.material as THREE.Material).dispose();
    }
    const lod = mesh.userData.distanceLod as { overlays: THREE.Mesh[] } | undefined;
    if (lod) lod.overlays = [];
    flipTerrainUvs(mesh);
    releaseTileGround(passes);
  };
  const applyDetail = (key: string, passes: GroundPass[]) => {
    const mesh = detailedMeshes.get(key);
    if (!mesh || !desiredDetails.has(key)) { releaseTileGround(passes); return; }
    flipTerrainUvs(mesh);
    const material = mesh.material as THREE.MeshLambertMaterial;
    material.map = passes[0].map;
    material.needsUpdate = true;
    const overlays: THREE.Mesh[] = [];
    for (let index = 1; index < passes.length; index++) {
      const pass = passes[index];
      const overlay = new THREE.Mesh(mesh.geometry, new THREE.MeshLambertMaterial({
        map: pass.map, alphaMap: pass.alphaMap, transparent: true, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
        side: THREE.DoubleSide, fog: false,
      }));
      overlay.name = `${key} layer ${pass.id}`;
      overlay.renderOrder = index;
      overlay.receiveShadow = true;
      mesh.add(overlay);
      overlays.push(overlay);
    }
    const lod = mesh.userData.distanceLod as { overlays: THREE.Mesh[] } | undefined;
    if (lod) lod.overlays = overlays;
    activeDetails.set(key, passes);
  };
  const pumpDetailQueue = () => {
    while (activeLoads < 2 && queuedDetails.length) {
      const tile = queuedDetails.shift()!;
      const key = `(${tile.x},${tile.z})`;
      queuedKeys.delete(key);
      if (!desiredDetails.has(key) || activeDetails.has(key) || loadingKeys.has(key)) continue;
      activeLoads++;
      loadingKeys.add(key);
      void loadTileGround(tile.x, tile.z, layers, name).then((passes) => applyDetail(key, passes))
        .catch((error) => { failedDetails.add(key); console.warn(`地块 ${key} 高清贴图读取失败，继续使用预混合贴图`, error); })
        .finally(() => { loadingKeys.delete(key); activeLoads--; pumpDetailQueue(); });
    }
  };
  const updateTextureDetail = (viewerX: number, viewerZ: number, enabled: boolean) => {
    if (!options.groundOnly || tiles.length <= 40 || !layers.has(0)) return;
    const tileX = Math.floor((centerX - viewerX) / tileSize);
    const tileZ = Math.floor((centerZ + viewerZ) / tileSize);
    const center = enabled ? `${tileX},${tileZ}` : '';
    if (center === detailCenter) return;
    detailCenter = center;
    desiredDetails.clear();
    if (enabled) for (let radius = 0; radius <= 1; radius++) {
      for (let dz = -radius; dz <= radius; dz++) for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== radius) continue;
        const tile = { x: tileX + dx, z: tileZ + dz };
        const key = `(${tile.x},${tile.z})`;
        if (!detailedMeshes.has(key)) continue;
        desiredDetails.add(key);
        if (!activeDetails.has(key) && !queuedKeys.has(key) && !loadingKeys.has(key) && !failedDetails.has(key)) {
          queuedDetails.push(tile);
          queuedKeys.add(key);
        }
      }
    }
    for (const key of activeDetails.keys()) if (!desiredDetails.has(key)) removeDetail(key);
    if (!enabled) failedDetails.clear();
    pumpDetailQueue();
  };
  return { group, tiles, tileCount: meshes.length, missingTiles, centerX, centerZ, center: new THREE.Vector3(0, 25, 0), heightAt, updateLod, updateTextureDetail };
}
