import * as THREE from 'three';
import { DDSLoader } from 'three/addons/loaders/DDSLoader.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { parseCharacter, parseMaterials, parsePaf, parsePmf, parsePsf } from './parsers';
import type { MaterialEntry, SkeletonData } from './types';

type NpcEntry = {
  alias: string; characterId: string; name: string; appearanceId: string;
  cct: string; parts: string[]; scale: number;
};
type Marker = { alias: string; position: [number, number, number]; yaw: number; tileX: number; tileZ: number };
type SceneNpcData = { byAlias: Map<string, NpcEntry>; markers: Marker[] };
type NpcTemplate = { group: THREE.Group; idleClip?: THREE.AnimationClip };
const templates = new Map<string, Promise<NpcTemplate>>();
const geometries = new Map<string, Promise<THREE.BufferGeometry>>();
const textures = new Map<string, Promise<THREE.CompressedTexture>>();
const sceneData = new Map<string, Promise<SceneNpcData>>();
const nameMaterials = new Map<string, THREE.SpriteMaterial>();
const loader = new DDSLoader();
const tileSize = 256;

function getNameMaterial(name: string): THREE.SpriteMaterial {
  let material = nameMaterials.get(name);
  if (material) return material;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('无法绘制 NPC 名称');
  const fontSize = 22;
  context.font = `600 ${fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`;
  const textWidth = Math.ceil(context.measureText(name).width);
  canvas.width = Math.max(64, textWidth + 18);
  canvas.height = 40;
  context.font = `600 ${fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`;
  context.fillStyle = '#805916';
  context.strokeStyle = 'rgba(255, 247, 218, 0.96)';
  context.lineWidth = 3.5;
  context.lineJoin = 'round';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.strokeText(name, canvas.width / 2, canvas.height / 2);
  context.fillText(name, canvas.width / 2, canvas.height / 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: true, depthWrite: false, toneMapped: false });
  nameMaterials.set(name, material);
  return material;
}

function makeNameLabel(name: string): THREE.Sprite {
  const sprite = new THREE.Sprite(getNameMaterial(name));
  const height = 0.42;
  const image = sprite.material.map?.image as HTMLCanvasElement | undefined;
  const aspect = image ? image.width / image.height : 2;
  sprite.scale.set(height * aspect, height, 1);
  // Terrain overlay passes can render after order 3 and blend over the text.
  sprite.renderOrder = 1000;
  sprite.userData = { npcNameLabel: true, maxDistance: 90 };
  return sprite;
}

async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok || response.headers.get('Content-Type')?.includes('text/html')) {
    throw new Error(`NPC 资源读取失败：${url} (${response.status})`);
  }
  return response.arrayBuffer();
}

function readXml(bytes: ArrayBuffer): Document {
  const utf16 = bytes.byteLength >= 2 && new DataView(bytes).getUint16(0, true) === 0xfeff;
  const xml = new DOMParser().parseFromString(new TextDecoder(utf16 ? 'utf-16le' : 'utf-8').decode(bytes), 'application/xml');
  if (xml.querySelector('parsererror')) throw new Error('NPC 标记 XML 无法解析');
  return xml;
}

function getGeometry(url: string): Promise<THREE.BufferGeometry> {
  let cached = geometries.get(url);
  if (!cached) {
    cached = fetchBytes(url).then(parsePmf);
    geometries.set(url, cached);
  }
  return cached;
}

function getTexture(url: string): Promise<THREE.CompressedTexture> {
  let cached = textures.get(url);
  if (!cached) {
    cached = loader.loadAsync(url).then((texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 8;
      return texture;
    });
    textures.set(url, cached);
  }
  return cached;
}

function rig(group: THREE.Group, data: SkeletonData): THREE.Skeleton {
  const bones = data.bones.map((entry) => {
    const bone = new THREE.Bone();
    bone.name = entry.name;
    bone.position.fromArray(entry.position);
    bone.quaternion.fromArray(entry.quaternion);
    return bone;
  });
  data.bones.forEach((entry, index) => {
    if (entry.parent >= 0) bones[entry.parent].add(bones[index]);
    else group.add(bones[index]);
  });
  group.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  skeleton.calculateInverses();
  return skeleton;
}

async function buildTemplate(entry: NpcEntry): Promise<NpcTemplate> {
  const config = await parseCharacter(`/model-assets/${entry.cct}`);
  const [materials, skeleton] = await Promise.all([
    parseMaterials(config.materialFile),
    fetchBytes(config.skeletonFile).then(parsePsf),
  ]);
  const group = new THREE.Group();
  const parts = entry.parts.length ? entry.parts : [...config.models.keys()];
  const models = new Map([...config.models].map(([name, model]) => [name.toLowerCase(), model]));
  const meshes = await Promise.allSettled(parts.map(async (name) => {
    const part = models.get(name.toLowerCase());
    if (!part) return null; // Equip entries have a separate attachment chain.
    const [geometry, texture] = await Promise.all([
      getGeometry(part.meshFile),
      getPartTexture(part.materialName, materials),
    ]);
    const materialEntry = materials.get(part.materialName);
    const material = new THREE.MeshLambertMaterial({
      map: texture,
      color: materialEntry ? new THREE.Color(...materialEntry.diffuse) : 0xffffff,
      side: part.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
      fog: false,
    });
    const mesh = new THREE.SkinnedMesh(geometry, material);
    mesh.name = part.name;
    mesh.castShadow = true;
    return mesh;
  }));
  const visible = meshes.flatMap((result) => result.status === 'fulfilled' && result.value ? [result.value] : []);
  if (!visible.length) throw new Error(`NPC ${entry.alias} 没有可显示的部件`);
  const skeletonObject = rig(group, skeleton);
  group.add(...visible);
  group.updateMatrixWorld(true);
  visible.forEach((mesh) => mesh.bind(skeletonObject, new THREE.Matrix4()));
  group.scale.setScalar((config.scaling || 1) * entry.scale);
  group.name = entry.name;
  const idleParts = config.animations.filter((animation) => animation.name.replace(/_(ca|hd|tk)$/i, '').toLowerCase() === 'xx01');
  let idleClip: THREE.AnimationClip | undefined;
  if (idleParts.length) {
    const clips = (await Promise.allSettled(idleParts.map(async (animation) =>
      parsePaf(await fetchBytes(animation.file), skeleton, animation.name))))
      .flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
    if (clips.length) {
      const tracks = new Map(clips.flatMap((clip) => clip.tracks).map((track) => [track.name, track]));
      idleClip = clips.length === 1 ? clips[0]
        : new THREE.AnimationClip('xx01', Math.max(...clips.map((clip) => clip.duration)), [...tracks.values()]);
    }
  }
  return { group, idleClip };
}

async function getPartTexture(name: string, materials: Map<string, MaterialEntry>): Promise<THREE.CompressedTexture | null> {
  const url = materials.get(name)?.textureFile;
  return url ? getTexture(url).catch(() => null) : null;
}

function getTemplate(entry: NpcEntry): Promise<NpcTemplate> {
  const key = `${entry.cct}|${entry.parts.join('*')}|${entry.scale}`;
  let cached = templates.get(key);
  if (!cached) {
    cached = buildTemplate(entry);
    templates.set(key, cached);
  }
  return cached;
}

export async function loadSceneNpcs(
  name: string,
  centerX: number,
  centerZ: number,
  selectedAliases: string[],
  tile?: { x: number; z: number },
): Promise<{ group: THREE.Group; labels: THREE.Group; rendered: number; matched: number; missing: number; mixers: THREE.AnimationMixer[] }> {
  if (!/^[\w-]+$/.test(name)) throw new Error(`NPC 场景名无效：${name}`);
  let dataPromise = sceneData.get(name);
  if (!dataPromise) {
    dataPromise = Promise.all([
      fetch(`/npc-catalog/${name}.json`),
      fetchBytes(`/model-assets/scn/${name}/mark.xml`),
    ]).then(async ([catalogResponse, markerBytes]) => {
      if (!catalogResponse.ok) throw new Error(`NPC 目录读取失败：${name}`);
      const entries = (await catalogResponse.json() as { entries: NpcEntry[] }).entries;
      const byAlias = new Map(entries.map((entry) => [entry.alias.toLowerCase(), entry]));
      const xml = readXml(markerBytes);
      const markers: Marker[] = [...xml.querySelectorAll('Mark > Nodes > value')].flatMap((node) => {
        if (node.querySelector('Type')?.textContent?.trim() !== 'NPC') return [];
        const alias = node.querySelector('Alias')?.textContent?.trim() ?? '';
        const position = (node.querySelector('Pos')?.textContent ?? '').replace(/[{}]/g, '').split(',').map(Number);
        if (!alias || position.length !== 3 || !position.every(Number.isFinite)) return [];
        return [{
          alias,
          position: position as [number, number, number],
          yaw: Number(node.querySelector('Yaw')?.textContent) || 0,
          tileX: Math.floor(position[0] / tileSize),
          tileZ: Math.floor(position[2] / tileSize),
        }];
      });
      return { byAlias, markers };
    });
    sceneData.set(name, dataPromise);
    dataPromise.catch(() => { if (sceneData.get(name) === dataPromise) sceneData.delete(name); });
  }
  const { byAlias, markers: sceneMarkers } = await dataPromise;
  const requested = new Set(selectedAliases.map((alias) => alias.toLowerCase()));
  const markers = sceneMarkers.filter((marker) =>
    (requested.has('all') || requested.has(marker.alias.toLowerCase()))
      && (!tile || (marker.tileX === tile.x && marker.tileZ === tile.z)));
  const group = new THREE.Group();
  group.name = `${name} NPCs`;
  const labels = new THREE.Group();
  labels.name = `${name} NPC names`;
  const mixers: THREE.AnimationMixer[] = [];
  let matched = 0;
  let missing = 0;
  for (const marker of markers) {
    const entry = byAlias.get(marker.alias.toLowerCase());
    if (!entry) { missing++; continue; }
    matched++;
    try {
      const template = await getTemplate(entry);
      const instance = cloneSkeleton(template.group);
      instance.position.set(marker.position[0] - centerX, marker.position[1], marker.position[2] - centerZ);
      // Scene marker yaw follows the game's heading convention, while the
      // character CCT forward axis points toward -Z in the Three.js viewer.
      // Compensate for that half-turn so NPCs face the direction recorded by
      // the map instead of showing their backs to the camera.
      instance.rotation.y = THREE.MathUtils.degToRad(marker.yaw) + Math.PI;
      instance.userData = { alias: marker.alias, characterId: entry.characterId, name: entry.name };
      instance.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(instance);
      group.add(instance);
      const label = makeNameLabel(entry.name || marker.alias);
      label.position.set(-instance.position.x, bounds.max.y + 0.18, instance.position.z);
      labels.add(label);
      if (template.idleClip) {
        const mixer = new THREE.AnimationMixer(instance);
        mixer.clipAction(template.idleClip).setLoop(THREE.LoopRepeat, Infinity).play();
        mixers.push(mixer);
      }
    } catch {
      missing++;
    }
  }
  return { group, labels, rendered: group.children.length, matched, missing, mixers };
}
