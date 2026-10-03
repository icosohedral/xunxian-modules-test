import './style.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { DDSLoader } from 'three/addons/loaders/DDSLoader.js';
import { parseCharacter, parseMaterials, parsePaf, parsePmf, parsePsf } from './parsers';
import type { CharacterConfig, MaterialEntry, ModelCatalog, ModelCatalogEntry, SkeletonData } from './types';

const logoUrl = new URL('../icons/logo.png', import.meta.url).href;

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('缺少 #app 容器');

app.innerHTML = `
  <main class="shell">
    <header class="masthead">
      <a class="brand-lockup" href="./" title="返回主页"><img class="brand-logo" src="${logoUrl}" alt="" /><h1>寻仙模型档案馆</h1></a>
    </header>
    <section class="workspace" aria-label="寻仙通用模型查看器">
      <aside class="catalogue">
        <div class="search-box"><input id="model-search" type="search" aria-label="检索模型" placeholder="检索模型" autocomplete="off" /></div>
        <label class="availability-filter"><input id="supported-only" type="checkbox" checked /><span>只看可尝试载入</span></label>
        <nav class="model-list" id="model-list" aria-label="模型目录"></nav>
        <p class="list-limit" id="list-limit"></p>
        <details class="archive-info"><summary aria-label="查看档案格式与目录信息" title="查看档案信息">!</summary><div class="archive-info-panel"><p>档案说明</p><div><b>PMF</b><span>17 / 23 / 31 / 81 / 87 / 95</span></div><div><b>CMF + DDS</b><span>材质贴图</span></div><div><b>PSF + PAF</b><span>骨骼动作</span></div><p id="catalog-summary">目录生成中…</p></div></details>
      </aside>
      <section class="stage-panel">
        <div class="stage" id="stage" aria-label="可旋转的三维模型"></div>
        <div class="stage-topline"><div><span class="signal"></span><span id="load-state">正在建立档案索引</span></div><span id="render-stats">—</span></div>
        <div class="model-caption"><p class="caption-kicker">当前档案</p><h2 id="model-name">—</h2><p id="model-note">选择左侧目录检读模型</p></div>
        <div class="gesture-hint" aria-hidden="true"><span>拖曳旋转</span><i></i><span>滚轮缩放</span><i></i><span>右键平移</span></div>
      </section>
      <aside class="inspector">
        <div class="animation-section">
          <div class="field-row"><p class="field-label">骨骼动作</p><span id="animation-time">0.00 / 0.00</span></div>
          <div class="animation-filter-row"><span id="animation-summary">—</span><button type="button" id="toggle-animation-duplicates" aria-pressed="true">重复项：隐藏</button></div>
          <div class="animation-picker"><button type="button" id="animation-previous" class="animation-step" aria-label="上一个动作" title="上一个动作" disabled><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12.5 4.5-5.5 5.5 5.5 5.5"/></svg></button><div class="animation-select-wrap"><select id="animation-select" aria-label="选择动作"></select></div><button type="button" id="animation-next" class="animation-step" aria-label="下一个动作" title="下一个动作" disabled><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m7.5 4.5 5.5 5.5-5.5 5.5"/></svg></button></div><input id="animation-progress" aria-label="动作进度" type="range" min="0" max="1" step="0.001" value="0" />
          <div class="animation-buttons"><button type="button" id="animation-play">播放动作</button><select id="animation-speed" aria-label="播放速度"><option value="0.5">0.5×</option><option value="1" selected>1.0×</option><option value="1.5">1.5×</option><option value="2">2.0×</option></select></div>
        </div>
        <div class="part-section"><p class="field-label">部件装配</p><input class="part-search" id="part-search" type="search" placeholder="筛选部件名称" hidden /><div class="part-list" id="part-list"></div><p class="part-summary" id="part-summary"></p></div>
        <div class="controls-grid"><button type="button" id="reset-view">复位视角</button><button type="button" id="toggle-wire">线框：关</button><button type="button" id="toggle-grid">地网：开</button><button type="button" id="toggle-skeleton">骨架：关</button></div>
        <div class="model-error" id="model-error" hidden></div>
        <div class="warning" id="gfx-warning"><span>!</span><p><strong>外部 GFX 未载入</strong>主体不受影响；粒子与特效暂不显示。</p></div>
        <details class="inspection-details"><summary>检视详情 <span>LIVE</span></summary><div class="readout">
          <span>配置</span><strong id="config-name">—</strong><span>PMF 格式</span><strong id="pmf-format">—</strong>
          <span>参考缩放</span><strong id="reference-scale">—</strong><span>骨骼 / 动作</span><strong id="rig-state">—</strong>
          <span>已启用部件</span><strong id="part-count">—</strong><span>材质状态</span><strong id="material-state">—</strong>
        </div></details>
      </aside>
    </section>
  </main>`;

const $ = <T extends Element>(selector: string): T => document.querySelector<T>(selector)!;
const setText = (selector: string, value: string): void => { $(selector).textContent = value; };
const escapeHtml = (value: string): string => value.replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]!);

const stage = $<HTMLDivElement>('#stage');
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xe9eee8, 0.03);
const camera = new THREE.PerspectiveCamera(34, 1, 0.01, 1000);
camera.position.set(6, 3.5, 7);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.screenSpacePanning = true;
scene.add(new THREE.AmbientLight(0xdde7e1, 0.42));
scene.add(new THREE.HemisphereLight(0xd8f4e5, 0x35443d, 0.9));
const keyLight = new THREE.DirectionalLight(0xfff0cf, 1.25);
keyLight.position.set(4, 7, 5);
scene.add(keyLight);
const rimLight = new THREE.DirectionalLight(0x72c6a1, 0.42);
rimLight.position.set(-5, 2, -4);
scene.add(rimLight);
const grid = new THREE.GridHelper(14, 28, 0x78998b, 0xc4d3cc);
grid.material.transparent = true;
grid.material.opacity = 0.42;
scene.add(grid);
const axes = new THREE.AxesHelper(2);
axes.visible = false;
scene.add(axes);
const modelRoot = new THREE.Group();
scene.add(modelRoot);

const textureLoader = new DDSLoader();
const geometryCache = new Map<string, THREE.BufferGeometry>();
const textureCache = new Map<string, THREE.CompressedTexture>();
const animationCache = new Map<string, THREE.AnimationClip>();
let catalog: ModelCatalog;
let activeEntry: ModelCatalogEntry | null = null;
let activeConfig: CharacterConfig | null = null;
let activeMaterials = new Map<string, MaterialEntry>();
let skeletonData: SkeletonData | null = null;
let enabledParts = new Set<string>();
let wireframe = false;
let skeletonVisible = false;
let skeletonHelper: THREE.SkeletonHelper | null = null;
let mixer: THREE.AnimationMixer | null = null;
let currentAction: THREE.AnimationAction | null = null;
let currentClip: THREE.AnimationClip | null = null;
type LogicalAnimation = { name: string; segments: { name: string; file: string }[]; aliasOf?: string };
let logicalAnimations: LogicalAnimation[] = [];
let hideAnimationDuplicates = true;
let animationRequest = 0;
let loadGeneration = 0;
const clock = new THREE.Clock();

function assetUrl(entry: ModelCatalogEntry, relative: string): string {
  return `/model-assets/${entry.id}/${relative.replaceAll('\\', '/')}`;
}

function showError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  const box = $<HTMLDivElement>('#model-error');
  box.hidden = false;
  box.textContent = message;
  setText('#load-state', '该档案暂时无法载入');
}

async function loadGeometry(path: string): Promise<THREE.BufferGeometry> {
  const cached = geometryCache.get(path);
  if (cached) return cached;
  const response = await fetch(path);
  if (!response.ok) throw new Error(`网格读取失败：${path} (${response.status})`);
  const geometry = parsePmf(await response.arrayBuffer());
  geometryCache.set(path, geometry);
  return geometry;
}

async function loadTexture(path: string): Promise<THREE.CompressedTexture> {
  const cached = textureCache.get(path);
  if (cached) return cached;
  const texture = await textureLoader.loadAsync(path);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  textureCache.set(path, texture);
  return texture;
}

function clearModel(): void {
  animationRequest++;
  mixer?.stopAllAction();
  mixer = null;
  currentAction = null;
  currentClip = null;
  modelRoot.traverse((child) => {
    if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
      const material = child.material as THREE.Material | THREE.Material[];
      if (Array.isArray(material)) material.forEach((item) => item.dispose()); else material.dispose();
    }
  });
  modelRoot.clear();
  modelRoot.scale.setScalar(1);
  skeletonHelper = null;
  setText('#animation-time', '0.00 / 0.00');
  $<HTMLInputElement>('#animation-progress').value = '0';
  setText('#animation-play', '播放动作');
}

function createRig(data: SkeletonData): { skeleton: THREE.Skeleton; root: THREE.Bone } {
  const bones = data.bones.map((entry) => {
    const bone = new THREE.Bone();
    bone.name = entry.name;
    bone.position.fromArray(entry.position);
    bone.quaternion.fromArray(entry.quaternion);
    return bone;
  });
  const roots: THREE.Bone[] = [];
  data.bones.forEach((entry, index) => {
    if (entry.parent >= 0) bones[entry.parent].add(bones[index]); else roots.push(bones[index]);
  });
  if (!roots.length) throw new Error('PSF 中找不到根骨骼');
  modelRoot.add(...roots);
  modelRoot.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  skeleton.calculateInverses();
  return { skeleton, root: roots[0] };
}

function fitCamera(): void {
  const box = new THREE.Box3().setFromObject(modelRoot);
  if (box.isEmpty()) return;
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const radius = Math.max(sphere.radius, 0.25);
  const verticalFov = THREE.MathUtils.degToRad(camera.fov);
  const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * camera.aspect);
  const distance = radius / Math.sin(Math.min(verticalFov, horizontalFov) / 2) * 1.2;
  controls.target.copy(sphere.center);
  camera.position.copy(sphere.center).addScaledVector(new THREE.Vector3(0.72, 0.34, -1).normalize(), distance);
  camera.near = Math.max(0.001, distance / 500);
  camera.far = Math.max(100, distance * 30);
  camera.updateProjectionMatrix();
  controls.update();
  grid.position.y = box.min.y - 0.025;
  const gridScale = Math.max(0.25, radius / 3);
  grid.scale.setScalar(gridScale);
}

function slotKey(name: string): string {
  return name.toLowerCase().replace(/(?:[_-]?\d+|[_-][a-z])$/i, '');
}

function chooseDefaultParts(config: CharacterConfig): Set<string> {
  if (activeEntry?.id === 'gw_cwyinglinyouhuo_1264') return new Set(['m_st_001']);
  if (activeEntry?.id === 'gw_cwxjshenlong_1185') return new Set(['m_st_001']);
  if (activeEntry?.id === 'gw_binglianzhilong_1645') {
    return new Set([...config.models.keys()].filter((name) => /^m_st_001(?:[a-g])?$/i.test(name)));
  }
  if (config.models.size > 100) {
    const preferred = ['m_gl001_gl_001', 'm_gr001_gr_001', 'm_hd001_hd_001', 'm_kz001_kz_001', 'm_mz001_mz_001', 'm_st001_st_001', 'm_sz001_sz_001', 'm_xz001_xz_001'];
    const byLowerName = new Map([...config.models.keys()].map((name) => [name.toLowerCase(), name]));
    const selected = new Set(preferred.map((name) => byLowerName.get(name)).filter((name): name is string => Boolean(name)));
    if (selected.size) return selected;
  }
  const selected = new Set<string>();
  const slots = new Set<string>();
  for (const name of config.models.keys()) {
    const slot = slotKey(name);
    if (!slots.has(slot)) { slots.add(slot); selected.add(name); }
  }
  return selected;
}

function addDefaultBelt(entry: ModelCatalogEntry, config: CharacterConfig, selected: Set<string>): void {
  const belt = 'm_yd101_yd_001';
  if (!entry.id.startsWith('zj_') || !config.models.has(belt)) return;
  if ([...selected].some((name) => /^m_yd\d+_yd_/i.test(name))) return;
  selected.add(belt);
}

function renderPartControls(): void {
  if (!activeConfig) return;
  const search = $<HTMLInputElement>('#part-search');
  const query = search.value.trim().toLowerCase();
  search.hidden = activeConfig.models.size <= 24;
  const matches = [...activeConfig.models.keys()].filter((name) => !query || name.toLowerCase().includes(query));
  const visible = [...new Set([...enabledParts, ...matches.slice(0, 120)])];
  const list = $('#part-list');
  list.innerHTML = visible.map((name) => `
    <label class="part-toggle"><input type="checkbox" value="${escapeHtml(name)}" ${enabledParts.has(name) ? 'checked' : ''} /><span>${escapeHtml(name)}</span></label>`).join('');
  setText('#part-summary', matches.length > 120 ? `${matches.length} 个匹配，显示前 120 个` : `${matches.length} 个匹配`);
}

async function makeMesh(name: string, generation: number): Promise<THREE.SkinnedMesh> {
  if (!activeConfig) throw new Error('模型配置尚未载入');
  const part = activeConfig.models.get(name);
  if (!part) throw new Error(`配置中找不到部件 ${name}`);
  const geometry = await loadGeometry(part.meshFile);
  if (generation !== loadGeneration) throw new Error('obsolete-load');
  const materialEntry = activeMaterials.get(part.materialName);
  let texture: THREE.CompressedTexture | null = null;
  if (materialEntry?.textureFile) {
    try { texture = await loadTexture(materialEntry.textureFile); } catch { texture = null; }
  }
  const emissiveValues = materialEntry?.emissive ?? [0, 0, 0];
  const emissiveMax = Math.max(...emissiveValues);
  const emissiveMin = Math.min(...emissiveValues);
  const hasColoredGlow = emissiveMax > 0 && emissiveMax - emissiveMin > 0.08;
  const emissive = hasColoredGlow
    ? new THREE.Color(...emissiveValues.map((value) => value / emissiveMax) as [number, number, number])
    : new THREE.Color(0);
  const material = new THREE.MeshLambertMaterial({
    map: texture,
    color: materialEntry ? new THREE.Color(...materialEntry.diffuse) : new THREE.Color(0x91a89d),
    emissive,
    emissiveIntensity: hasColoredGlow ? Math.min(0.16, emissiveMax * 0.06) : 0,
    // Keep the stage fog on the grid, but never wash out large models whose
    // fitted camera distance is much greater than that of ordinary characters.
    fog: false,
    side: part.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    wireframe,
  });
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.name = name;
  return mesh;
}

async function assembleParts(): Promise<void> {
  if (!activeConfig || !skeletonData) return;
  const generation = ++loadGeneration;
  clearModel();
  setText('#load-state', '正在装配所选部件');
  const meshes = await Promise.all([...enabledParts].map((name) => makeMesh(name, generation)));
  if (generation !== loadGeneration) return;
  const rig = createRig(skeletonData);
  modelRoot.add(...meshes);
  modelRoot.updateMatrixWorld(true);
  meshes.forEach((mesh) => mesh.bind(rig.skeleton, new THREE.Matrix4()));
  modelRoot.scale.setScalar(activeConfig.scaling || 1);
  modelRoot.updateMatrixWorld(true);
  skeletonHelper = new THREE.SkeletonHelper(rig.root);
  skeletonHelper.visible = skeletonVisible;
  (skeletonHelper.material as THREE.LineBasicMaterial).color.set(0x91c8ae);
  modelRoot.add(skeletonHelper);
  mixer = new THREE.AnimationMixer(modelRoot);
  const vertices = meshes.reduce((sum, mesh) => sum + mesh.geometry.getAttribute('position').count, 0);
  const triangles = meshes.reduce((sum, mesh) => sum + (mesh.geometry.index?.count ?? 0) / 3, 0);
  const textured = meshes.filter((mesh) => Boolean((mesh.material as THREE.MeshLambertMaterial).map)).length;
  setText('#part-count', `${meshes.length} / ${activeConfig.models.size}`);
  setText('#material-state', `${textured} / ${meshes.length} 已贴图`);
  setText('#render-stats', `${vertices.toLocaleString()} 顶点 · ${triangles.toLocaleString()} 面`);
  setText('#load-state', '真实资源已装配');
  fitCamera();
}

async function loadEntry(entry: ModelCatalogEntry, requestedParts?: string[], configPath = entry.config, requestedAnimation?: string): Promise<void> {
  const generation = ++loadGeneration;
  activeEntry = entry;
  activeConfig = null;
  skeletonData = null;
  $<HTMLDivElement>('#model-error').hidden = true;
  document.querySelectorAll('.model-button').forEach((button) => button.classList.toggle('active', (button as HTMLElement).dataset.id === entry.id));
  setText('#model-name', entry.id);
  setText('#model-note', `${entry.category.toUpperCase()} 类 · ${entry.counts.meshes} 网格 · ${entry.counts.textures} 贴图`);
  setText('#config-name', configPath || '缺失');
  setText('#pmf-format', entry.format > 0 ? String(entry.format) : '—');
  setText('#reference-scale', '—');
  setText('#rig-state', '—');
  setText('#part-count', '—');
  setText('#material-state', '—');
  setText('#render-stats', '—');
  $('#part-list').innerHTML = '';
  $<HTMLInputElement>('#part-search').value = '';
  $<HTMLInputElement>('#part-search').hidden = true;
  setText('#part-summary', '');
  $<HTMLSelectElement>('#animation-select').innerHTML = '';
  logicalAnimations = [];
  hideAnimationDuplicates = true;
  setText('#animation-summary', '—');
  setText('#toggle-animation-duplicates', '重复项：隐藏');
  setText('#load-state', `正在检读 ${entry.id}`);
  clearModel();
  if (!entry.supported) throw new Error(entry.complete ? `PMF ${entry.format} 尚未支持` : '该目录缺少配置、网格、骨骼、材质或贴图');
  const config = await parseCharacter(assetUrl(entry, configPath));
  if (generation !== loadGeneration) return;
  const [materials, skeletonResponse] = await Promise.all([
    parseMaterials(config.materialFile),
    fetch(config.skeletonFile),
  ]);
  if (!skeletonResponse.ok) throw new Error(`骨骼读取失败：${config.skeletonFile} (${skeletonResponse.status})`);
  const skeleton = parsePsf(await skeletonResponse.arrayBuffer());
  if (generation !== loadGeneration) return;
  activeConfig = config;
  activeMaterials = materials;
  skeletonData = skeleton;
  if (requestedParts) {
    const partsByLowerName = new Map([...config.models.keys()].map((name) => [name.toLowerCase(), name]));
    const particleNames = new Set(config.particles.map((particle) => particle.name.toLowerCase()));
    const unknownParts = requestedParts.filter((name) => !partsByLowerName.has(name.toLowerCase()) && !particleNames.has(name.toLowerCase()));
    if (unknownParts.length) throw new Error(`URL 指定的部件不存在：${unknownParts.join(', ')}`);
    enabledParts = new Set(requestedParts.flatMap((name) => {
      const modelPart = partsByLowerName.get(name.toLowerCase());
      return modelPart ? [modelPart] : [];
    }));
  } else {
    enabledParts = chooseDefaultParts(config);
  }
  addDefaultBelt(entry, config, enabledParts);
  renderPartControls();
  setText('#reference-scale', config.scaling.toFixed(3));
  const grouped = new Map<string, { name: string; file: string }[]>();
  for (const animation of config.animations) {
    const segmented = animation.name.match(/^(.*)_(ca|hd|tk)$/i);
    const name = segmented?.[1] ?? animation.name;
    const segments = grouped.get(name) ?? [];
    segments.push(animation);
    grouped.set(name, segments);
  }
  logicalAnimations = [...grouped].map(([name, segments]) => ({ name, segments, aliasOf: entry.animationAliases?.[name] }));
  const targetAnimation = requestedAnimation
    ? logicalAnimations.find((animation) => animation.name.toLowerCase() === requestedAnimation.toLowerCase())
    : undefined;
  if (requestedAnimation && !targetAnimation) throw new Error(`URL 指定的动作不存在：${requestedAnimation}`);
  if (targetAnimation?.aliasOf) hideAnimationDuplicates = false;
  setText('#rig-state', `${skeleton.bones.length} / ${logicalAnimations.length}`);
  renderAnimationOptions();
  $('#gfx-warning').classList.toggle('visible', config.particles.length > 0);
  await assembleParts();
  if (targetAnimation && activeEntry === entry && activeConfig === config) {
    $<HTMLSelectElement>('#animation-select').value = targetAnimation.name;
    await playSelectedAnimation();
  }
}

function renderAnimationOptions(): void {
  const select = $<HTMLSelectElement>('#animation-select');
  const previous = select.value;
  const aliases = logicalAnimations.filter((animation) => animation.aliasOf);
  const visible = hideAnimationDuplicates ? logicalAnimations.filter((animation) => !animation.aliasOf) : logicalAnimations;
  select.innerHTML = visible.length
    ? visible.map((animation) => {
      const label = animationDisplayLabel(animation.name);
      const aliasLabel = animation.aliasOf ? animationDisplayLabel(animation.aliasOf) : '';
      return `<option value="${escapeHtml(animation.name)}" title="${escapeHtml(animation.name)}">${escapeHtml(label)}${aliasLabel ? ` ≈ ${escapeHtml(aliasLabel)}` : ''}</option>`;
    }).join('')
    : '<option value="">无动作</option>';
  const previousAnimation = logicalAnimations.find((animation) => animation.name === previous);
  const fallback = previousAnimation?.aliasOf ?? previous;
  if (visible.some((animation) => animation.name === fallback)) select.value = fallback;
  const toggle = $<HTMLButtonElement>('#toggle-animation-duplicates');
  toggle.disabled = aliases.length === 0;
  toggle.setAttribute('aria-pressed', String(hideAnimationDuplicates));
  toggle.textContent = aliases.length ? `重复项：${hideAnimationDuplicates ? '隐藏' : '显示'}（${aliases.length}）` : '没有重复项';
  setText('#animation-summary', `${visible.length} / ${logicalAnimations.length} 个动作`);
  $<HTMLButtonElement>('#animation-play').disabled = visible.length === 0;
  $<HTMLButtonElement>('#animation-previous').disabled = visible.length < 2;
  $<HTMLButtonElement>('#animation-next').disabled = visible.length < 2;
}

function animationDisplayLabel(name: string): string {
  const normalized = name.toLowerCase();
  for (const pattern of catalog.actionPrefixNotes.patterns) {
    const match = new RegExp(pattern.regex, 'i').exec(name);
    if (match) return pattern.label.replace(/\$(\d+)/g, (_, index: string) => match[Number(index)] ?? '');
  }
  const prefixes = Object.keys(catalog.actionPrefixNotes.prefixes).sort((a, b) => b.length - a.length);
  const prefix = prefixes.find((candidate) => normalized.startsWith(candidate));
  if (prefix) return `${catalog.actionPrefixNotes.prefixes[prefix]}${normalized.slice(prefix.length).replace(/^[_-]/, '')}`;
  return catalog.animationLabels[name] ?? catalog.animationLabels[normalized] ?? name;
}

async function loadAnimation(file: string, name: string): Promise<THREE.AnimationClip> {
  const cached = animationCache.get(file);
  if (cached) return cached;
  if (!skeletonData) throw new Error('骨骼尚未载入');
  const response = await fetch(file);
  if (!response.ok) throw new Error(`动作读取失败：${file} (${response.status})`);
  const clip = parsePaf(await response.arrayBuffer(), skeletonData, name);
  animationCache.set(file, clip);
  return clip;
}

async function playSelectedAnimation(): Promise<void> {
  if (!activeConfig || !mixer) return;
  const request = ++animationRequest;
  const name = $<HTMLSelectElement>('#animation-select').value;
  const animation = logicalAnimations.find((item) => item.name === name);
  if (!animation) return;
  setText('#animation-play', '载入中…');
  const clips = await Promise.all(animation.segments.map((item) => loadAnimation(item.file, item.name)));
  if (request !== animationRequest || name !== $<HTMLSelectElement>('#animation-select').value) return;
  const trackMap = new Map(clips.flatMap((clip) => clip.tracks).map((track) => [track.name, track]));
  const clip = clips.length === 1
    ? clips[0]
    : new THREE.AnimationClip(name, Math.max(...clips.map((item) => item.duration)), [...trackMap.values()]);
  mixer.stopAllAction();
  currentClip = clip;
  currentAction = mixer.clipAction(clip).reset().setLoop(THREE.LoopRepeat, Infinity).play();
  mixer.timeScale = Number($<HTMLSelectElement>('#animation-speed').value);
  setText('#animation-play', '暂停动作');
}

function renderCatalog(): void {
  const query = $<HTMLInputElement>('#model-search').value.trim().toLowerCase();
  const supportedOnly = $<HTMLInputElement>('#supported-only').checked;
  const matches = catalog.models.filter((entry) => (!supportedOnly || entry.supported) && (!query || entry.id.toLowerCase().includes(query) || entry.category.includes(query)));
  const visible = matches.slice(0, 180);
  $('#model-list').innerHTML = visible.map((entry) => `
    <button class="model-button${entry.id === activeEntry?.id ? ' active' : ''}" type="button" data-id="${escapeHtml(entry.id)}">
      <span><b>${escapeHtml(entry.id)}</b><small>${entry.counts.meshes} mesh · ${entry.counts.animations} anim</small></span><em>F${entry.format > 0 ? entry.format : '—'}</em>
    </button>`).join('');
  setText('#list-limit', matches.length > visible.length ? `显示前 ${visible.length} 项，请继续输入以缩小范围` : `${visible.length} 项`);
}

function stepAnimation(direction: -1 | 1): void {
  const select = $<HTMLSelectElement>('#animation-select');
  if (select.options.length < 2) return;
  select.selectedIndex = (select.selectedIndex + direction + select.options.length) % select.options.length;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

function resize(): void {
  const { width, height } = stage.getBoundingClientRect();
  renderer.setSize(width, height, false);
  camera.aspect = width / Math.max(height, 1);
  camera.updateProjectionMatrix();
}

$('#model-list').addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('.model-button');
  const entry = catalog.models.find((item) => item.id === button?.dataset.id);
  if (entry) loadEntry(entry).catch((error) => { if ((error as Error).message !== 'obsolete-load') showError(error); });
});
$<HTMLInputElement>('#model-search').addEventListener('input', renderCatalog);
$<HTMLInputElement>('#supported-only').addEventListener('change', renderCatalog);
$<HTMLInputElement>('#part-search').addEventListener('input', renderPartControls);
$('#part-list').addEventListener('change', (event) => {
  const input = event.target as HTMLInputElement;
  if (!input.matches('input[type="checkbox"]')) return;
  if (input.checked) enabledParts.add(input.value); else enabledParts.delete(input.value);
  assembleParts().catch(showError);
});
$('#reset-view').addEventListener('click', fitCamera);
$('#toggle-wire').addEventListener('click', (event) => {
  wireframe = !wireframe;
  modelRoot.traverse((object) => { if (object instanceof THREE.Mesh) (object.material as THREE.MeshLambertMaterial).wireframe = wireframe; });
  (event.currentTarget as HTMLButtonElement).textContent = `线框：${wireframe ? '开' : '关'}`;
});
$('#toggle-grid').addEventListener('click', (event) => { grid.visible = !grid.visible; (event.currentTarget as HTMLButtonElement).textContent = `地网：${grid.visible ? '开' : '关'}`; });
$('#toggle-skeleton').addEventListener('click', (event) => {
  skeletonVisible = !skeletonVisible;
  if (skeletonHelper) skeletonHelper.visible = skeletonVisible;
  axes.visible = skeletonVisible;
  (event.currentTarget as HTMLButtonElement).textContent = `骨架：${skeletonVisible ? '开' : '关'}`;
});
$('#animation-play').addEventListener('click', () => {
  if (currentAction) { currentAction.paused = !currentAction.paused; setText('#animation-play', currentAction.paused ? '继续动作' : '暂停动作'); }
  else playSelectedAnimation().catch(showError);
});
$('#animation-select').addEventListener('change', () => { currentAction = null; playSelectedAnimation().catch(showError); });
$('#animation-previous').addEventListener('click', () => stepAnimation(-1));
$('#animation-next').addEventListener('click', () => stepAnimation(1));
$('#toggle-animation-duplicates').addEventListener('click', () => {
  const previous = $<HTMLSelectElement>('#animation-select').value;
  hideAnimationDuplicates = !hideAnimationDuplicates;
  renderAnimationOptions();
  if (previous !== $<HTMLSelectElement>('#animation-select').value) {
    currentAction = null;
    playSelectedAnimation().catch(showError);
  }
});
$('#animation-speed').addEventListener('change', (event) => { if (mixer) mixer.timeScale = Number((event.currentTarget as HTMLSelectElement).value); });
$<HTMLInputElement>('#animation-progress').addEventListener('input', (event) => { if (currentAction && currentClip) currentAction.time = Number((event.currentTarget as HTMLInputElement).value) * currentClip.duration; });

new ResizeObserver(resize).observe(stage);
function animate(): void {
  mixer?.update(Math.min(clock.getDelta(), 0.1));
  if (currentAction && currentClip) {
    $<HTMLInputElement>('#animation-progress').value = String(currentClip.duration > 0 ? currentAction.time / currentClip.duration : 0);
    setText('#animation-time', `${currentAction.time.toFixed(2)} / ${currentClip.duration.toFixed(2)}`);
  }
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}

async function init(): Promise<void> {
  const response = await fetch('/model-catalog.json');
  if (!response.ok) throw new Error(`模型目录读取失败 (${response.status})`);
  catalog = await response.json() as ModelCatalog;
  setText('#catalog-summary', `${catalog.summary.total.toLocaleString()} 目录 · ${catalog.summary.complete.toLocaleString()} 完整 · ${catalog.summary.supported.toLocaleString()} 格式候选`);
  renderCatalog();
  const params = new URLSearchParams(window.location.search);
  const modelParam = params.get('model')?.trim();
  const cctParam = params.get('cct')?.trim();
  const animationParam = params.get('animation')?.trim();
  const hasPartsParam = params.has('parts') || params.has('part');
  const requestedParts = hasPartsParam
    ? [...params.getAll('parts'), ...params.getAll('part')].flatMap((value) => value.split(',')).map((name) => name.trim()).filter(Boolean)
    : undefined;
  if (hasPartsParam && !requestedParts?.length) throw new Error('URL 的 parts 参数为空；请指定至少一个部件名称');
  if (params.has('animation') && !animationParam) throw new Error('URL 的 animation 参数为空；请指定动作代码');
  if (cctParam && !modelParam) throw new Error('指定 cct 时必须同时提供模型目录名 model');
  const initial = modelParam
    ? catalog.models.find((entry) => entry.id.toLowerCase() === modelParam.toLowerCase())
    : catalog.models.find((entry) => entry.id === 'dw_baozi_031' && entry.supported) ?? catalog.models.find((entry) => entry.supported);
  if (!initial) throw new Error(modelParam ? `URL 指定的模型不存在：${modelParam}` : '目录中没有当前可载入的完整模型');
  let selectedConfig = initial.config;
  if (cctParam) {
    const configName = cctParam.replace(/\.cct$/i, '').toLowerCase();
    const configPath = initial.configVariants.find((file) => file.split('/').pop()?.replace(/\.cct$/i, '').toLowerCase() === configName);
    if (!configPath) throw new Error(`模型 ${initial.id} 下找不到 CCT：${cctParam}`);
    selectedConfig = configPath;
  }
  if (modelParam) {
    $<HTMLInputElement>('#model-search').value = initial.id;
    if (!initial.supported) $<HTMLInputElement>('#supported-only').checked = false;
    renderCatalog();
  }
  await loadEntry(initial, requestedParts, selectedConfig, animationParam);
}

resize();
animate();
init().catch(showError);
