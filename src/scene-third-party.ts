import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { indexSceneMesh, sceneSurfaceHeightAt } from './scene-objects';
import type { SceneCollider, SceneSurfaceIndex } from './scene-objects';
import type { TerrainHeightSampler } from './scene-preview';

export type ThirdPartyScene = {
  group: THREE.Group;
  heightAt: TerrainHeightSampler;
  colliders: SceneCollider[];
  surfaces: SceneSurfaceIndex;
  spawn: THREE.Vector3;
};

export type ThirdPartySceneConfig = {
  name: string;
  file: string;
  scale: number;
  spawn: [number, number];
  streetLevel: number;
  streetBand: number;
};

export async function loadThirdPartyScene(config: ThirdPartySceneConfig): Promise<ThirdPartyScene> {
  const gltf = await new GLTFLoader().loadAsync(`/model-assets/3rdparty_glb/${config.file}`);
  const group = new THREE.Group();
  group.name = `${config.name} environment`;
  group.scale.setScalar(config.scale);
  group.add(gltf.scene);
  group.updateMatrixWorld(true);

  const colliders: SceneCollider[] = [];
  const surfaces: SceneSurfaceIndex = new Map();
  gltf.scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) material.side = THREE.DoubleSide;
    object.receiveShadow = true;
    indexSceneMesh(surfaces, colliders, object);
  });

  // Use the street-level band as base terrain. Roofs and raised floors are
  // still indexed for movement once the character reaches them by a slope.
  const streetY = config.streetLevel * config.scale;
  const band = config.streetBand * config.scale;
  const heightAt: TerrainHeightSampler = (x, z) => sceneSurfaceHeightAt(surfaces, x, z, streetY, band, band);
  const spawn = new THREE.Vector3(config.spawn[0] * config.scale, 0, config.spawn[1] * config.scale);
  if (heightAt(spawn.x, spawn.z) === undefined) throw new Error(`${config.name}地图没有找到出生点地面`);
  group.visible = false;
  return { group, heightAt, colliders, surfaces, spawn };
}
