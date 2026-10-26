import './map-editor.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { DDSLoader } from 'three/addons/loaders/DDSLoader.js';
import { loadSpecialObjectPreview } from './scene-objects';
import { applyNativeSceneObjectEdit, loadSceneObjects, nativeSceneObjectPose, updateSceneObjectVisibility } from './scene-objects';
import type { NativeSceneObjectHandle } from './scene-objects';
import { loadSceneSpawn, loadSceneTerrain } from './scene-preview';
import { drawGroundPaintLayer, drawPaintDab, drawPaintSegment, groundPaintCanvasSize, paintPointToCanvas } from './ground-paint';
import { customSceneName, getCustomScene, loadCustomScenes, nextCustomSceneName, saveCustomScene } from './custom-scene-storage';
import type { CustomScene, CustomScenePlacement, GroundPaintLayer, GroundPaintStroke, NativeSceneObjectEdit } from './custom-scene-storage';

type ResourceCategory = 'ground' | 'tree' | 'building' | 'object' | 'other';
type ResourceMeta = { label: string; category: ResourceCategory };
type AssetGroup = { id: string; label: string; files: string[] };
type GroundTexture = { asset: string; label: string; kind: '地面' | '路面' };
type GroundPaintView = {
  data: GroundPaintLayer;
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  alphaMap: THREE.CanvasTexture;
  map: THREE.CompressedTexture;
  mesh: THREE.Mesh;
};
type PlacedObject = { data: CustomScenePlacement; root: THREE.Group };
type Surface = { y: number; parentId: string | null; label: string };
type HoverPoint = { x: number; z: number; surfaces: Surface[] };

const logoUrl = new URL('../icons/logo.png', import.meta.url).href;
const params = new URLSearchParams(location.search);
let projectLoadError: string | null = null;
try { await loadCustomScenes(); }
catch (error) { projectLoadError = error instanceof Error ? error.message : String(error); }
const requestedId = params.get('id');
const stored = requestedId ? getCustomScene(requestedId) : undefined;
const requestedBase = !stored && !requestedId ? params.get('base')?.trim() : undefined;
const baseScene = stored?.baseScene ?? (requestedBase && /^[\w-]{1,80}$/.test(requestedBase) ? requestedBase : undefined);
if (params.get('preview') === '1' && stored) {
  location.replace(`/?scene=${encodeURIComponent(`custom:${stored.id}`)}`);
}
const sceneData: CustomScene = stored ? structuredClone(stored) : {
  version: 1,
  id: crypto.randomUUID(),
  name: nextCustomSceneName(),
  plotSize: 256,
  ...(baseScene ? { baseScene } : {}),
  groundTextureTileSize: 16,
  groundLayers: [],
  updatedAt: new Date().toISOString(),
  placements: [],
};
sceneData.groundLayers ??= [];
const previewMode = params.get('preview') === '1' && Boolean(stored);
const app = document.querySelector<HTMLDivElement>('#app')!;
const escapeHtml = (value: string): string => value.replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]!);
const categories: { id: ResourceCategory; name: string }[] = [
  { id: 'ground', name: '地面' }, { id: 'tree', name: '树木' }, { id: 'building', name: '建筑' },
  { id: 'object', name: '物品' }, { id: 'other', name: '其他' },
];
function categoryName(category: ResourceCategory): string { return categories.find((item) => item.id === category)?.name ?? '其他'; }
function categoryIcon(category: ResourceCategory): string {
  const paths: Record<ResourceCategory, string> = {
    ground: '<path d="M2 20h20M4 16l4-4 3 2 4-7 5 9H4Z"/>',
    tree: '<path d="m12 2-7 10h3l-4 6h16l-4-6h3L12 2ZM12 18v4"/>',
    building: '<path d="M4 21V5h16v16M2 21h20M8 9h2m4 0h2M8 13h2m4 0h2M10 21v-4h4v4"/>',
    object: '<path d="m3 8 9-5 9 5v10l-9 5-9-5V8Zm0 0 9 5 9-5m-9 5v10"/>',
    other: '<circle cx="7" cy="7" r="2"/><circle cx="17" cy="7" r="2"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/>',
  };
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[category]}</svg>`;
}
const editIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L9 17l-4 1 1-4 10.5-10.5Z"/></svg>';

app.innerHTML = `
  <main class="editor-shell${previewMode ? ' is-preview' : ''}">
    <header class="editor-header">
      <a class="editor-brand" href="/?scene="><img src="${logoUrl}" alt="" /><span>寻仙游乐园</span></a>
      <span class="editor-header-spacer"></span>
      <a class="editor-link" id="return-to-scene" href="${baseScene ? `/?scene=${encodeURIComponent(baseScene)}` : '/?scene='}">返回场景列表</a>
      <a class="editor-link editor-edit-link" id="edit-scene" href="/map-editor.html?id=${encodeURIComponent(sceneData.id)}" ${previewMode ? '' : 'hidden'}>编辑场景</a>
      <button class="editor-primary" id="save-scene" type="button" ${previewMode ? 'hidden' : ''} ${stored || baseScene ? 'disabled' : ''}>保存场景</button>
    </header>
    <div class="editor-workspace">
      <aside class="editor-library" aria-label="场景资源库">
        <div class="editor-section-title"><span>资源库</span><small id="asset-count">正在读取…</small></div>
        <div class="editor-tabs" role="group" aria-label="资源分类">
          ${categories.map((category) => `<button type="button" data-category="${category.id}" aria-label="${category.name}" aria-pressed="${category.id === 'other'}" title="${category.name}">${categoryIcon(category.id)}</button>`).join('')}
        </div>
        <input id="asset-search" type="search" placeholder="搜索资源名称" aria-label="搜索资源" autocomplete="off" />
        <div class="editor-asset-breadcrumb" id="asset-breadcrumb" hidden></div>
        <div class="editor-asset-list" id="asset-list" role="list"></div>
      </aside>
      <section class="editor-stage" aria-label="三维地图编辑区">
        <div id="editor-canvas"></div>
        <div class="editor-stage-top">
          <span class="editor-stage-mark">◇</span><span id="editor-hint">选择资源放置</span>
          <button id="cancel-placement" type="button" hidden>Esc退出</button>
        </div>
        <div class="editor-stage-bottom">
          <span id="pointer-coordinates">X — · Y — · Z —</span>
          <span>拖动旋转视角 · 滚轮缩放 · 右键平移 · WASD移动</span>
        </div>
      </section>
      <aside class="editor-inspector" aria-label="场景与选中物件设置">
        <div class="editor-section-title"><span>场景设置</span><small>01</small></div>
        ${baseScene ? `<p class="editor-base-scene">原场景：<strong>${escapeHtml(baseScene)}</strong></p>` : ''}
        <label class="editor-field">场景名称
          <input id="scene-name" aria-label="场景名称" maxlength="40" value="${escapeHtml(sceneData.name)}" ${previewMode || !stored ? 'disabled' : ''} />
        </label>
        <label class="editor-field">地块尺寸
          <select id="plot-size" aria-label="地块尺寸" ${previewMode || baseScene ? 'disabled' : ''}>
            <option value="128">128 × 128</option><option value="256">256 × 256</option>
            <option value="512">512 × 512</option><option value="1024">1024 × 1024</option>
          </select>
        </label>
        <div id="ground-paint-settings" hidden>
          <label class="editor-field">贴图重复间距
            <select id="ground-texture-tile-size" aria-label="贴图重复间距" ${previewMode ? 'disabled' : ''}>
              ${[4, 8, 16, 32, 64].map((size) => `<option value="${size}">${size} 个场景单位</option>`).join('')}
            </select>
          </label>
          <label class="editor-field">笔刷半径
            <select id="ground-brush-radius" aria-label="笔刷半径" ${previewMode ? 'disabled' : ''}>
              ${[2, 4, 8, 16, 32].map((size) => `<option value="${size}">${size} 个场景单位</option>`).join('')}
            </select>
          </label>
          <button class="editor-undo-paint" id="undo-ground-stroke" type="button">撤销上一笔</button>
        </div>
        <div class="editor-rule"></div>
        <div class="editor-section-title"><span>摆放设置</span><small>02</small></div>
        <label class="editor-field">目标表面
          <select id="surface-mode"><option value="ground">地面</option><option value="surface">建筑表面</option><option value="free">自由高度</option></select>
        </label>
        <label class="editor-field">候选楼层
          <select id="surface-level" disabled><option value="0">地面</option></select>
        </label>
        <label class="editor-field">自由高度 Y
          <input id="free-height" type="number" value="0" step="0.1" disabled />
        </label>
        <div class="editor-rule"></div>
        <div class="editor-section-title"><span>${baseScene ? '编辑物件' : '已放置'}</span><small id="placement-count">0</small></div>
        <div class="editor-placement-list" id="placement-list"><p class="editor-empty">场景还是空的</p></div>
      </aside>
    </div>
  </main>
  <div class="editor-context-menu" id="placement-context-menu" role="dialog" aria-label="物件菜单" hidden>
    <div class="editor-context-title" id="context-placement-name"></div>
    <label>缩放<input id="context-placement-scale" type="number" min="0.01" max="20" step="0.1" /></label>
    <small>R 旋转 15° · Shift+R 反向</small>
    <button class="editor-context-delete" id="context-delete-placement" type="button">删除物品</button>
  </div>
  <dialog class="editor-resource-dialog" id="asset-editor-dialog" aria-labelledby="asset-dialog-title">
    <form id="asset-editor-form">
      <div class="editor-dialog-head"><div><small>资源设置</small><h2 id="asset-dialog-title">编辑资源</h2></div><button type="button" class="editor-dialog-close" id="asset-dialog-close" aria-label="关闭资源设置">×</button></div>
      <p class="editor-dialog-source">原始名称 <code id="asset-dialog-id"></code></p>
      <label class="editor-dialog-field">备注名称<input id="asset-dialog-label" name="label" maxlength="80" placeholder="留空使用原始名称" autocomplete="off" /></label>
      <fieldset class="editor-dialog-categories"><legend>分类</legend><div>
        ${categories.map((category) => `<label><input type="radio" name="category" value="${category.id}" /><span>${categoryIcon(category.id)}<small>${category.name}</small></span></label>`).join('')}
      </div></fieldset>
      <p class="editor-dialog-error" id="asset-dialog-error" role="alert" hidden></p>
      <div class="editor-dialog-actions"><button type="button" id="asset-dialog-cancel">取消</button><button type="submit" class="editor-primary" id="asset-dialog-save">保存设置</button></div>
    </form>
  </dialog>
  <dialog class="editor-resource-dialog" id="scene-name-dialog" aria-labelledby="scene-name-dialog-title">
    <form id="scene-name-form">
      <div class="editor-dialog-head"><div><small>新建场景</small><h2 id="scene-name-dialog-title">为场景命名</h2></div><button type="button" class="editor-dialog-close" id="scene-name-dialog-close" aria-label="关闭命名窗口">×</button></div>
      <label class="editor-dialog-field">场景名称<input id="first-scene-name" name="name" maxlength="40" required autocomplete="off" /></label>
      <div class="editor-dialog-actions"><button type="button" id="scene-name-cancel">取消</button><button type="submit" class="editor-primary">保存场景</button></div>
    </form>
  </dialog>`;

const $ = <T extends HTMLElement>(selector: string): T => document.querySelector<T>(selector)!;
const shell = $<HTMLElement>('.editor-shell');
const canvasHost = $<HTMLDivElement>('#editor-canvas');
const hint = document.querySelector<HTMLElement>('#editor-hint');
const plotSizeSelect = $<HTMLSelectElement>('#plot-size');
const groundTextureTileSizeSelect = $<HTMLSelectElement>('#ground-texture-tile-size');
const groundBrushRadiusSelect = $<HTMLSelectElement>('#ground-brush-radius');
const surfaceModeSelect = $<HTMLSelectElement>('#surface-mode');
const surfaceLevelSelect = $<HTMLSelectElement>('#surface-level');
const freeHeightInput = $<HTMLInputElement>('#free-height');
plotSizeSelect.value = String(sceneData.plotSize);
groundTextureTileSizeSelect.value = String(sceneData.groundTextureTileSize ?? 16);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
canvasHost.appendChild(renderer.domElement);
const thumbnailRenderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
thumbnailRenderer.setPixelRatio(1);
thumbnailRenderer.setSize(64, 64, false);
thumbnailRenderer.outputColorSpace = THREE.SRGBColorSpace;
thumbnailRenderer.toneMapping = THREE.ACESFilmicToneMapping;
thumbnailRenderer.setClearColor(0xf0f6f2, 1);
const thumbnailScene = new THREE.Scene();
thumbnailScene.add(new THREE.HemisphereLight(0xffffff, 0x82988c, 2.2));
const thumbnailLight = new THREE.DirectionalLight(0xfff4e3, 1.8);
thumbnailLight.position.set(-2, 4, 3);
thumbnailScene.add(thumbnailLight);
const thumbnailCamera = new THREE.PerspectiveCamera(34, 1, 0.01, 100000);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xd9e8e7);
scene.fog = new THREE.Fog(0xd9e8e7, 350, 1800);
const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 4000);
const groundTextureLoader = new DDSLoader();
let activePaintTexture: string | null = sceneData.groundLayers.at(-1)?.texture ?? null;
let paintingGround = false;
let paintingPointerDown = false;
let activeGroundStroke: GroundPaintStroke | null = null;
let activePaintLayer: GroundPaintLayer | null = null;
let brushRadius = 8;
groundBrushRadiusSelect.value = String(brushRadius);
let paintBuildToken = 0;
const groundPaintViews = new Map<GroundPaintLayer, GroundPaintView>();
const groundPaintViewPromises = new Map<GroundPaintLayer, Promise<GroundPaintView | null>>();
const paintTextureSources = new Map<string, Promise<THREE.CompressedTexture>>();
const groundTexturePreviewUrls = new Map<string, Promise<string | null>>();
const controls = new OrbitControls(camera, renderer.domElement);
const defaultRotateMouseButton = controls.mouseButtons.LEFT;
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI * 0.49;
controls.minDistance = 4;
controls.maxDistance = 1800;
controls.screenSpacePanning = true;
scene.add(new THREE.HemisphereLight(0xffffff, 0x7a9991, 2.3));
const sunlight = new THREE.DirectionalLight(0xfff2de, 1.8);
sunlight.position.set(-120, 200, 90);
scene.add(sunlight);
const plot = new THREE.Group();
scene.add(plot);
let ground: THREE.Mesh;
let baseTerrain: Awaited<ReturnType<typeof loadSceneTerrain>> | null = null;
let baseVisualRoot: THREE.Group | null = null;
let baseObjectsRoot: THREE.Group | null = null;
let baseHeightAt: ((x: number, z: number) => number | undefined) | null = null;
const nativeEdits = new Map((sceneData.nativeObjectEdits ?? []).map((edit) => [edit.id, edit]));
const nativeHandles = new Map<string, NativeSceneObjectHandle>();
const loadedBaseTiles = new Set<string>();
const pendingBaseTiles = new Set<string>();
let baseObjectLoad = Promise.resolve();
let lastBaseObjectTile = '';

function baseTileAt(x: number, z: number): { x: number; z: number } {
  return {
    x: Math.floor((baseTerrain!.centerX - x) / 256),
    z: Math.floor((baseTerrain!.centerZ + z) / 256),
  };
}

function loadBaseObjectsNear(x: number, z: number): Promise<void> {
  if (!baseScene || !baseTerrain || !baseVisualRoot || !baseObjectsRoot) return Promise.resolve();
  const current = baseTileAt(x, z);
  lastBaseObjectTile = `${current.x},${current.z}`;
  const movedSources = new Set([...nativeEdits.values()].filter((edit) => !edit.hidden
    && Math.hypot(edit.position[0] - x, edit.position[2] - z) <= 512)
    .map((edit) => edit.id.split(':')[1]));
  const tiles = baseTerrain.tiles.filter((tile) => (Math.abs(tile.x - current.x) <= 1 && Math.abs(tile.z - current.z) <= 1
      || movedSources.has(`${tile.x},${tile.z}`))
    && !loadedBaseTiles.has(`${tile.x},${tile.z}`) && !pendingBaseTiles.has(`${tile.x},${tile.z}`));
  if (!tiles.length) return baseObjectLoad;
  for (const tile of tiles) pendingBaseTiles.add(`${tile.x},${tile.z}`);
  baseObjectLoad = baseObjectLoad.catch(() => {}).then(async () => {
    try {
      setMessage(`正在读取原场景附近 ${tiles.length} 个地块的物件…`);
      const objects = await loadSceneObjects(baseScene, tiles, baseTerrain!.centerX, baseTerrain!.centerZ, setMessage,
        { nativeObjectEdits: [...nativeEdits.values()], editableObjects: true });
      baseObjectsRoot!.add(objects.group);
      baseVisualRoot!.updateMatrixWorld(true);
      for (const [id, handle] of objects.objectHandles) nativeHandles.set(id, handle);
      renderPlacementList();
      for (const tile of tiles) loadedBaseTiles.add(`${tile.x},${tile.z}`);
      setMessage(`原场景 ${baseScene} · ${loadedBaseTiles.size} 地块物件已加载`);
    } finally {
      for (const tile of tiles) pendingBaseTiles.delete(`${tile.x},${tile.z}`);
    }
  });
  return baseObjectLoad;
}

async function loadBaseScene(): Promise<void> {
  if (!baseScene) return;
  setMessage(`正在读取原场景 ${baseScene} 地形…`);
  const terrain = await loadSceneTerrain(baseScene, {
    groundOnly: true, distanceLod: true,
    onProgress: (done, total) => setMessage(`正在读取原场景地块 ${done}/${total}…`),
  });
  baseTerrain = terrain;
  baseHeightAt = (x, z) => terrain.heightAt(-x, z);
  plot.clear();
  const visual = new THREE.Group();
  visual.scale.x = -1;
  visual.add(terrain.group);
  const objects = new THREE.Group();
  visual.add(objects);
  plot.add(visual);
  baseVisualRoot = visual;
  baseObjectsRoot = objects;
  const spawn = await loadSceneSpawn(baseScene, terrain.tiles, terrain.centerX, terrain.centerZ, terrain.heightAt);
  const distance = 145;
  controls.target.set(spawn.position.x, (baseHeightAt(spawn.position.x, spawn.position.z) ?? 0) + 12, spawn.position.z);
  camera.position.copy(controls.target).add(new THREE.Vector3(distance, distance * 0.72, distance));
  camera.far = Math.max(5000, terrain.tiles.length * 256);
  controls.maxDistance = Math.max(1800, terrain.tiles.length * 128);
  camera.updateProjectionMatrix();
  controls.update();
  await loadBaseObjectsNear(spawn.position.x, spawn.position.z).catch((error) => {
    setMessage(`原场景物件读取失败：${error instanceof Error ? error.message : String(error)}`);
  });
}

function paintTextureSource(asset: string): Promise<THREE.CompressedTexture> {
  let pending = paintTextureSources.get(asset);
  if (!pending) {
    pending = groundTextureLoader.loadAsync(`/model-assets/${asset}`).then((texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      return texture;
    });
    paintTextureSources.set(asset, pending);
  }
  return pending;
}

function configureGroundTexture(texture: THREE.CompressedTexture, tileSize: number): void {
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(sceneData.plotSize / tileSize, sceneData.plotSize / tileSize);
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  texture.needsUpdate = true;
}

async function createGroundPaintView(layer: GroundPaintLayer, index: number, token: number): Promise<GroundPaintView | null> {
  const source = await paintTextureSource(layer.texture);
  if (token !== paintBuildToken) return null;
  const map = source.clone();
  configureGroundTexture(map, layer.tileSize);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = groundPaintCanvasSize;
  const context = canvas.getContext('2d');
  if (!context) { map.dispose(); throw new Error('无法创建地面笔刷贴图'); }
  drawGroundPaintLayer(context, layer, sceneData.plotSize);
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
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(sceneData.plotSize, sceneData.plotSize), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.02 + index * 0.002;
  // Paint overlays must render before transparent placed objects and placement ghosts.
  mesh.renderOrder = -100 + index;
  mesh.name = `地面绘制层 ${index + 1}`;
  plot.add(mesh);
  return { data: layer, canvas, context, alphaMap, map, mesh };
}

function ensureGroundPaintView(layer: GroundPaintLayer): Promise<GroundPaintView | null> {
  const existing = groundPaintViews.get(layer);
  if (existing) return Promise.resolve(existing);
  let pending = groundPaintViewPromises.get(layer);
  if (!pending) {
    const token = paintBuildToken;
    const index = sceneData.groundLayers?.indexOf(layer) ?? 0;
    pending = createGroundPaintView(layer, index, token).then((view) => {
      if (view && token === paintBuildToken) groundPaintViews.set(layer, view);
      return view;
    }).catch((error: unknown) => {
      setMessage(error instanceof Error ? error.message : String(error));
      return null;
    });
    groundPaintViewPromises.set(layer, pending);
  }
  return pending;
}

function rebuildGroundPaintLayers(): void {
  paintBuildToken++;
  for (const view of groundPaintViews.values()) {
    view.mesh.removeFromParent();
    view.mesh.geometry.dispose();
    (view.mesh.material as THREE.Material).dispose();
    view.alphaMap.dispose();
    view.map.dispose();
  }
  groundPaintViews.clear();
  groundPaintViewPromises.clear();
  const layers = sceneData.groundLayers ?? [];
  for (const layer of layers) void ensureGroundPaintView(layer).then((view) => {
    if (view && view.data === activePaintLayer) renderAssetList();
  });
}

function buildPlot(size: number): void {
  paintBuildToken++;
  for (const view of groundPaintViews.values()) {
    view.mesh.removeFromParent();
    view.mesh.geometry.dispose();
    (view.mesh.material as THREE.Material).dispose();
    view.alphaMap.dispose();
    view.map.dispose();
  }
  groundPaintViews.clear();
  groundPaintViewPromises.clear();
  plot.clear();
  ground = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshLambertMaterial({ color: 0xe8ede8, side: THREE.DoubleSide }));
  ground.rotation.x = -Math.PI / 2;
  ground.name = '空白地块';
  plot.add(ground);
  const grid = new THREE.GridHelper(size, Math.max(8, Math.round(size / 8)), 0x83a69a, 0xc1d5cc);
  (grid.material as THREE.Material).transparent = true;
  (grid.material as THREE.Material).opacity = 0.58;
  (grid.material as THREE.Material).depthWrite = false;
  grid.renderOrder = 8;
  grid.position.y = 0.015;
  plot.add(grid);
  const border = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.PlaneGeometry(size, size)),
    new THREE.LineBasicMaterial({ color: 0x438f7b, transparent: true, opacity: 0.8 }),
  );
  border.rotation.x = -Math.PI / 2;
  border.position.y = 0.035;
  plot.add(border);
  rebuildGroundPaintLayers();
}

buildPlot(sceneData.plotSize);
const brushRingGeometry = new THREE.BufferGeometry();
const brushRingPoints = Array.from({ length: 65 }, (_, index) => {
  const angle = index / 64 * Math.PI * 2;
  return new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
});
brushRingGeometry.setFromPoints(brushRingPoints);
const brushRing = new THREE.Line(brushRingGeometry, new THREE.LineBasicMaterial({ color: 0x176d53, depthTest: false, transparent: true, opacity: 0.9 }));
brushRing.renderOrder = 20;
brushRing.visible = false;
scene.add(brushRing);
brushRing.scale.setScalar(brushRadius);

function updateBrushRing(): void {
  brushRing.scale.setScalar(brushRadius);
}

function setPaintMode(texture: string | null): void {
  finishPlacement();
  activePaintTexture = texture;
  paintingGround = Boolean(texture);
  paintingPointerDown = false;
  activeGroundStroke = null;
  activePaintLayer = null;
  brushRing.visible = false;
  controls.enabled = true;
  controls.mouseButtons.LEFT = paintingGround ? null : defaultRotateMouseButton;
  renderer.domElement.style.cursor = paintingGround ? 'crosshair' : 'grab';
  $<HTMLButtonElement>('#cancel-placement').hidden = !paintingGround;
  $<HTMLElement>('#ground-paint-settings').hidden = !paintingGround;
  setMessage(paintingGround ? '拖动绘制纹理 · Esc结束' : '选择资源放置');
  renderAssetList();
}

function paintLayerForStroke(): GroundPaintLayer | null {
  if (!activePaintTexture) return null;
  const tileSize = Number(groundTextureTileSizeSelect.value);
  let layer = (sceneData.groundLayers ?? []).find((item) => item.texture === activePaintTexture && item.tileSize === tileSize);
  if (!layer) {
    layer = { texture: activePaintTexture, tileSize, strokes: [] };
    (sceneData.groundLayers ??= []).push(layer);
  }
  return layer;
}

function addPointToStroke(point: [number, number]): void {
  const stroke = activeGroundStroke;
  const layer = activePaintLayer;
  if (!stroke || !layer) return;
  const previous = stroke.points[stroke.points.length - 1];
  if (previous && Math.hypot(point[0] - previous[0], point[1] - previous[1]) < Math.max(0.6, stroke.radius * 0.12)) return;
  stroke.points.push(point);
  const view = groundPaintViews.get(layer);
  if (view) {
    const from = paintPointToCanvas(previous ?? point, sceneData.plotSize);
    const to = paintPointToCanvas(point, sceneData.plotSize);
    drawPaintSegment(view.context, from, to, stroke.radius / sceneData.plotSize * groundPaintCanvasSize);
    view.alphaMap.needsUpdate = true;
  }
}

async function startGroundStroke(point: [number, number]): Promise<void> {
  const layer = paintLayerForStroke();
  if (!layer) return;
  activePaintLayer = layer;
  const stroke: GroundPaintStroke = { radius: brushRadius, points: [point] };
  layer.strokes.push(stroke);
  activeGroundStroke = stroke;
  const view = await ensureGroundPaintView(layer);
  if (!view || activeGroundStroke !== stroke) return;
  const canvasPoint = paintPointToCanvas(point, sceneData.plotSize);
  drawPaintDab(view.context, canvasPoint, stroke.radius / sceneData.plotSize * groundPaintCanvasSize);
  view.alphaMap.needsUpdate = true;
}

function finishGroundStroke(): void {
  if (!activeGroundStroke) return;
  activeGroundStroke = null;
  activePaintLayer = null;
  markDirty();
}

const cameraDistance = Math.max(95, sceneData.plotSize * 0.83);
camera.position.set(cameraDistance, cameraDistance * 0.72, cameraDistance);
controls.target.set(0, 0, 0);
controls.update();

const templateCache = new Map<string, Promise<THREE.Group>>();
const placed = new Map<string, PlacedObject>();
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const normalMatrix = new THREE.Matrix3();
const up = new THREE.Vector3(0, 1, 0);
let assetGroups: AssetGroup[] = [];
let groundTextures: GroundTexture[] = [];
let resourceMeta: Record<string, ResourceMeta> = {};
const assetGroupByFile = new Map<string, AssetGroup>();
let assetCategory: ResourceCategory | 'all' = 'other';
let openAssetGroup: AssetGroup | null = null;
let collapsedCctFiles = new Set<string>();
let assetGroupFilesReady = false;
let groupSearchReturn = '';
let groupListScrollTop = 0;
let editingAssetId: string | null = null;
let pendingAsset = '';
let placementRequest = 0;
let placingAsset = '';
let movingId: string | null = null;
let movingQuaternion: THREE.Quaternion | null = null;
let movingScale: THREE.Vector3 | null = null;
let placementAngle = 0;
const panKeys = new Set<string>();
const panClock = new THREE.Clock();
let placementPointerStart: { x: number; y: number } | null = null;
let placementPointerDragged = false;
let ghost: THREE.Group | null = null;
let selectedId: string | null = null;
let selectionOutline: THREE.BoxHelper | THREE.Box3Helper | null = null;
let hover: HoverPoint | null = null;
let selectedSurfaceIndex = 0;
let dirty = false;
let changeVersion = 0;
let saving = false;
let persisted = Boolean(stored);

function setMessage(message: string): void {
  if (hint?.isConnected) hint.textContent = message;
}
function updateSaveButton(): void {
  $<HTMLButtonElement>('#save-scene').disabled = saving || (Boolean(baseScene) && !baseTerrain) || (persisted && !dirty);
}
function markDirty(): void {
  dirty = true;
  changeVersion++;
  updateSaveButton();
}
if (projectLoadError) setMessage(projectLoadError);

async function templateFor(asset: string): Promise<THREE.Group> {
  let pending = templateCache.get(asset);
  if (!pending) {
    pending = loadSpecialObjectPreview(asset).then(({ group }) => {
      const bounds = new THREE.Box3().setFromObject(group);
      if (bounds.isEmpty()) throw new Error(`资源没有可显示的网格：${asset}`);
      const center = bounds.getCenter(new THREE.Vector3());
      const normalized = new THREE.Group();
      group.position.set(-center.x, -bounds.min.y, -center.z);
      normalized.add(group);
      normalized.updateMatrixWorld(true);
      return normalized;
    });
    templateCache.set(asset, pending);
    pending.catch(() => templateCache.delete(asset));
  }
  return pending;
}

function placeholder(): THREE.Group {
  const group = new THREE.Group();
  const box = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial({ color: 0xc57462, wireframe: true }));
  box.position.y = 1;
  group.add(box);
  return group;
}

async function displayRoot(asset: string): Promise<THREE.Group> {
  const root = new THREE.Group();
  root.add((await templateFor(asset)).clone(true));
  return root;
}

function updateRecord(record: PlacedObject): void {
  const { root, data } = record;
  data.position = [root.position.x, root.position.y, root.position.z];
  data.rotationY = root.rotation.y;
  data.scale = root.scale.x;
}

function assetCategoryOf(entry: AssetGroup): ResourceCategory { return resourceMeta[entry.id]?.category ?? 'other'; }
function assetDisplayName(entry: AssetGroup): string { return resourceMeta[entry.id]?.label || entry.label; }
function assetSecondaryText(entry: AssetGroup): string {
  return `${resourceMeta[entry.id]?.label ? `${entry.label} · ` : ''}${categoryName(assetCategoryOf(entry))} · ${entry.files.length} 个子资源`;
}
function matchesAssetQuery(entry: AssetGroup, query: string): boolean {
  return assetDisplayName(entry).toLowerCase().includes(query) || entry.label.toLowerCase().includes(query)
    || entry.files.some((file) => file.toLowerCase().includes(query));
}
function placedDisplayName(asset: string): string {
  const filename = asset.split('/').pop() ?? asset;
  const group = assetGroupByFile.get(asset);
  const label = group ? resourceMeta[group.id]?.label : '';
  return label ? `${label} · ${filename}` : filename;
}

function sameNamedCctForSit(files: string[]): Map<string, string> {
  const cctByName = new Map(files.filter((file) => /\.cct$/i.test(file))
    .map((file) => [(file.split('/').pop() ?? file).replace(/\.cct$/i, '').toLowerCase(), file]));
  return new Map(files.filter((file) => /\.sit$/i.test(file)).flatMap((file) => {
    const name = (file.split('/').pop() ?? file).replace(/\.sit$/i, '').toLowerCase();
    const cct = cctByName.get(name);
    return cct ? [[file, cct] as const] : [];
  }));
}

async function redundantCctsForGroup(files: string[]): Promise<Set<string>> {
  const redundant = new Set<string>();
  const pairs = [...sameNamedCctForSit(files)];
  for (let start = 0; start < pairs.length; start += 12) {
    await Promise.all(pairs.slice(start, start + 12).map(async ([sit, cct]) => {
      try {
        const response = await fetch(`/model-assets/${sit}`);
        if (!response.ok) return;
        const xml = new DOMParser().parseFromString(await response.text(), 'application/xml');
        if (xml.querySelector('parsererror')) return;
        const bricks = [...xml.querySelectorAll('Brick')];
        if (bricks.length !== 1) return;
        const model = bricks[0].querySelector('Model')?.textContent?.trim() ?? '';
        const referencePath = model.replace(/^\$\(res\)[\\/]/i, '').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
        if (referencePath === cct.toLowerCase()) redundant.add(cct);
      } catch { /* If the SIT cannot be inspected, leave both entries available. */ }
    }));
  }
  return redundant;
}

const childThumbnailUrls = new Map<string, Promise<string | null>>();
let thumbnailRenderQueue: Promise<void> = Promise.resolve();
async function childThumbnailUrl(asset: string): Promise<string | null> {
  let pending = childThumbnailUrls.get(asset);
  if (!pending) {
    pending = (async () => {
      const template = await templateFor(asset);
      const render = async (): Promise<Blob | null> => {
        const preview = template.clone(true);
        const bounds = new THREE.Box3().setFromObject(preview);
        if (bounds.isEmpty()) return null;
        const center = bounds.getCenter(new THREE.Vector3());
        const sphere = bounds.getBoundingSphere(new THREE.Sphere());
        preview.position.sub(center);
        preview.updateMatrixWorld(true);
        const direction = new THREE.Vector3(1.5, 1.15, 1.7).normalize();
        const distance = Math.max(1, sphere.radius / Math.sin(THREE.MathUtils.degToRad(thumbnailCamera.fov / 2)) * 1.12);
        thumbnailCamera.position.copy(direction.multiplyScalar(distance));
        thumbnailCamera.near = Math.max(0.01, sphere.radius / 1000);
        thumbnailCamera.far = Math.max(100, distance + sphere.radius * 3);
        thumbnailCamera.lookAt(0, 0, 0);
        thumbnailCamera.updateProjectionMatrix();
        thumbnailScene.add(preview);
        thumbnailRenderer.render(thumbnailScene, thumbnailCamera);
        thumbnailScene.remove(preview);
        return new Promise<Blob | null>((resolve) => thumbnailRenderer.domElement.toBlob(resolve, 'image/png'));
      };
      const renderTask = thumbnailRenderQueue.then(render, render);
      thumbnailRenderQueue = renderTask.then(() => undefined, () => undefined);
      const blob = await renderTask;
      return blob ? URL.createObjectURL(blob) : null;
    })().catch(() => null);
    childThumbnailUrls.set(asset, pending);
  }
  return pending;
}

const childThumbnailObserver = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    const image = entry.target as HTMLImageElement;
    childThumbnailObserver.unobserve(image);
    const asset = image.dataset.previewAsset;
    if (!asset) continue;
    void childThumbnailUrl(asset).then((url) => {
      if (!image.isConnected) return;
      if (url) image.src = url;
      else {
        image.hidden = true;
        image.parentElement?.classList.add('has-no-preview');
      }
    });
  }
}, { root: $<HTMLElement>('#asset-list'), rootMargin: '80px' });

async function groundTextureThumbnailUrl(asset: string): Promise<string | null> {
  let pending = groundTexturePreviewUrls.get(asset);
  if (!pending) {
    pending = (async () => {
      const texture = await groundTextureLoader.loadAsync(`/model-assets/${asset}`);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.repeat.set(2, 2);
      texture.needsUpdate = true;
      const material = new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide });
      const preview = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
      const render = async (): Promise<Blob | null> => {
        thumbnailCamera.position.set(0, 0, 3);
        thumbnailCamera.near = 0.1;
        thumbnailCamera.far = 10;
        thumbnailCamera.lookAt(0, 0, 0);
        thumbnailCamera.updateProjectionMatrix();
        thumbnailScene.add(preview);
        thumbnailRenderer.render(thumbnailScene, thumbnailCamera);
        thumbnailScene.remove(preview);
        return new Promise((resolve) => thumbnailRenderer.domElement.toBlob(resolve, 'image/png'));
      };
      try {
        const task = thumbnailRenderQueue.then(render, render);
        thumbnailRenderQueue = task.then(() => undefined, () => undefined);
        const blob = await task;
        return blob ? URL.createObjectURL(blob) : null;
      } finally {
        preview.geometry.dispose();
        material.dispose();
        texture.dispose();
      }
    })().catch(() => null);
    groundTexturePreviewUrls.set(asset, pending);
  }
  return pending;
}

const groundTextureThumbnailObserver = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    const image = entry.target as HTMLImageElement;
    groundTextureThumbnailObserver.unobserve(image);
    const asset = image.dataset.previewGround;
    if (!asset) continue;
    void groundTextureThumbnailUrl(asset).then((url) => {
      if (!image.isConnected) return;
      if (url) image.src = url;
      else image.hidden = true;
    });
  }
}, { root: $<HTMLElement>('#asset-list'), rootMargin: '80px' });

function renderPlacementList(): void {
  const nativeEntries = [...nativeEdits.values()].filter((edit) => nativeHandles.has(edit.id));
  if (selectedId && nativeHandles.has(selectedId) && !nativeEntries.some((edit) => edit.id === selectedId)) {
    nativeEntries.unshift(nativeEditFor(selectedId));
  }
  $<HTMLElement>('#placement-count').textContent = String(placed.size + nativeEntries.length);
  const list = $<HTMLElement>('#placement-list');
  list.innerHTML = placed.size || nativeEntries.length ? [...placed.values()].map(({ data }) => `
    <button type="button" class="editor-placement${data.id === selectedId ? ' is-selected' : ''}" data-placement="${escapeHtml(data.id)}">
      <span title="${escapeHtml(data.asset)}">${data.parentId ? '↳ ' : ''}${escapeHtml(placedDisplayName(data.asset))}</span>
      <small>${data.parentId ? '建筑上层' : '地块'}</small>
    </button>`).join('') + nativeEntries.map((edit) => `
    <button type="button" class="editor-placement${edit.id === selectedId ? ' is-selected' : ''}${edit.hidden ? ' is-hidden' : ''}" data-placement="${escapeHtml(edit.id)}">
      <span title="${escapeHtml(nativeHandles.get(edit.id)?.reference ?? edit.id)}">${escapeHtml(nativeObjectName(edit.id))}</span>
      <small>${edit.hidden ? '已删除 · 点击恢复' : '原场景物件'}</small>
    </button>`).join('') : '<p class="editor-empty">场景还是空的</p>';
}

function nativeObjectName(id: string): string {
  return (nativeHandles.get(id)?.reference.split('/').pop() ?? id).replace(/\.[^.]+$/, '');
}

function nativeEditFor(id: string): NativeSceneObjectEdit {
  const existing = nativeEdits.get(id);
  if (existing) return { ...existing, position: [...existing.position] as [number, number, number] };
  const handle = nativeHandles.get(id)!;
  const pose = nativeSceneObjectPose(handle.baseMatrix);
  return { id, position: pose.position.toArray() as [number, number, number],
    rotationY: pose.rotationY, scale: pose.scale, hidden: false };
}

function nativeObjectBounds(handle: NativeSceneObjectHandle): THREE.Box3 {
  const bounds = new THREE.Box3();
  for (const { mesh, index } of handle.parts) {
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    if (!mesh.geometry.boundingBox) continue;
    const matrix = new THREE.Matrix4();
    mesh.getMatrixAt(index, matrix);
    mesh.updateWorldMatrix(true, false);
    bounds.union(mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld.clone().multiply(matrix)));
  }
  return bounds;
}

function worldYaw(root: THREE.Object3D): number {
  return new THREE.Euler().setFromQuaternion(root.getWorldQuaternion(new THREE.Quaternion()), 'YXZ').y;
}

function renderSelection(): void {
  if (selectionOutline) {
    scene.remove(selectionOutline);
    selectionOutline.geometry.dispose();
    (selectionOutline.material as THREE.Material).dispose();
    selectionOutline = null;
  }
  const record = selectedId ? placed.get(selectedId) : undefined;
  if (record) {
    selectionOutline = new THREE.BoxHelper(record.root, 0xc57462);
    scene.add(selectionOutline);
  } else if (selectedId && nativeHandles.has(selectedId)) {
    const bounds = nativeObjectBounds(nativeHandles.get(selectedId)!);
    if (!bounds.isEmpty()) {
      selectionOutline = new THREE.Box3Helper(bounds, 0xc57462);
      scene.add(selectionOutline);
    }
  }
  renderPlacementList();
}

function renderAssetList(): void {
  const query = $<HTMLInputElement>('#asset-search').value.trim().toLowerCase();
  const list = $<HTMLElement>('#asset-list');
  const breadcrumb = $<HTMLElement>('#asset-breadcrumb');
  if (openAssetGroup) {
    const entry = openAssetGroup;
    const sortedFiles = [...entry.files].sort((a, b) => {
      const preferred = (file: string): number => /\.(?:sit|ort)$/i.test(file) ? 0 : /\.cty$/i.test(file) ? 1 : 2;
      return preferred(a) - preferred(b) || a.localeCompare(b, undefined, { numeric: true });
    });
    breadcrumb.hidden = false;
    breadcrumb.innerHTML = `<button type="button" data-back-resources aria-label="返回资源大类">←</button><span title="${escapeHtml(entry.label)}">${escapeHtml(assetDisplayName(entry))}</span>`;
    if (!assetGroupFilesReady) {
      $<HTMLElement>('#asset-count').textContent = '正在整理…';
      list.innerHTML = '<p class="editor-empty">正在合并重复模型…</p>';
      return;
    }
    const files = sortedFiles.filter((file) => !collapsedCctFiles.has(file) && file.toLowerCase().includes(query));
    $<HTMLElement>('#asset-count').textContent = `${files.length} 个子资源`;
    list.innerHTML = files.map((file) => {
      const filename = file.split('/').pop() ?? file;
      return `<div class="editor-child" role="listitem"><button type="button" class="editor-child-select${file === placingAsset || file === pendingAsset ? ' is-selected' : ''}" data-place-asset="${escapeHtml(file)}" title="${escapeHtml(file)}"><span class="editor-child-thumb"><img data-preview-asset="${escapeHtml(file)}" alt="" /><span class="editor-child-thumb-empty">无预览</span></span><span class="editor-child-name">${escapeHtml(filename)}</span></button></div>`;
    }).join('') || '<p class="editor-empty">没有匹配的子资源</p>';
    list.querySelectorAll<HTMLImageElement>('[data-preview-asset]').forEach((image) => childThumbnailObserver.observe(image));
    return;
  }
  breadcrumb.hidden = true;
  const matches = assetGroups.filter((entry) => (query || assetCategory === 'all' || assetCategoryOf(entry) === assetCategory)
    && matchesAssetQuery(entry, query));
  const textureMatches = groundTextures.filter((entry) => !baseScene && (assetCategory === 'ground' || assetCategory === 'all')
    && `${entry.label} ${entry.asset} ${entry.kind}`.toLowerCase().includes(query));
  $<HTMLElement>('#asset-count').textContent = `${matches.length + textureMatches.length} 类`;
  const textureCards = `${textureMatches.map((entry) => `
    <div class="editor-ground-texture" role="listitem">
      <button type="button" class="editor-ground-texture-select${activePaintTexture === entry.asset ? ' is-selected' : ''}" data-ground-texture="${escapeHtml(entry.asset)}" title="选择笔刷 ${escapeHtml(entry.label)}">
        <span class="editor-ground-texture-thumb"><img data-preview-ground="${escapeHtml(entry.asset)}" alt="" /></span>
        <span class="editor-ground-texture-copy"><strong>${escapeHtml(entry.label)}</strong><small>${entry.kind} · 点击后拖动绘制</small></span>
      </button>
    </div>`).join('')}`;
  list.innerHTML = `${textureCards}${matches.map((entry) => `
    <div class="editor-asset" role="listitem">
      <button type="button" class="editor-asset-select" data-asset="${escapeHtml(entry.id)}" title="${escapeHtml(entry.label)}">
        <span class="editor-asset-glyph">${categoryIcon(assetCategoryOf(entry))}</span>
        <span class="editor-asset-copy"><strong>${escapeHtml(assetDisplayName(entry))}</strong><small>${escapeHtml(assetSecondaryText(entry))}</small></span>
      </button>
      <button type="button" class="editor-asset-edit" data-edit-asset="${escapeHtml(entry.id)}" aria-label="编辑 ${escapeHtml(entry.label)}" title="编辑资源">${editIcon}</button>
    </div>`).join('')}${textureCards || matches.length ? '' : '<p class="editor-empty">此分类暂无资源，可搜索并重新分类</p>'}`;
  list.querySelectorAll<HTMLImageElement>('[data-preview-ground]').forEach((image) => groundTextureThumbnailObserver.observe(image));
}

function updateAssetNameInPlace(entry: AssetGroup): void {
  if (openAssetGroup?.id === entry.id) {
    $<HTMLElement>('#asset-breadcrumb > span').textContent = assetDisplayName(entry);
    return;
  }
  const button = [...document.querySelectorAll<HTMLButtonElement>('#asset-list [data-asset]')]
    .find((item) => item.dataset.asset === entry.id);
  const copy = button?.querySelector<HTMLElement>('.editor-asset-copy');
  if (!copy) return;
  copy.querySelector('strong')!.textContent = assetDisplayName(entry);
  copy.querySelector('small')!.textContent = assetSecondaryText(entry);
}

function selectAsset(entry: AssetGroup): void {
  const list = $<HTMLElement>('#asset-list');
  groupListScrollTop = list.scrollTop;
  groupSearchReturn = $<HTMLInputElement>('#asset-search').value;
  openAssetGroup = entry;
  collapsedCctFiles = new Set();
  assetGroupFilesReady = false;
  $<HTMLInputElement>('#asset-search').value = '';
  $<HTMLInputElement>('#asset-search').placeholder = '搜索子资源文件';
  list.scrollTop = 0;
  renderAssetList();
  void redundantCctsForGroup(entry.files).then((duplicates) => {
    if (openAssetGroup?.id !== entry.id) return;
    collapsedCctFiles = duplicates;
    assetGroupFilesReady = true;
    renderAssetList();
  });
}

function backToAssetGroups(): void {
  openAssetGroup = null;
  assetGroupFilesReady = false;
  $<HTMLInputElement>('#asset-search').value = groupSearchReturn;
  $<HTMLInputElement>('#asset-search').placeholder = '搜索资源名称';
  const list = $<HTMLElement>('#asset-list');
  renderAssetList();
  list.scrollTop = groupListScrollTop;
}

function finishPlacement(): void {
  if (movingId && nativeHandles.has(movingId)) {
    applyNativeSceneObjectEdit(nativeHandles.get(movingId)!, nativeEdits.get(movingId));
  }
  placementRequest++;
  pendingAsset = '';
  placingAsset = '';
  movingId = null;
  movingQuaternion = null;
  movingScale = null;
  paintingGround = false;
  paintingPointerDown = false;
  activeGroundStroke = null;
  activePaintLayer = null;
  brushRing.visible = false;
  controls.enabled = true;
  controls.mouseButtons.LEFT = defaultRotateMouseButton;
  $<HTMLElement>('#ground-paint-settings').hidden = true;
  if (ghost) scene.remove(ghost);
  ghost = null;
  hover = null;
  controls.enabled = true;
  renderer.domElement.style.cursor = 'grab';
  $<HTMLButtonElement>('#cancel-placement').hidden = true;
  setMessage('选择资源放置');
  renderAssetList();
}

async function startPlacement(asset: string): Promise<void> {
  if (!asset) return;
  finishPlacement();
  const request = placementRequest;
  pendingAsset = asset;
  renderAssetList();
  setMessage(`正在读取 ${asset.split('/').pop()}…`);
  try {
    const preview = await displayRoot(asset);
    if (request !== placementRequest) return;
    if (ghost) scene.remove(ghost);
    ghost = preview;
    preview.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const material = child.material as THREE.Material | THREE.Material[];
      const transparent = (source: THREE.Material): THREE.Material => {
        const copy = source.clone();
        copy.transparent = true;
        copy.opacity = 0.58;
        copy.depthWrite = false;
        return copy;
      };
      child.material = Array.isArray(material) ? material.map(transparent) : transparent(material);
    });
    ghost.visible = false;
    scene.add(ghost);
    placingAsset = asset;
    pendingAsset = '';
    controls.enabled = true;
    renderer.domElement.style.cursor = 'crosshair';
    $<HTMLButtonElement>('#cancel-placement').hidden = false;
    renderAssetList();
    setMessage('左键放置 · 拖动旋转 · 滚轮缩放 · WASD移动');
  } catch (error) {
    if (request !== placementRequest) return;
    pendingAsset = '';
    renderAssetList();
    setMessage(error instanceof Error ? error.message : String(error));
  }
}

function pointerFromEvent(event: PointerEvent): void {
  const bounds = renderer.domElement.getBoundingClientRect();
  pointer.set((event.clientX - bounds.left) / bounds.width * 2 - 1,
    -((event.clientY - bounds.top) / bounds.height * 2 - 1));
  raycaster.setFromCamera(pointer, camera);
}

function placementIdOf(object: THREE.Object3D): string | null {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) {
    if (typeof node.userData.placementId === 'string') return node.userData.placementId;
  }
  return null;
}

function pickedObjectId(hit: THREE.Intersection): string | null {
  const customId = placementIdOf(hit.object);
  if (customId) return customId;
  if (hit.object instanceof THREE.InstancedMesh && hit.instanceId !== undefined) {
    const ids = hit.object.userData.sceneObjectIds as string[] | undefined;
    return ids?.[hit.instanceId] ?? null;
  }
  return null;
}

function selectableRoots(): THREE.Object3D[] {
  return [...placed.values()].map((record) => record.root).concat(baseObjectsRoot ? [baseObjectsRoot] : []);
}

function nativeGhost(handle: NativeSceneObjectHandle): THREE.Group {
  const root = new THREE.Group();
  const reflection = new THREE.Matrix4().makeScale(-1, 1, 1);
  const parentWorld = reflection.clone().multiply(handle.baseMatrix).multiply(reflection);
  const inverseParent = parentWorld.clone().invert();
  for (const part of handle.parts) {
    const mesh = new THREE.Mesh(part.mesh.geometry, part.mesh.material);
    mesh.matrix.copy(inverseParent.clone().multiply(reflection).multiply(part.baseMatrix));
    mesh.matrixAutoUpdate = false;
    root.add(mesh);
  }
  return root;
}

function surfacesAt(x: number, z: number): Surface[] {
  const vertical = new THREE.Raycaster(new THREE.Vector3(x, 5000, z), new THREE.Vector3(0, -1, 0), 0, 10000);
  const hits = vertical.intersectObjects(surfaceTargetRoots(), true);
  const surfaces: Surface[] = [];
  for (const hit of hits) {
    if (!hit.face) continue;
    normalMatrix.getNormalMatrix(hit.object.matrixWorld);
    const normal = hit.face.normal.clone().applyMatrix3(normalMatrix).normalize();
    if (normal.dot(up) < 0.65) continue;
    const parentId = placementIdOf(hit.object);
    if (!parentId && !baseObjectsRoot) continue;
    if (surfaces.some((surface) => surface.parentId === parentId && Math.abs(surface.y - hit.point.y) < 0.2)) continue;
    const name = parentId
      ? placed.get(parentId)?.data.asset.split('/').pop()?.replace(/\.[^.]+$/, '') ?? '建筑'
      : '原场景物件';
    surfaces.push({ y: hit.point.y, parentId, label: `${name} · Y ${hit.point.y.toFixed(1)}` });
  }
  surfaces.sort((a, b) => b.y - a.y);
  const groundY = baseHeightAt?.(x, z) ?? 0;
  surfaces.push({ y: groundY, parentId: null, label: `地面 · Y ${groundY.toFixed(1)}` });
  return surfaces;
}

function surfaceTargetRoots(): THREE.Object3D[] {
  if (!movingId) return [...placed.values()].map((record) => record.root).concat(baseObjectsRoot ? [baseObjectsRoot] : []);
  const excluded = new Set([movingId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const record of placed.values()) {
      if (record.data.parentId && excluded.has(record.data.parentId) && !excluded.has(record.data.id)) {
        excluded.add(record.data.id);
        changed = true;
      }
    }
  }
  return [...placed.values()].filter((record) => !excluded.has(record.data.id)).map((record) => record.root)
    .concat(baseObjectsRoot ? [baseObjectsRoot] : []);
}

function renderSurfaceChoices(): void {
  const surfaces = hover?.surfaces ?? [{ y: 0, parentId: null, label: '地面 · Y 0' }];
  selectedSurfaceIndex = Math.min(selectedSurfaceIndex, surfaces.length - 1);
  const signature = surfaces.map((surface) => `${surface.parentId ?? 'ground'}:${surface.y.toFixed(1)}`).join('|');
  if (surfaceLevelSelect.dataset.signature !== signature) {
    surfaceLevelSelect.innerHTML = surfaces.map((surface, index) => `<option value="${index}">${escapeHtml(surface.label)}</option>`).join('');
    surfaceLevelSelect.dataset.signature = signature;
  }
  surfaceLevelSelect.value = String(selectedSurfaceIndex);
  surfaceLevelSelect.disabled = surfaceModeSelect.value !== 'surface';
}

function currentSurface(): Surface {
  if (surfaceModeSelect.value === 'surface') return hover?.surfaces[selectedSurfaceIndex] ?? { y: 0, parentId: null, label: '地面' };
  if (surfaceModeSelect.value === 'free') return { y: Number(freeHeightInput.value) || 0, parentId: null, label: '自由高度' };
  return { y: hover && baseHeightAt ? baseHeightAt(hover.x, hover.z) ?? 0 : 0, parentId: null, label: '地面' };
}

function groundHit(): THREE.Intersection | undefined {
  return baseTerrain ? raycaster.intersectObject(baseTerrain.group, true)[0] : raycaster.intersectObject(ground, false)[0];
}

function updateGhost(): void {
  if (!ghost || !hover) return;
  const surface = currentSurface();
  ghost.position.set(hover.x, surface.y, hover.z);
  if (movingId && movingQuaternion && movingScale) {
    ghost.quaternion.copy(movingQuaternion);
    ghost.scale.copy(movingScale);
  } else {
    ghost.rotation.y = THREE.MathUtils.degToRad(placementAngle);
  }
  ghost.visible = true;
  $<HTMLElement>('#pointer-coordinates').textContent = `X ${hover.x.toFixed(1)} · Y ${surface.y.toFixed(1)} · Z ${hover.z.toFixed(1)}`;
}

function updateHover(event: PointerEvent): void {
  pointerFromEvent(event);
  if (paintingGround) {
    const hit = groundHit();
    if (!hit) {
      hover = null;
      brushRing.visible = false;
      return;
    }
    const half = sceneData.plotSize / 2;
    const x = THREE.MathUtils.clamp(hit.point.x, -half, half);
    const z = THREE.MathUtils.clamp(hit.point.z, -half, half);
    hover = { x, z, surfaces: [{ y: 0, parentId: null, label: '地面' }] };
    brushRing.position.set(x, 0.04, z);
    brushRing.visible = true;
    $<HTMLElement>('#pointer-coordinates').textContent = `X ${x.toFixed(1)} · Y 0 · Z ${z.toFixed(1)}`;
    if (paintingPointerDown) addPointToStroke([x, z]);
    return;
  }
  if (surfaceModeSelect.value === 'surface') {
    const placedRoots = surfaceTargetRoots();
    const objectHits = raycaster.intersectObjects(placedRoots, true);
    const topHit = objectHits.find((hit) => {
      if (!hit.face) return false;
      normalMatrix.getNormalMatrix(hit.object.matrixWorld);
      return hit.face.normal.clone().applyMatrix3(normalMatrix).normalize().dot(up) >= 0.65;
    });
    if (topHit) {
      let x = topHit.point.x;
      let z = topHit.point.z;
      let surfaces = surfacesAt(x, z);
      selectedSurfaceIndex = Math.min(selectedSurfaceIndex, surfaces.length - 1);
      const targetY = surfaces[selectedSurfaceIndex]?.y ?? topHit.point.y;
      const targetPlane = new THREE.Plane(up, -targetY);
      const projected = new THREE.Vector3();
      if (raycaster.ray.intersectPlane(targetPlane, projected)) {
        x = projected.x;
        z = projected.z;
        surfaces = surfacesAt(x, z);
        selectedSurfaceIndex = Math.min(selectedSurfaceIndex, surfaces.length - 1);
      }
      hover = { x, z, surfaces };
      renderSurfaceChoices();
      updateGhost();
      return;
    }
    if (objectHits.length) {
      hover = null;
      if (ghost) ghost.visible = false;
      return;
    }
  }
  const hit = groundHit();
  if (!hit) {
    hover = null;
    if (ghost) ghost.visible = false;
    return;
  }
  const half = sceneData.plotSize / 2;
  const snap = (value: number): number => baseTerrain ? Math.round(value) : Math.max(-half, Math.min(half, Math.round(value)));
  const x = snap(hit.point.x);
  const z = snap(hit.point.z);
  hover = { x, z, surfaces: surfacesAt(x, z) };
  renderSurfaceChoices();
  updateGhost();
}

async function placeAtHover(): Promise<void> {
  if (!placingAsset || !hover || !ghost?.visible) return;
  const asset = placingAsset;
  const { x, z } = hover;
  const surface = currentSurface();
  const rotationY = THREE.MathUtils.degToRad(placementAngle);
  try {
    const root = await displayRoot(asset);
    const data: CustomScenePlacement = {
      id: crypto.randomUUID(), asset, parentId: surface.parentId,
      position: [x, surface.y, z],
      rotationY, scale: 1,
    };
    root.userData.placementId = data.id;
    scene.add(root);
    root.position.set(...data.position);
    root.rotation.y = data.rotationY;
    if (surface.parentId) placed.get(surface.parentId)?.root.attach(root);
    updateRecord({ root, data });
    placed.set(data.id, { root, data });
    markDirty();
    selectedId = data.id;
    renderSelection();
    setMessage(`已放置${asset.split('/').pop()}`);
  } catch (error) {
    setMessage(error instanceof Error ? error.message : String(error));
  }
}

function beginMoveSelected(): void {
  const id = selectedId;
  const record = id ? placed.get(id) : undefined;
  const native = id ? nativeHandles.get(id) : undefined;
  if (previewMode || (!record && !native) || placingAsset || movingId) return;
  record?.root.updateWorldMatrix(true, false);
  movingId = id;
  const nativePose = native ? nativeSceneObjectPose(native.baseMatrix, nativeEdits.get(id!)) : null;
  movingQuaternion = nativePose?.quaternion ?? record!.root.getWorldQuaternion(new THREE.Quaternion());
  movingScale = nativePose ? new THREE.Vector3(nativePose.scale, nativePose.scale, nativePose.scale)
    : record!.root.getWorldScale(new THREE.Vector3());
  const preview = native ? nativeGhost(native) : record!.root.clone(true);
  preview.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const source = child.material as THREE.Material | THREE.Material[];
    const ghostMaterial = (material: THREE.Material): THREE.Material => {
      const copy = material.clone();
      copy.transparent = true;
      copy.opacity = 0.58;
      copy.depthWrite = false;
      return copy;
    };
    child.material = Array.isArray(source) ? source.map(ghostMaterial) : ghostMaterial(source);
  });
  ghost = preview;
  ghost.visible = false;
  scene.add(ghost);
  if (native) applyNativeSceneObjectEdit(native, { ...nativeEditFor(id!), hidden: true });
  controls.enabled = true;
  renderer.domElement.style.cursor = 'crosshair';
  $<HTMLButtonElement>('#cancel-placement').hidden = false;
  setMessage('移动物品 · 点击新位置确认 · Esc取消');
}

function moveSelectedToHover(): void {
  const id = movingId;
  const record = id ? placed.get(id) : undefined;
  const native = id ? nativeHandles.get(id) : undefined;
  if ((!record && !native) || !hover || !ghost?.visible || !movingQuaternion || !movingScale) return;
  const surface = currentSurface();
  const { x, z } = hover;
  if (native && id) {
    nativeEdits.set(id, { id, position: [x, surface.y, z],
      rotationY: new THREE.Euler().setFromQuaternion(movingQuaternion, 'YXZ').y,
      scale: movingScale.x, hidden: false });
    markDirty();
    selectedId = id;
    finishPlacement();
    renderSelection();
    setMessage('已移动原场景物件');
    return;
  }
  if (!record) return;
  record.root.removeFromParent();
  scene.add(record.root);
  record.root.position.set(x, surface.y, z);
  record.root.quaternion.copy(movingQuaternion);
  record.root.scale.copy(movingScale);
  if (surface.parentId) {
    const parent = placed.get(surface.parentId)?.root;
    if (parent) parent.attach(record.root);
  }
  record.data.parentId = surface.parentId;
  record.root.updateWorldMatrix(true, true);
  updateRecord(record);
  markDirty();
  selectedId = id;
  finishPlacement();
  renderSelection();
  setMessage('已移动物品');
}

function changeSelectedScale(): void {
  const record = selectedId ? placed.get(selectedId) : undefined;
  const native = selectedId ? nativeHandles.get(selectedId) : undefined;
  if (!record && !native) return;
  const input = $<HTMLInputElement>('#context-placement-scale');
  const scale = Number(input.value);
  if (!Number.isFinite(scale) || scale <= 0 || scale > 20) {
    input.value = (record?.root.scale.x ?? nativeEditFor(selectedId!).scale).toFixed(2);
    setMessage('缩放范围为 0.01 到 20');
    return;
  }
  if (native && selectedId) {
    const edit = nativeEditFor(selectedId);
    edit.scale = scale;
    nativeEdits.set(selectedId, edit);
    applyNativeSceneObjectEdit(native, edit);
    markDirty();
    renderSelection();
    return;
  }
  if (!record) return;
  record.root.scale.setScalar(scale);
  record.root.updateMatrixWorld(true);
  updateRecord(record);
  markDirty();
  if (selectionOutline instanceof THREE.BoxHelper) selectionOutline.update();
  renderPlacementList();
}

function rotateSelected(degrees = 15): void {
  const record = selectedId ? placed.get(selectedId) : undefined;
  const native = selectedId ? nativeHandles.get(selectedId) : undefined;
  if (native && selectedId) {
    const edit = nativeEditFor(selectedId);
    edit.rotationY += THREE.MathUtils.degToRad(degrees);
    nativeEdits.set(selectedId, edit);
    applyNativeSceneObjectEdit(native, edit);
    markDirty();
    renderSelection();
    return;
  }
  if (!record) return;
  record.root.rotation.y += THREE.MathUtils.degToRad(degrees);
  record.root.updateMatrixWorld(true);
  updateRecord(record);
  markDirty();
  if (selectionOutline instanceof THREE.BoxHelper) selectionOutline.update();
}

function hidePlacementMenu(): void {
  $<HTMLElement>('#placement-context-menu').hidden = true;
}

function showPlacementMenu(id: string, x: number, y: number): void {
  const record = placed.get(id);
  const native = nativeHandles.get(id);
  if (!record && !native) return;
  selectedId = id;
  renderSelection();
  $<HTMLElement>('#context-placement-name').textContent = record ? placedDisplayName(record.data.asset) : nativeObjectName(id);
  $<HTMLInputElement>('#context-placement-scale').value = (record?.root.scale.x ?? nativeEditFor(id).scale).toFixed(2);
  const menu = $<HTMLDivElement>('#placement-context-menu');
  menu.hidden = false;
  const bounds = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - bounds.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - bounds.height - 8))}px`;
}

function deleteSelected(): void {
  if (!selectedId) return;
  const native = nativeHandles.get(selectedId);
  if (native) {
    const edit = nativeEditFor(selectedId);
    edit.hidden = true;
    nativeEdits.set(selectedId, edit);
    applyNativeSceneObjectEdit(native, edit);
    selectedId = null;
    hidePlacementMenu();
    renderSelection();
    markDirty();
    setMessage('已删除原场景物件');
    return;
  }
  const descendants = new Set<string>([selectedId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const record of placed.values()) if (record.data.parentId && descendants.has(record.data.parentId) && !descendants.has(record.data.id)) {
      descendants.add(record.data.id);
      changed = true;
    }
  }
  if (descendants.size > 1 && !confirm(`这座建筑上还有 ${descendants.size - 1} 个物件。确定一起删除吗？`)) return;
  for (const id of descendants) {
    const record = placed.get(id);
    record?.root.removeFromParent();
    placed.delete(id);
  }
  selectedId = null;
  hidePlacementMenu();
  renderSelection();
  markDirty();
  setMessage('已删除选中物件');
}

async function save(name?: string): Promise<void> {
  if (saving) return;
  try {
    sceneData.name = customSceneName(name ?? $<HTMLInputElement>('#scene-name').value);
    $<HTMLInputElement>('#scene-name').value = sceneData.name;
    sceneData.updatedAt = new Date().toISOString();
    sceneData.placements = [...placed.values()].map(({ data, root }) => {
      updateRecord({ data, root });
      return { ...data, position: [...data.position] as [number, number, number] };
    });
    if (baseScene) sceneData.nativeObjectEdits = [...nativeEdits.values()];
    const savedVersion = changeVersion;
    saving = true;
    updateSaveButton();
    await saveCustomScene(sceneData);
    persisted = true;
    dirty = changeVersion !== savedVersion;
    $<HTMLInputElement>('#scene-name').disabled = previewMode;
    history.replaceState(null, '', `/map-editor.html?id=${encodeURIComponent(sceneData.id)}`);
    $<HTMLAnchorElement>('#return-to-scene').href = `/?scene=${encodeURIComponent(`custom:${sceneData.id}`)}`;
  } catch (error) {
    setMessage(error instanceof Error ? error.message : String(error));
  } finally {
    saving = false;
    updateSaveButton();
  }
}

async function restorePlacements(): Promise<number> {
  const staged: PlacedObject[] = [];
  let missing = 0;
  for (const data of sceneData.placements) {
    let root: THREE.Group;
    try { root = await displayRoot(data.asset); }
    catch { root = placeholder(); missing++; }
    root.userData.placementId = data.id;
    staged.push({ data, root });
    placed.set(data.id, { data, root });
  }
  for (const record of staged) {
    const parent = record.data.parentId ? placed.get(record.data.parentId)?.root : undefined;
    (parent ?? scene).add(record.root);
    record.root.position.set(...record.data.position);
    record.root.rotation.y = record.data.rotationY;
    record.root.scale.setScalar(record.data.scale);
  }
  renderPlacementList();
  if (missing) setMessage(`${missing} 个资源未能加载，已用红色方框标出；保存数据仍保留原资源路径`);
  return missing;
}

renderer.domElement.addEventListener('pointermove', (event) => {
  if (previewMode || (!placingAsset && !movingId && !paintingGround)) return;
  if (placementPointerStart && Math.hypot(event.clientX - placementPointerStart.x, event.clientY - placementPointerStart.y) > 5) {
    placementPointerDragged = true;
  }
  updateHover(event);
});
renderer.domElement.addEventListener('pointerdown', (event) => {
  if (previewMode || event.button !== 0) return;
  if (paintingGround) {
    event.preventDefault();
    paintingPointerDown = true;
    updateHover(event);
    if (hover) void startGroundStroke([hover.x, hover.z]);
    return;
  }
  if (!placingAsset && !movingId) return;
  placementPointerStart = { x: event.clientX, y: event.clientY };
  placementPointerDragged = false;
});
window.addEventListener('pointerup', (event) => {
  if (paintingPointerDown && event.button === 0) {
    paintingPointerDown = false;
    finishGroundStroke();
  }
  if (event.button !== 0 || !placementPointerStart) return;
  window.setTimeout(() => { placementPointerStart = null; }, 0);
});
renderer.domElement.addEventListener('click', (event) => {
  if (previewMode || paintingGround) return;
  if (movingId) {
    const dragged = placementPointerDragged;
    placementPointerStart = null;
    placementPointerDragged = false;
    if (dragged) return;
    updateHover(event);
    moveSelectedToHover();
    return;
  }
  if (placingAsset) {
    const dragged = placementPointerDragged;
    placementPointerStart = null;
    placementPointerDragged = false;
    if (dragged) return;
    updateHover(event);
    void placeAtHover();
    return;
  }
  pointerFromEvent(event);
  const hits = raycaster.intersectObjects(selectableRoots(), true);
  selectedId = hits.length ? pickedObjectId(hits[0]) : null;
  renderSelection();
});
renderer.domElement.addEventListener('contextmenu', (event) => {
  if (previewMode) return;
  event.preventDefault();
  if (placingAsset || movingId || paintingGround) { hidePlacementMenu(); return; }
  pointerFromEvent(event);
  const hits = raycaster.intersectObjects(selectableRoots(), true);
  const id = hits.length ? pickedObjectId(hits[0]) : null;
  if (id) showPlacementMenu(id, event.clientX, event.clientY);
  else hidePlacementMenu();
});
document.addEventListener('pointerdown', (event) => {
  if (!$<HTMLElement>('#placement-context-menu').contains(event.target as Node)) hidePlacementMenu();
});
const resourceDialog = $<HTMLDialogElement>('#asset-editor-dialog');
function openAssetDialog(entry: AssetGroup): void {
  editingAssetId = entry.id;
  $<HTMLElement>('#asset-dialog-title').textContent = `编辑 ${assetDisplayName(entry)}`;
  $<HTMLElement>('#asset-dialog-id').textContent = entry.id;
  $<HTMLInputElement>('#asset-dialog-label').value = resourceMeta[entry.id]?.label ?? '';
  $<HTMLInputElement>(`#asset-editor-form input[value="${assetCategoryOf(entry)}"]`).checked = true;
  $<HTMLElement>('#asset-dialog-error').hidden = true;
  resourceDialog.showModal();
  $<HTMLInputElement>('#asset-dialog-label').focus();
}
function closeAssetDialog(): void { resourceDialog.close(); }
resourceDialog.addEventListener('close', () => { editingAssetId = null; });
$<HTMLButtonElement>('#asset-dialog-close').addEventListener('click', closeAssetDialog);
$<HTMLButtonElement>('#asset-dialog-cancel').addEventListener('click', closeAssetDialog);
$<HTMLElement>('.editor-library').addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  if (target.closest('[data-back-resources]')) { backToAssetGroups(); return; }
  const texture = target.closest<HTMLButtonElement>('[data-ground-texture]');
  if (texture) {
    const asset = texture.dataset.groundTexture || '';
    setPaintMode(activePaintTexture === asset && paintingGround ? null : asset);
    return;
  }
  const edit = target.closest<HTMLButtonElement>('[data-edit-asset]');
  if (edit) {
    const entry = assetGroups.find((item) => item.id === edit.dataset.editAsset);
    if (entry) openAssetDialog(entry);
    return;
  }
  const place = target.closest<HTMLButtonElement>('[data-place-asset]');
  if (place) {
    void startPlacement(place.dataset.placeAsset ?? '');
    return;
  }
  const button = target.closest<HTMLButtonElement>('[data-asset]');
  const entry = assetGroups.find((item) => item.id === button?.dataset.asset);
  if (entry) selectAsset(entry);
});
$<HTMLFormElement>('#asset-editor-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const id = editingAssetId;
  if (!id) return;
  const label = $<HTMLInputElement>('#asset-dialog-label').value.trim().replace(/\s+/g, ' ');
  const category = resourceDialog.querySelector<HTMLInputElement>('input[name="category"]:checked')?.value as ResourceCategory | undefined;
  if (!category) return;
  const saveButton = $<HTMLButtonElement>('#asset-dialog-save');
  saveButton.disabled = true;
  $<HTMLElement>('#asset-dialog-error').hidden = true;
  let result: { label?: string; category?: ResourceCategory; error?: string };
  let saveCompleted = false;
  try {
    const response = await fetch('/api/resource-labels', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, label, category }),
      signal: AbortSignal.timeout(15000),
    });
    result = await response.json() as { label?: string; category?: ResourceCategory; error?: string };
    if (!response.ok) throw new Error(result.error || `保存失败 (${response.status})`);
    saveCompleted = true;

    const entry = assetGroups.find((item) => item.id === id);
    const oldCategory = entry ? assetCategoryOf(entry) : 'other';
    if (result.label || result.category !== 'other') resourceMeta[id] = { label: result.label ?? '', category: result.category ?? 'other' };
    else delete resourceMeta[id];
    if (openAssetGroup?.id === id) {
      assetCategory = result.category ?? 'other';
      document.querySelectorAll<HTMLButtonElement>('.editor-tabs button').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.category === assetCategory)));
    }
    const query = $<HTMLInputElement>('#asset-search').value.trim().toLowerCase();
    if (entry && oldCategory === assetCategoryOf(entry) && (openAssetGroup || matchesAssetQuery(entry, query))) updateAssetNameInPlace(entry);
    else {
      const list = $<HTMLElement>('#asset-list');
      const scrollTop = list.scrollTop;
      renderAssetList();
      list.scrollTop = scrollTop;
    }
    renderPlacementList();
    if (selectedId) $<HTMLElement>('#selected-name').textContent = placedDisplayName(placed.get(selectedId)?.data.asset ?? '');
    resourceDialog.close();
    setMessage(`资源设置已保存：${result.label || id} · ${categoryName(result.category ?? 'other')}`);
  } catch (error) {
    if (saveCompleted) {
      console.error('资源备注已保存，但编辑器界面更新失败', error);
      resourceDialog.close();
      setMessage(`资源设置已保存：${result!.label || id}`);
    } else {
      const message = $<HTMLElement>('#asset-dialog-error');
      message.textContent = error instanceof DOMException && error.name === 'TimeoutError'
        ? '保存请求超时，请检查本地服务后重试'
        : error instanceof Error ? error.message : String(error);
      message.hidden = false;
    }
  } finally {
    saveButton.disabled = false;
  }
});
$<HTMLElement>('#placement-list').addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-placement]');
  if (!button) return;
  const id = button.dataset.placement ?? null;
  if (id && nativeEdits.get(id)?.hidden && nativeHandles.has(id)) {
    nativeEdits.delete(id);
    applyNativeSceneObjectEdit(nativeHandles.get(id)!);
    markDirty();
    setMessage('已恢复原场景物件');
  }
  selectedId = id;
  renderSelection();
});
$<HTMLElement>('.editor-tabs').addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-category]');
  if (!button) return;
  const selectedCategory = button.dataset.category as ResourceCategory;
  assetCategory = assetCategory === selectedCategory ? 'all' : selectedCategory;
  openAssetGroup = null;
  $<HTMLInputElement>('#asset-search').value = '';
  $<HTMLInputElement>('#asset-search').placeholder = '搜索资源名称';
  document.querySelectorAll<HTMLButtonElement>('.editor-tabs button').forEach((item) => item.setAttribute('aria-pressed', String(item.dataset.category === assetCategory)));
  renderAssetList();
});
$<HTMLInputElement>('#asset-search').addEventListener('input', renderAssetList);
$<HTMLButtonElement>('#cancel-placement').addEventListener('click', finishPlacement);
$<HTMLButtonElement>('#save-scene').addEventListener('click', () => {
  if (persisted) { void save(); return; }
  const dialog = $<HTMLDialogElement>('#scene-name-dialog');
  $<HTMLInputElement>('#first-scene-name').value = '';
  $<HTMLInputElement>('#first-scene-name').placeholder = sceneData.name;
  dialog.showModal();
  $<HTMLInputElement>('#first-scene-name').focus();
});
$<HTMLButtonElement>('#scene-name-dialog-close').addEventListener('click', () => $<HTMLDialogElement>('#scene-name-dialog').close());
$<HTMLButtonElement>('#scene-name-cancel').addEventListener('click', () => $<HTMLDialogElement>('#scene-name-dialog').close());
$<HTMLFormElement>('#scene-name-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const name = $<HTMLInputElement>('#first-scene-name').value.trim();
  if (!name) { $<HTMLInputElement>('#first-scene-name').focus(); return; }
  $<HTMLDialogElement>('#scene-name-dialog').close();
  void save(name);
});
$<HTMLInputElement>('#context-placement-scale').addEventListener('change', changeSelectedScale);
$<HTMLButtonElement>('#context-delete-placement').addEventListener('click', deleteSelected);
$<HTMLElement>('#placement-context-menu').addEventListener('contextmenu', (event) => event.preventDefault());
$<HTMLInputElement>('#scene-name').addEventListener('input', markDirty);
plotSizeSelect.addEventListener('change', () => {
  sceneData.plotSize = Number(plotSizeSelect.value);
  buildPlot(sceneData.plotSize);
  markDirty();
});
groundTextureTileSizeSelect.addEventListener('change', () => {
  sceneData.groundTextureTileSize = Number(groundTextureTileSizeSelect.value);
  markDirty();
});
groundBrushRadiusSelect.addEventListener('change', () => {
  brushRadius = Number(groundBrushRadiusSelect.value);
  updateBrushRing();
});
$<HTMLButtonElement>('#undo-ground-stroke').addEventListener('click', () => {
  const layers = sceneData.groundLayers ?? [];
  for (let index = layers.length - 1; index >= 0; index--) {
    const layer = layers[index];
    if (!layer.strokes.length) continue;
    layer.strokes.pop();
    if (!layer.strokes.length) layers.splice(index, 1);
    activePaintLayer = null;
    rebuildGroundPaintLayers();
    markDirty();
    return;
  }
});
surfaceModeSelect.addEventListener('change', () => {
  freeHeightInput.disabled = surfaceModeSelect.value !== 'free';
  renderSurfaceChoices();
  updateGhost();
});
surfaceLevelSelect.addEventListener('change', () => {
  selectedSurfaceIndex = Number(surfaceLevelSelect.value) || 0;
  updateGhost();
});
freeHeightInput.addEventListener('input', updateGhost);
window.addEventListener('keydown', (event) => {
  if (resourceDialog.open || $<HTMLDialogElement>('#scene-name-dialog').open) return;
  if ((event.metaKey || event.ctrlKey) && event.code === 'KeyS') {
    event.preventDefault();
    if (!previewMode) {
      if (persisted) void save();
      else $<HTMLButtonElement>('#save-scene').click();
    }
    return;
  }
  const target = event.target;
  if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable)) return;
  if (!previewMode && !event.ctrlKey && !event.metaKey && !event.altKey && ['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(event.code)) {
    event.preventDefault();
    panKeys.add(event.code);
    return;
  }
  if (!previewMode && !event.ctrlKey && !event.metaKey && !event.altKey && event.code === 'KeyQ') {
    event.preventDefault();
    surfaceModeSelect.value = surfaceModeSelect.value === 'surface' ? 'ground' : 'surface';
    freeHeightInput.disabled = surfaceModeSelect.value !== 'free';
    if (surfaceModeSelect.value === 'surface') {
      const firstBuildingSurface = hover?.surfaces.findIndex((surface) => surface.parentId !== null
        || surface.label.startsWith('原场景物件')) ?? -1;
      selectedSurfaceIndex = firstBuildingSurface >= 0 ? firstBuildingSurface : 0;
    }
    renderSurfaceChoices();
    updateGhost();
    return;
  }
  if (!previewMode && !event.ctrlKey && !event.metaKey && !event.altKey && event.code === 'KeyE' && selectedId && !placingAsset && !movingId) {
    event.preventDefault();
    beginMoveSelected();
    return;
  }
  if (event.code === 'Escape') {
    if (!$<HTMLElement>('#placement-context-menu').hidden) hidePlacementMenu();
    else finishPlacement();
  }
  if ((placingAsset || movingId) && event.code === 'KeyR') {
    event.preventDefault();
    const degrees = event.shiftKey ? -15 : 15;
    if (movingId && movingQuaternion) {
      movingQuaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(up, THREE.MathUtils.degToRad(degrees)));
    } else placementAngle += degrees;
    updateGhost();
  } else if (!placingAsset && selectedId && event.code === 'KeyR') {
    event.preventDefault();
    rotateSelected(event.shiftKey ? -15 : 15);
  }
  if (!placingAsset && !movingId && selectedId && (event.code === 'Delete' || event.code === 'Backspace')) deleteSelected();
});
window.addEventListener('keyup', (event) => panKeys.delete(event.code));
window.addEventListener('blur', () => panKeys.clear());
window.addEventListener('beforeunload', (event) => {
  if (!dirty) return;
  event.preventDefault();
});

function resize(): void {
  const width = canvasHost.clientWidth;
  const height = canvasHost.clientHeight;
  if (!width || !height) return;
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height);
}
new ResizeObserver(resize).observe(canvasHost);
function animate(): void {
  requestAnimationFrame(animate);
  const delta = Math.min(panClock.getDelta(), 0.05);
  if (panKeys.size && !previewMode) {
    const forward = controls.target.clone().sub(camera.position);
    forward.y = 0;
    if (forward.lengthSq() < 1e-8) forward.set(0, 0, -1);
    forward.normalize();
    const right = forward.clone().cross(up).normalize();
    const movement = new THREE.Vector3();
    if (panKeys.has('KeyW')) movement.add(forward);
    if (panKeys.has('KeyS')) movement.sub(forward);
    if (panKeys.has('KeyD')) movement.add(right);
    if (panKeys.has('KeyA')) movement.sub(right);
    if (movement.lengthSq()) {
      movement.normalize().multiplyScalar(Math.max(12, camera.position.distanceTo(controls.target) * 0.55) * delta);
      camera.position.add(movement);
      controls.target.add(movement);
    }
  }
  controls.update();
  if (baseTerrain && baseObjectsRoot) {
    baseTerrain.updateLod(controls.target.x, controls.target.z);
    for (const group of baseObjectsRoot.children) {
      if (group instanceof THREE.Group) updateSceneObjectVisibility(group, controls.target.x, controls.target.z, 650);
    }
    const tile = baseTileAt(controls.target.x, controls.target.z);
    if (`${tile.x},${tile.z}` !== lastBaseObjectTile) {
      void loadBaseObjectsNear(controls.target.x, controls.target.z).catch((error) => {
        setMessage(`原场景物件读取失败：${error instanceof Error ? error.message : String(error)}`);
      });
    }
  }
  if (selectionOutline instanceof THREE.BoxHelper) selectionOutline.update();
  renderer.render(scene, camera);
}
requestAnimationFrame(animate);

async function init(): Promise<void> {
  if (baseScene) {
    try { await loadBaseScene(); updateSaveButton(); }
    catch (error) {
      setMessage(`原场景读取失败：${error instanceof Error ? error.message : String(error)}`);
      return;
    }
  }
  const missing = await restorePlacements();
  if (previewMode) {
    if (placed.size) {
      const bounds = new THREE.Box3();
      for (const record of placed.values()) bounds.expandByObject(record.root);
      if (!bounds.isEmpty()) {
        const center = bounds.getCenter(new THREE.Vector3());
        const size = bounds.getSize(new THREE.Vector3());
        const distance = Math.max(8, size.x * 2.4, size.y * 3.2, size.z * 2.4);
        controls.target.copy(center);
        camera.position.copy(center).add(new THREE.Vector3(distance, distance * 0.72, distance));
        controls.update();
      }
    }
    if (!missing) setMessage('自定义场景预览 · 可拖动旋转视角');
    return;
  }
  try {
    const [response, labelsResponse, textureResponse] = await Promise.all([
      fetch('/object-catalog.json'), fetch('/api/resource-labels'), fetch('/ground-texture-catalog.json'),
    ]);
    if (!response.ok) throw new Error(`物品目录读取失败 (${response.status})`);
    if (!labelsResponse.ok) throw new Error(`资源备注读取失败 (${labelsResponse.status})`);
    if (!textureResponse.ok) throw new Error(`地面贴图目录读取失败 (${textureResponse.status})`);
    resourceMeta = await labelsResponse.json() as Record<string, ResourceMeta>;
    const catalog = await response.json() as { objects: { id: string; files: string[] }[] };
    const textureCatalog = await textureResponse.json() as { textures: string[] };
    groundTextures = textureCatalog.textures.map((asset) => {
      const filename = asset.split('/').pop() ?? asset;
      const label = filename.replace(/\.dds$/i, '');
      return { asset, label, kind: /lumian/i.test(filename) ? '路面' : '地面' };
    });
    assetGroups = catalog.objects.filter((entry) => entry.files.length > 0)
      .map((entry) => ({ id: entry.id, label: entry.id, files: entry.files }));
    for (const entry of assetGroups) for (const file of entry.files) assetGroupByFile.set(file, entry);
    renderAssetList();
    renderPlacementList();
    if (selectedId) $<HTMLElement>('#selected-name').textContent = placedDisplayName(placed.get(selectedId)?.data.asset ?? '');
  } catch (error) {
    $<HTMLElement>('#asset-count').textContent = '读取失败';
    setMessage(error instanceof Error ? error.message : String(error));
  }
}
void init();
