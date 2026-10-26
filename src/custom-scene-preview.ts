import * as THREE from 'three';
import { DDSLoader } from 'three/addons/loaders/DDSLoader.js';
import { indexSceneMesh } from './scene-objects';
import { loadSpecialObjectPreview } from './scene-objects';
import type { SceneCollider, SceneSurfaceIndex } from './scene-objects';
import type { CustomScene } from './custom-scene-storage';
import { drawGroundPaintLayer, groundPaintCanvasSize } from './ground-paint';
import { loadSceneTerrain } from './scene-preview';

type NativeTerrain = Awaited<ReturnType<typeof loadSceneTerrain>>;

export type LoadedCustomScene = {
  group: THREE.Group;
  colliders: SceneCollider[];
  surfaces: SceneSurfaceIndex;
  missing: string[];
  missingGroundTextures: string[];
  nativeBase?: { terrain: NativeTerrain; root: THREE.Group };
  heightAt: (x: number, z: number) => number | undefined;
};

function missingAssetMarker(): THREE.Group {
  const marker = new THREE.Group();
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(2, 2, 2),
    new THREE.MeshBasicMaterial({ color: 0xc57462, wireframe: true }),
  );
  mesh.position.y = 1;
  marker.add(mesh);
  return marker;
}

export async function loadCustomScenePreview(saved: CustomScene, maxAnisotropy = 8): Promise<LoadedCustomScene> {
  const group = new THREE.Group();
  group.name = saved.name;
  let nativeBase: LoadedCustomScene['nativeBase'];
  if (saved.baseScene) {
    const terrain = await loadSceneTerrain(saved.baseScene, { groundOnly: true, distanceLod: true });
    const root = new THREE.Group();
    root.scale.x = -1;
    root.add(terrain.group);
    group.add(root);
    nativeBase = { terrain, root };
  } else {
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(saved.plotSize, saved.plotSize),
      new THREE.MeshLambertMaterial({ color: 0xe8ede8, side: THREE.DoubleSide }),
    );
    ground.rotation.x = -Math.PI / 2;
    group.add(ground);
    const grid = new THREE.GridHelper(saved.plotSize, Math.max(8, Math.round(saved.plotSize / 8)), 0x83a69a, 0xc1d5cc);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.55;
    (grid.material as THREE.Material).depthWrite = false;
    grid.renderOrder = 8;
    grid.position.y = 0.015;
    group.add(grid);
  }

  const groundTextureLoader = new DDSLoader();
  const groundTextureSources = new Map<string, Promise<THREE.CompressedTexture>>();
  const missingGroundTextures: string[] = [];
  await Promise.all((saved.baseScene ? [] : saved.groundLayers ?? []).map(async (layer, index) => {
    if (!layer.strokes.length) return;
    try {
      let source = groundTextureSources.get(layer.texture);
      if (!source) {
        source = groundTextureLoader.loadAsync(`/model-assets/${layer.texture}`);
        groundTextureSources.set(layer.texture, source);
      }
      const map = (await source).clone();
      map.colorSpace = THREE.SRGBColorSpace;
      map.wrapS = map.wrapT = THREE.RepeatWrapping;
      map.repeat.set(saved.plotSize / layer.tileSize, saved.plotSize / layer.tileSize);
      map.anisotropy = Math.min(8, maxAnisotropy);
      map.needsUpdate = true;

      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = groundPaintCanvasSize;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('无法创建地面笔刷贴图');
      drawGroundPaintLayer(context, layer, saved.plotSize);
      const alphaMap = new THREE.CanvasTexture(canvas);
      alphaMap.wrapS = alphaMap.wrapT = THREE.ClampToEdgeWrapping;
      alphaMap.minFilter = THREE.LinearMipmapLinearFilter;
      alphaMap.magFilter = THREE.LinearFilter;
      alphaMap.generateMipmaps = true;
      alphaMap.needsUpdate = true;
      const material = new THREE.MeshLambertMaterial({
        map, alphaMap, transparent: true, depthWrite: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      });
      const overlay = new THREE.Mesh(new THREE.PlaneGeometry(saved.plotSize, saved.plotSize), material);
      overlay.rotation.x = -Math.PI / 2;
      overlay.position.y = 0.02 + index * 0.002;
      overlay.renderOrder = -100 + index;
      overlay.name = `地面绘制层 ${index + 1}`;
      group.add(overlay);
    } catch (error) {
      console.error(`地面贴图加载失败：${layer.texture}`, error);
      missingGroundTextures.push(layer.texture);
    }
  }));

  const templates = new Map<string, Promise<THREE.Group>>();
  const roots = new Map<string, THREE.Group>();
  const missing: string[] = [];
  for (const placement of saved.placements) {
    let root: THREE.Group;
    try {
      let template = templates.get(placement.asset);
      if (!template) {
        template = loadSpecialObjectPreview(placement.asset).then(({ group: asset }) => {
          const bounds = new THREE.Box3().setFromObject(asset);
          if (bounds.isEmpty()) throw new Error(`资源没有可显示的网格：${placement.asset}`);
          const center = bounds.getCenter(new THREE.Vector3());
          const normalized = new THREE.Group();
          asset.position.set(-center.x, -bounds.min.y, -center.z);
          normalized.add(asset);
          normalized.updateMatrixWorld(true);
          return normalized;
        });
        templates.set(placement.asset, template);
      }
      root = new THREE.Group();
      root.add((await template).clone(true));
    } catch {
      root = missingAssetMarker();
      missing.push(placement.asset);
    }
    root.name = placement.asset.split('/').pop() ?? placement.asset;
    roots.set(placement.id, root);
  }

  for (const placement of saved.placements) {
    const root = roots.get(placement.id)!;
    const parent = placement.parentId ? roots.get(placement.parentId) : undefined;
    (parent ?? group).add(root);
    root.position.set(...placement.position);
    root.rotation.y = placement.rotationY;
    root.scale.setScalar(placement.scale);
  }
  group.updateMatrixWorld(true);

  const colliders: SceneCollider[] = [];
  const surfaces: SceneSurfaceIndex = new Map();
  for (const root of roots.values()) root.traverse((child) => {
    if (child instanceof THREE.Mesh) indexSceneMesh(surfaces, colliders, child);
  });
  if (nativeBase) {
    const mirror = new THREE.Matrix4().makeScale(-1, 1, 1);
    for (const collider of colliders) {
      const minX = collider.minX;
      collider.minX = -collider.maxX;
      collider.maxX = -minX;
      collider.matrix.premultiply(mirror);
    }
    const nativeSurfaces: SceneSurfaceIndex = new Map();
    const visited = new Set<object>();
    for (const bucket of surfaces.values()) for (const surface of bucket) {
      if (visited.has(surface)) continue;
      visited.add(surface);
      const reflected = { ...surface, ax: -surface.ax, bx: -surface.bx, cx: -surface.cx };
      const minX = Math.floor(Math.min(reflected.ax, reflected.bx, reflected.cx) / 4);
      const maxX = Math.floor(Math.max(reflected.ax, reflected.bx, reflected.cx) / 4);
      const minZ = Math.floor(Math.min(reflected.az, reflected.bz, reflected.cz) / 4);
      const maxZ = Math.floor(Math.max(reflected.az, reflected.bz, reflected.cz) / 4);
      for (let x = minX; x <= maxX; x++) for (let z = minZ; z <= maxZ; z++) {
        const key = `${x},${z}`;
        const cell = nativeSurfaces.get(key) ?? [];
        cell.push(reflected);
        nativeSurfaces.set(key, cell);
      }
    }
    surfaces.clear();
    for (const [key, bucket] of nativeSurfaces) surfaces.set(key, bucket);
  }
  const half = saved.plotSize / 2;
  return {
    group, colliders, surfaces, missing, missingGroundTextures, nativeBase,
    heightAt: nativeBase ? (x, z) => nativeBase!.terrain.heightAt(-x, z)
      : (x, z) => Math.abs(x) <= half && Math.abs(z) <= half ? 0 : undefined,
  };
}
