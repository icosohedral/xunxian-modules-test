import * as THREE from 'three';
import { resolveResourcePath } from './parsers';
import { applyVmmFrame, loadVmmGeometry } from './vmm-preview';

type GfxLayer = {
  m_GeomType?: number;
  Material?: { m_szTileTex?: string; m_bAddBlend?: boolean; m_bZWrite?: boolean; m_TileDivU?: number; m_TileDivV?: number; m_TileRate?: number };
  KeyFrame?: { ScaleTable?: { s: number[] }[]; ColorTable?: { c: number[] }[] };
  Emitter?: { m_vExt?: number[]; m_MaxCount?: number; m_MaxLife?: number };
  m_szMorphMesh?: string;
  m_AnimPlayRate?: number;
};
type GfxSet = { Emitter?: { m_vExt?: number[] }; GfxType?: GfxLayer[] };
type GfxFile = { SetData?: GfxSet[] };
type AnimatedSprite = {
  sprite: THREE.Sprite;
  size: { s: number[] }[];
  colors: { c: number[] }[];
  lifetime: number;
  phase: number;
  tilesU: number;
  tilesV: number;
  tileRate: number;
};
type AnimatedMesh = {
  mesh: THREE.Mesh;
  frames: Float32Array[];
  vertexCount: number;
  frameRate: number;
  size: { s: number[] }[];
  colors: { c: number[] }[];
  lifetime: number;
};

function sample(table: number[][], phase: number, fallback: number[]): number[] {
  if (!table.length) return fallback;
  const position = THREE.MathUtils.clamp(phase, 0, 1) * (table.length - 1);
  const first = table[Math.floor(position)];
  const last = table[Math.min(table.length - 1, Math.ceil(position))];
  const blend = position - Math.floor(position);
  return first.map((value, index) => THREE.MathUtils.lerp(value, last[index] ?? value, blend));
}

export async function loadGfxPreview(path: string, loadTexture: (path: string) => Promise<THREE.Texture>): Promise<{
  group: THREE.Group;
  update: (time: number) => void;
  skippedLayers: number;
}> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`MGX 文件不存在 (${response.status})`);
  const text = new TextDecoder('gb18030').decode(await response.arrayBuffer());
  if (!text.trimStart().startsWith('{')) throw new Error('MGX 文件不存在或格式不受支持');
  const data = JSON.parse(text) as GfxFile;
  const group = new THREE.Group();
  const animated: AnimatedSprite[] = [];
  const animatedMeshes: AnimatedMesh[] = [];
  let skippedLayers = 0;
  for (const set of data.SetData ?? []) {
    for (const layer of set.GfxType ?? []) {
      const texturePath = layer.Material?.m_szTileTex;
      if (!texturePath) { skippedLayers++; continue; }
      let source: THREE.Texture;
      try { source = await loadTexture(resolveResourcePath(texturePath)); }
      catch { skippedLayers++; continue; }
      const geometryType = layer.m_GeomType ?? -1;
      if ([51, 52].includes(geometryType) && layer.m_szMorphMesh) {
        try {
          const vmm = await loadVmmGeometry(resolveResourcePath(layer.m_szMorphMesh));
          const material = new THREE.MeshBasicMaterial({
            map: source,
            transparent: true,
            opacity: 1,
            blending: layer.Material?.m_bAddBlend ? THREE.AdditiveBlending : THREE.NormalBlending,
            depthWrite: layer.Material?.m_bZWrite ?? false,
            side: THREE.DoubleSide,
          });
          const mesh = new THREE.Mesh(vmm.geometry, material);
          const setExt = set.Emitter?.m_vExt ?? [0, 0, 0];
          const emitter = layer.Emitter;
          const placement = (emitter as typeof emitter & { Placement?: { p?: number[]; r?: number[] }[] } | undefined)?.Placement?.[0];
          const position = placement?.p ?? [0, 0, 0];
          mesh.position.set(
            (setExt[0] ?? 0) + (emitter?.m_vExt?.[0] ?? 0) + (position[0] ?? 0),
            (setExt[1] ?? 0) + (emitter?.m_vExt?.[1] ?? 0) + (position[1] ?? 0),
            (setExt[2] ?? 0) + (emitter?.m_vExt?.[2] ?? 0) + (position[2] ?? 0),
          );
          const rotation = placement?.r;
          if (rotation?.length && rotation.length >= 3) mesh.rotation.set(rotation[0], rotation[1], rotation[2]);
          group.add(mesh);
          animatedMeshes.push({
            mesh,
            frames: vmm.frames,
            vertexCount: vmm.vertexCount,
            frameRate: Math.max(1, layer.m_AnimPlayRate ?? 30),
            size: layer.KeyFrame?.ScaleTable ?? [],
            colors: layer.KeyFrame?.ColorTable ?? [],
            lifetime: Math.max(0.1, emitter?.m_MaxLife ?? 1),
          });
          continue;
        } catch {
          skippedLayers++;
          continue;
        }
      }
      if (![1, 2, 3, 13].includes(geometryType)) { skippedLayers++; continue; }
      const tilesU = Math.max(1, layer.Material?.m_TileDivU ?? 1);
      const tilesV = Math.max(1, layer.Material?.m_TileDivV ?? 1);
      const map = source.clone();
      map.repeat.set(1 / tilesU, 1 / tilesV);
      map.needsUpdate = true;
      const material = new THREE.SpriteMaterial({
        map,
        color: 0xffffff,
        transparent: true,
        opacity: 1,
        blending: layer.Material?.m_bAddBlend ? THREE.AdditiveBlending : THREE.NormalBlending,
        depthWrite: false,
        fog: false,
      });
      const sprite = new THREE.Sprite(material);
      sprite.userData.ownsMap = true;
      const setExt = set.Emitter?.m_vExt ?? [0, 0, 0];
      const layerExt = layer.Emitter?.m_vExt ?? [0, 0, 0];
      sprite.position.set(
        (setExt[0] ?? 0) + (layerExt[0] ?? 0),
        (setExt[1] ?? 0) + (layerExt[1] ?? 0),
        (setExt[2] ?? 0) + (layerExt[2] ?? 0),
      );
      group.add(sprite);
      animated.push({
        sprite,
        size: layer.KeyFrame?.ScaleTable ?? [],
        colors: layer.KeyFrame?.ColorTable ?? [],
        lifetime: Math.max(0.1, layer.Emitter?.m_MaxLife ?? 1),
        phase: (animated.length * 0.37) % 1,
        tilesU,
        tilesV,
        tileRate: Math.max(1, layer.Material?.m_TileRate ?? 1),
      });
    }
  }
  if (!animated.length && !animatedMeshes.length) throw new Error('MGX 中没有可预览的贴图特效层');
  const update = (time: number): void => {
    for (const item of animated) {
      const phase = (time / item.lifetime + item.phase) % 1;
      const size = sample(item.size.map((key) => key.s), phase, [0.1, 0.1]);
      const color = sample(item.colors.map((key) => key.c), phase, [1, 1, 1, 1]);
      item.sprite.scale.set(Math.max(0.001, Math.abs(size[0] ?? 0.1)), Math.max(0.001, Math.abs(size[1] ?? size[0] ?? 0.1)), 1);
      const material = item.sprite.material;
      material.color.setRGB(color[0] ?? 1, color[1] ?? 1, color[2] ?? 1);
      material.opacity = THREE.MathUtils.clamp(color[3] ?? 1, 0, 1);
      if (item.tilesU * item.tilesV > 1 && material.map) {
        const frame = Math.floor(time * item.tileRate) % (item.tilesU * item.tilesV);
        material.map.offset.set((frame % item.tilesU) / item.tilesU, 1 - (Math.floor(frame / item.tilesU) + 1) / item.tilesV);
      }
    }
    for (const item of animatedMeshes) {
      const phase = (time / item.lifetime) % 1;
      const size = sample(item.size.map((key) => key.s), phase, [1, 1, 1]);
      const color = sample(item.colors.map((key) => key.c), phase, [1, 1, 1, 1]);
      item.mesh.scale.set(size[0] ?? 1, size[1] ?? size[0] ?? 1, size[2] ?? size[0] ?? 1);
      const material = item.mesh.material as THREE.MeshBasicMaterial;
      material.color.setRGB(color[0] ?? 1, color[1] ?? 1, color[2] ?? 1);
      material.opacity = THREE.MathUtils.clamp(color[3] ?? 1, 0, 1);
      if (item.frames.length > 1) {
        const frame = Math.floor(time * item.frameRate) % item.frames.length;
        applyVmmFrame(item.mesh.geometry, item.frames[frame], item.vertexCount);
      }
    }
  };
  update(0);
  return { group, update, skippedLayers };
}
