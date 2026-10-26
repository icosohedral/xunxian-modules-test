import './style.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { DDSLoader } from 'three/addons/loaders/DDSLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadGfxPreview } from './gfx-preview';
import { loadParticlePreview } from './particle-preview';
import { parseCharacter, parseMaterials, parsePaf, parsePmf, parsePsf, resolveResourcePath } from './parsers';
import { loadSceneAtmosphere, loadSceneSpawn, loadSceneTerrain, loadSceneWater } from './scene-preview';
import type { TerrainHeightSampler } from './scene-preview';
import { blocksSceneMovement, loadSceneObjects, loadSpecialObjectPreview, sceneCameraObstructionDistance, sceneSurfaceHeightAt, updateSceneObjectVisibility } from './scene-objects';
import type { SceneCollider, SceneSurfaceIndex } from './scene-objects';
import { loadThirdPartyScene } from './scene-third-party';
import { loadSceneNpcs } from './scene-npcs';
import type { ThirdPartyScene, ThirdPartySceneConfig } from './scene-third-party';
import { darkImageTextureGamma, darkTextureGamma } from './texture-tone';
import { deleteCustomScene, getCustomScene, listCustomScenes, loadCustomScenes } from './custom-scene-storage';
import type { CustomScene } from './custom-scene-storage';
import { loadCustomScenePreview } from './custom-scene-preview';
import type { CharacterConfig, EquipEntry, MaterialEntry, ModelCatalog, ModelCatalogEntry, ModelEntry, SkeletonData } from './types';

const logoUrl = new URL('../icons/logo.png', import.meta.url).href;
const xiaosangcunThumbnailUrl = new URL('../icons/images/map/fb_xiaosangcun-thumb.jpg', import.meta.url).href;
const weaponWearIconUrl = new URL('../icons/images/icons/weapon-wear.png', import.meta.url).href;
const weaponHoldIconUrl = new URL('../icons/images/icons/weapon-hold.png', import.meta.url).href;

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('缺少 #app 容器');

app.innerHTML = `
  <main class="shell">
    <header class="masthead">
      <a class="brand-lockup" href="./" title="返回主页"><img class="brand-logo" src="${logoUrl}" alt="" /><h1>寻仙游乐园</h1></a>
    </header>
    <section class="workspace" aria-label="寻仙通用模型查看器">
      <aside class="catalogue">
        <div class="scene-catalog-head"><strong>场景列表</strong><a class="scene-create-button" href="/map-editor.html">＋ 新建场景</a></div>
        <div class="search-box scene-search-box"><input id="scene-search" type="search" aria-label="检索场景" placeholder="检索场景名" autocomplete="off" /></div>
        <nav class="model-list scene-list" id="scene-list" aria-label="场景列表"></nav>
        <p class="list-limit scene-list-summary" id="scene-list-summary"></p>
        <div class="object-catalog-head"><strong>物品列表</strong></div>
        <div class="search-box object-search-box"><input id="object-search" type="search" aria-label="检索物品" placeholder="检索物品名" autocomplete="off" /></div>
        <nav class="model-list object-list" id="object-list" aria-label="物品列表"></nav>
        <p class="list-limit object-list-summary" id="object-list-summary"></p>
        <div class="search-box"><input id="model-search" type="search" aria-label="检索模型" placeholder="检索模型" autocomplete="off" /></div>
        <label class="availability-filter"><input id="supported-only" type="checkbox" checked /><span>只看可尝试载入</span></label>
        <nav class="model-list" id="model-list" aria-label="模型目录"></nav>
        <div class="preview-entry-actions"><a class="scene-entry-link" href="?scene=" aria-label="进入场景预览"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3.5 18.5h17M4 16.5l4.5-5 3.2 3.3 3.5-5 4.8 6.7M15.5 5.5h4v4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg><span>场景预览</span></a><a class="scene-entry-link" href="?object=" aria-label="进入物品预览"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m12 2 8.5 4.5v10L12 21l-8.5-4.5v-10L12 2Zm0 9 8.5-4.5M12 11 3.5 6.5M12 11v10" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg><span>物品预览</span></a></div>
      </aside>
      <section class="stage-panel">
        <div class="stage" id="stage" aria-label="可旋转的三维模型"></div>
        <div class="stage-topline"><span class="signal"></span><span id="load-state">正在建立档案索引</span></div>
        <div class="model-caption"><button class="playground-toggle" id="toggle-playground" type="button" disabled>进入 Playground <span aria-hidden="true">↗</span></button><h2 id="model-name">—</h2></div>
        <div class="gesture-hint" aria-hidden="true"><span>拖曳旋转</span><i></i><span>滚轮缩放</span><i></i><span>右键平移</span></div>
        <aside class="playground-map" id="playground-map" aria-label="选择 Playground 地图" hidden>
          <button class="playground-map-toggle" id="playground-map-toggle" type="button" aria-label="收起地图选择（M）" aria-expanded="true" aria-controls="playground-map-body"><span class="playground-map-mark" aria-hidden="true">⌗</span><span>地图<span class="playground-map-shortcut"> (M)</span></span><strong id="playground-map-current">空白世界</strong><span class="playground-map-chevron" aria-hidden="true">⌃</span><kbd>M</kbd></button>
          <div class="playground-map-body" id="playground-map-body">
        <div class="playground-map-options">
              <button class="playground-map-option" type="button" data-map="empty" aria-pressed="true"><span class="playground-map-thumb playground-map-thumb-empty" aria-hidden="true"><span>◇</span></span><span class="playground-map-option-label"><strong>空白世界</strong><span class="playground-map-check" aria-hidden="true">✓</span></span></button>
              <button class="playground-map-option" type="button" data-map="fb_xiaosangcun" aria-pressed="false"><span class="playground-map-thumb"><img src="${xiaosangcunThumbnailUrl}" alt="" /></span><span class="playground-map-option-label"><strong>小桑村</strong><span class="playground-map-check" aria-hidden="true">✓</span></span></button>
              <button class="playground-map-option" type="button" data-map="fb_menpai" aria-pressed="false"><span class="playground-map-thumb playground-map-thumb-menpai" aria-hidden="true"><span>门</span></span><span class="playground-map-option-label"><strong>门派广场</strong><span class="playground-map-check" aria-hidden="true">✓</span></span></button>
              <button class="playground-map-option" type="button" data-map="fb_nverguo" aria-pressed="false"><span class="playground-map-thumb playground-map-thumb-menpai" aria-hidden="true"><span>女</span></span><span class="playground-map-option-label"><strong>女儿国</strong><span class="playground-map-check" aria-hidden="true">✓</span></span></button>
            </div>
            <p class="playground-map-status" id="playground-map-status" role="status" hidden></p>
          </div>
        </aside>
        <div class="playground-status-hud" id="playground-status-hud" hidden>
          <output class="playground-coordinates" id="playground-coordinates" aria-label="坐标、帧率、视距、相机角度和角色缩放" hidden>
            <span class="playground-hud-item"><span>坐标</span><strong id="playground-coordinate-value">(—, —)</strong></span>
            <i aria-hidden="true"></i>
            <span class="playground-hud-item"><span>FPS</span><strong id="playground-fps-value">—</strong></span>
            <i aria-hidden="true"></i>
            <span class="playground-hud-item"><span>视距</span><strong id="playground-camera-distance">—</strong></span>
            <i aria-hidden="true"></i>
            <span class="playground-hud-item"><span>方位/俯仰</span><strong id="playground-camera-angle">—</strong></span>
            <i aria-hidden="true"></i>
            <span class="playground-hud-item"><span>角色缩放</span><strong id="playground-character-scale">—</strong></span>
          </output>
        </div>
        <div class="playground-command" id="playground-command" hidden>
          <output class="playground-command-output" id="playground-command-output" role="status" aria-live="polite" hidden></output>
          <form class="playground-command-form" id="playground-command-form" hidden>
            <input id="playground-command-input" type="text" aria-label="Playground 命令" placeholder="输入命令，例如 /help" autocomplete="off" spellcheck="false" />
            <kbd>Enter</kbd>
          </form>
        </div>
        <aside class="playground-controls is-collapsed" id="playground-controls" aria-label="Playground 帮助" hidden>
          <button class="playground-controls-tab" id="playground-controls-tab" type="button" aria-label="展开帮助（H）" aria-expanded="false" aria-controls="playground-controls-body">帮助 (H)</button>
          <div class="playground-controls-body" id="playground-controls-body" inert>
            <div class="playground-controls-head"><span>帮助 (H)</span></div>
            <div class="playground-control-row"><span><kbd>WASD</kbd><kbd>↑←↓→</kbd></span><span id="playground-move-label">行走</span></div>
            <div class="playground-control-row" id="playground-jump-row"><span><kbd>Space</kbd></span><span>跳跃</span></div>
            <div class="playground-control-row" id="playground-flight-row"><span><kbd>F</kbd></span><span>切换飞行 / 落地</span></div>
            <div class="playground-control-row" id="playground-flight-height-row"><span><kbd>Q</kbd><kbd>E</kbd></span><span>上升 / 下降</span></div>
            <div class="playground-control-row" id="playground-flight-sprint-row"><span><kbd>Shift</kbd><kbd>移动</kbd></span><span>飞行加速</span></div>
            <div class="playground-control-row" id="playground-ground-sprint-row"><span><kbd>Shift</kbd><kbd>移动</kbd></span><span>跑步</span></div>
            <div class="playground-control-row"><span><kbd>鼠标移动</kbd></span><span>绕角色旋转视角</span></div>
            <div class="playground-control-row"><span><kbd>鼠标滚轮</kbd></span><span>拉近 / 拉远视角</span></div>
            <div class="playground-control-row"><span><kbd>H</kbd></span><span>收起 / 展开说明</span></div>
            <div class="playground-control-row"><span><kbd>/</kbd></span><span>打开命令输入</span></div>
            <div class="playground-control-row" id="playground-coordinate-help-row"><span><kbd>P</kbd></span><span>显示 / 隐藏坐标</span></div>
            <div class="playground-control-row" id="playground-map-help-row"><span><kbd>M</kbd></span><span>收起 / 展开地图选择</span></div>
            <div class="playground-control-row"><span><kbd>Esc</kbd></span><span>退出</span></div>
          </div>
        </aside>
        <div class="playground-keybar" id="playground-keybar" aria-hidden="true" hidden>
          <span class="playground-move-group">
            <span class="playground-move-keys">
              <span class="playground-keycard playground-move-key" data-keycard="forward" title="W：前进"><kbd>W</kbd></span>
              <span class="playground-keycard playground-move-key" data-keycard="left" title="A：左移"><kbd>A</kbd></span>
              <span class="playground-keycard playground-move-key" data-keycard="back" title="S：后退"><kbd>S</kbd></span>
              <span class="playground-keycard playground-move-key" data-keycard="right" title="D：右移"><kbd>D</kbd></span>
            </span>
            <span class="playground-move-caption">移动</span>
          </span>
          <span class="playground-keycard" data-keycard="jump"><kbd>Space</kbd><span>跳跃</span></span>
          <span class="playground-keycard" data-keycard="shift"><kbd>Shift</kbd><span>飞行加速</span></span>
          <span class="playground-keycard" data-keycard="flight"><kbd>F</kbd><span>飞行</span></span>
          <span class="playground-keycard" data-keycard="ascend"><kbd>Q</kbd><span>上升</span></span>
          <span class="playground-keycard" data-keycard="descend"><kbd>E</kbd><span>下降</span></span>
        </div>
      </section>
      <aside class="inspector">
        <div class="animation-section">
          <div class="field-row"><p class="field-label">动画演示</p><span id="animation-time">0.00 / 0.00</span></div>
          <div class="animation-filter-row"><span id="animation-summary">—</span><button type="button" id="toggle-animation-duplicates" data-mode="hidden" aria-pressed="true"><span class="status-dot" aria-hidden="true"></span><span id="duplicate-toggle-label">隐藏重复 (0)</span></button></div>
          <div class="animation-picker"><button type="button" id="animation-previous" class="animation-step" aria-label="上一个动作" title="上一个动作" disabled><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12.5 4.5-5.5 5.5 5.5 5.5"/></svg></button><div class="animation-select-wrap"><select id="animation-select" aria-label="选择动作"></select></div><button type="button" id="animation-next" class="animation-step" aria-label="下一个动作" title="下一个动作" disabled><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m7.5 4.5 5.5 5.5-5.5 5.5"/></svg></button></div>
          <div class="animation-transport"><button type="button" id="animation-play" data-state="play" aria-label="播放动作" title="播放动作"><svg viewBox="0 0 20 20" aria-hidden="true"><path class="icon-play" d="M6.5 4.5 15 10l-8.5 5.5z"/><path class="icon-pause" d="M6 4.5h2.5v11H6zm5.5 0H14v11h-2.5z"/><circle class="icon-loading" cx="10" cy="10" r="6.5"/></svg></button><button type="button" id="animation-speed" aria-label="播放速度：1 倍，点击切换" title="点击切换播放速度">1x</button><input id="animation-progress" aria-label="动作进度" type="range" min="0" max="1" step="0.001" value="0" /><button type="button" id="export-model-animation" aria-label="下载动画" title="下载动画" disabled><svg class="download-icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.5v10m-3.5-3.5L10 12.5 13.5 9M3.5 13.5v3h13v-3"/></svg><svg class="download-spinner" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7"/></svg></button></div>
        </div>
        <div class="model-section">
          <div class="part-heading"><p class="field-label">模型选择</p></div>
          <div class="model-variant-list" id="model-variant-list"></div>
          <div class="model-file-actions"><button type="button" id="download-model" disabled>下载模型</button><button type="button" id="upload-model" disabled>上传自定义模型</button></div>
          <input id="upload-model-file" type="file" accept=".glb,model/gltf-binary" hidden />
          <p id="model-file-error" role="alert" hidden></p>
        </div>
        <div class="part-section"><div class="part-heading"><p class="field-label">部件装配</p><span class="part-summary" id="part-summary"></span></div><input class="part-search" id="part-search" type="search" placeholder="筛选部件名称" hidden /><div class="part-list" id="part-list"></div></div>
        <div class="model-error" id="model-error" hidden></div>
        <div class="part-section particle-section" id="particle-section" hidden><div class="part-heading"><p class="field-label">粒子特效</p><span class="part-summary" id="particle-summary"></span></div><input class="part-search" id="particle-search" type="search" placeholder="筛选粒子名称" hidden /><div class="part-list" id="particle-list"></div><p class="particle-note">勾选后按 CCT 挂点显示；支持 Billboard、Leaf、VMM 网格及基础动画。</p></div>
        <details class="skill-preview-report" id="skill-preview-report" hidden><summary>技能 GFX 逐层报告</summary><ol id="skill-preview-layers"></ol></details>
        <div class="warning" id="gfx-warning"><span>!</span><p><strong>部分粒子未能预览</strong><span id="gfx-warning-text"></span></p></div>
        <section class="equipment-section" id="equipment-section" aria-label="更多配置" hidden>
          <div class="part-heading"><p class="field-label">更多配置</p></div>
          <div class="equipment-row"><label class="equipment-label" for="weapon-select">武器</label><div class="equipment-controls"><div class="equipment-select-wrap animation-select-wrap"><select class="equipment-select" id="weapon-select" aria-label="选择武器" disabled><option value="">不使用武器</option></select></div><div class="equipment-mode" id="equipment-mode" aria-label="武器状态"></div></div></div>
          <div class="equipment-row"><label class="equipment-label" for="fabao-select">法宝</label><div class="equipment-select-wrap animation-select-wrap"><select class="equipment-select" id="fabao-select" aria-label="选择法宝" disabled><option value="">不使用法宝</option></select></div></div>
          <p class="equipment-warning" id="equipment-warning" role="status" hidden></p>
        </section>
      </aside>
      <aside class="scene-sidebar" id="scene-sidebar" aria-label="场景配置" hidden>
        <div class="scene-sidebar-heading">
          <p class="field-label">场景配置</p>
          <div class="scene-sidebar-selected">
            <h2 id="scene-sidebar-name">—</h2>
            <p class="scene-sidebar-meta" id="scene-sidebar-meta"></p>
          </div>
        </div>
        <div class="scene-custom-actions" id="scene-custom-actions" hidden>
          <a class="scene-edit-custom" id="edit-custom-scene" href="/map-editor.html">编辑自定义场景</a>
          <button class="scene-delete-custom" id="delete-custom-scene" type="button">删除场景</button>
        </div>
        <a class="scene-edit-custom scene-create-from-base" id="create-scene-from-base" href="/map-editor.html" hidden>以此场景新建</a>
        <div class="scene-sidebar-settings">
          <h3 class="field-label">游览设置</h3>
          <section class="scene-sidebar-section" aria-labelledby="scene-character-label">
            <label id="scene-character-label" for="scene-character-select">角色</label>
            <div class="scene-character-select-wrap"><select class="scene-character-select" id="scene-character-select" aria-label="选择角色"></select></div>
          </section>
          <section class="scene-sidebar-section scene-sidebar-npc-section" aria-labelledby="scene-npc-label">
            <label class="scene-sidebar-check"><input id="scene-load-npcs" type="checkbox" /><span id="scene-npc-label">载入 NPC</span></label>
          </section>
        </div>
      </aside>
    </section>
  </main>
  <dialog class="model-delete-dialog" id="model-delete-dialog" aria-labelledby="model-delete-title" aria-describedby="model-delete-name">
    <h2 id="model-delete-title">提示</h2>
    <p class="model-delete-name" id="model-delete-name">是否删除模型 <strong id="model-delete-model-name"></strong></p>
    <div class="model-delete-actions">
      <button type="button" id="model-delete-cancel">取消</button>
      <button type="button" id="model-delete-confirm">删除模型</button>
    </div>
  </dialog>
  <dialog class="model-delete-dialog scene-delete-dialog" id="scene-delete-dialog" aria-labelledby="scene-delete-title" aria-describedby="scene-delete-name">
    <h2 id="scene-delete-title">删除自定义场景</h2>
    <p class="model-delete-name" id="scene-delete-name">确定删除 <strong id="scene-delete-scene-name"></strong>？场景将从项目中移除。</p>
    <p class="scene-delete-error" id="scene-delete-error" role="alert" hidden></p>
    <div class="model-delete-actions">
      <button type="button" id="scene-delete-cancel">取消</button>
      <button type="button" id="scene-delete-confirm">删除场景</button>
    </div>
  </dialog>`;

const $ = <T extends Element>(selector: string): T => document.querySelector<T>(selector)!;
const setText = (selector: string, value: string): void => { $(selector).textContent = value; };
const setLoadState = (value: string): void => {
  setText('#load-state', value);
  $<HTMLDivElement>('.stage-topline').hidden = !value;
};
const setPlayButtonState = (state: 'play' | 'pause' | 'loading'): void => {
  const button = $<HTMLButtonElement>('#animation-play');
  const label = state === 'pause' ? '暂停动作' : state === 'loading' ? '动作载入中' : '播放动作';
  button.dataset.state = state;
  button.setAttribute('aria-label', label);
  button.title = label;
};
const escapeHtml = (value: string): string => value.replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]!);
type SceneCatalogEntry = { name: string; tiles: number; heightTiles: number; textureTiles: number; preblend: number; available: boolean };
type ObjectCatalogEntry = { id: string; files: string[] };
let objectCatalog: ObjectCatalogEntry[] = [];
let selectedObjectId = '';
let selectedObjectFile = '';
let sceneCatalog: SceneCatalogEntry[] = [];
let selectedSceneName = '';
let selectedCustomScene: CustomScene | null = null;
let scenePreviewPlayground = false;
let playgroundHudVisible = false;
let playgroundUiVisible = true;
let playgroundCommandOutputTimer: ReturnType<typeof window.setTimeout> | null = null;
let playgroundFpsSampleStart = 0;
let playgroundFpsSampleFrames = 0;
let scenePreviewObjectTiles: { x: number; z: number }[] = [];
let scenePreviewObjectCenterX = 0;
let scenePreviewObjectCenterZ = 0;
let scenePreviewObjectsPromise: Promise<void> | null = null;
const scenePreviewLoadedObjectTiles = new Set<string>();
const scenePreviewPendingObjectTiles = new Set<string>();
const scenePreviewWindUpdates: ((time: number) => void)[] = [];
let scenePreviewLastObjectTile = '';
let scenePreviewObjectCount = 0;
let scenePreviewNpcRoot: THREE.Group | null = null;
let scenePreviewNpcLabelRoot: THREE.Group | null = null;
let scenePreviewNpcsEnabled = false;
let scenePreviewNpcAliases: string[] = ['all'];
let scenePreviewNpcGeneration = 0;
let scenePreviewNpcCount = 0;
let scenePreviewLastNpcTile = '';
let scenePreviewNpcPromise: Promise<void> = Promise.resolve();
const scenePreviewNpcMixers: THREE.AnimationMixer[] = [];
const scenePreviewNpcNameLabels: THREE.Sprite[] = [];
const scenePreviewNpcLabelPosition = new THREE.Vector3();
const scenePreviewLoadedNpcTiles = new Set<string>();
const scenePreviewPendingNpcTiles = new Set<string>();
const scenePreviewCameraPosition = new THREE.Vector3();
const scenePreviewCameraTarget = new THREE.Vector3();
let scenePreviewCameraFar = 5000;
let scenePreviewMaxDistance = 2200;

function renderSceneCatalog(): void {
  const query = $<HTMLInputElement>('#scene-search').value.trim().toLowerCase();
  const customScenes = listCustomScenes().filter((entry) => entry.name.toLowerCase().includes(query));
  const matches = sceneCatalog.filter((entry) => entry.available && entry.name.toLowerCase().includes(query));
  const list = $<HTMLElement>('#scene-list');
  list.innerHTML = customScenes.length || matches.length ? customScenes.map((entry) => `
    <a class="model-button scene-list-item scene-list-item-custom${entry.id === selectedCustomScene?.id ? ' active' : ''}" href="?scene=${encodeURIComponent(`custom:${entry.id}`)}" aria-current="${entry.id === selectedCustomScene?.id ? 'page' : 'false'}">
      <span><b>${escapeHtml(entry.name)}</b><small>${entry.placements.length} 个物件 · 自定义场景</small></span><em>预览</em>
    </a>`).join('') + matches.map((entry) => `
    <a class="model-button scene-list-item${entry.name === selectedSceneName ? ' active' : ''}" href="?scene=${encodeURIComponent(entry.name)}" aria-current="${entry.name === selectedSceneName ? 'page' : 'false'}">
      <span><b>${escapeHtml(entry.name)}</b><small>${entry.tiles} 地块 · ${entry.heightTiles} 高度 · ${entry.preblend || entry.textureTiles} 贴图</small></span><em>预览</em>
    </a>`).join('') : '<p class="scene-list-empty">没有匹配的可预览场景</p>';
  setText('#scene-list-summary', `${customScenes.length + matches.length} 个场景`);
  const saved = sessionStorage.getItem('scene-list-scroll');
  sessionStorage.removeItem('scene-list-scroll');
  if (saved) {
    try {
      const state = JSON.parse(saved) as { scene: string; top: number; query: string };
      if (state.scene === selectedSceneName && Number.isFinite(state.top)) {
        list.scrollTop = state.top;
        return;
      }
    } catch { /* Ignore stale scroll state. */ }
  }
  if (query) return;
  const active = list.querySelector<HTMLElement>('.active');
  if (active) {
    const item = active.getBoundingClientRect();
    const viewport = list.getBoundingClientRect();
    if (item.bottom > viewport.bottom) list.scrollTop += item.bottom - viewport.bottom;
    else if (item.top < viewport.top) list.scrollTop += item.top - viewport.top;
  }
}

function renderObjectCatalog(): void {
  const query = $<HTMLInputElement>('#object-search').value.trim().toLowerCase();
  const matches = objectCatalog.filter((entry) => entry.id.toLowerCase().includes(query));
  const list = $<HTMLElement>('#object-list');
  list.innerHTML = matches.map((entry) => `
    <a class="model-button object-list-item${entry.id === selectedObjectId ? ' active' : ''}" href="?object=${encodeURIComponent(entry.id)}" aria-current="${entry.id === selectedObjectId ? 'page' : 'false'}">
      <span><b>${escapeHtml(entry.id)}</b><small>${entry.files.length} 个文件</small></span><em>预览</em>
    </a>`).join('');
  setText('#object-list-summary', `${matches.length} 个物品`);
  const saved = sessionStorage.getItem('object-list-scroll');
  sessionStorage.removeItem('object-list-scroll');
  if (saved) {
    try {
      const state = JSON.parse(saved) as { object: string; top: number };
      if (state.object === selectedObjectId && Number.isFinite(state.top)) {
        list.scrollTop = state.top;
        return;
      }
    } catch { /* Ignore stale scroll state. */ }
  }
  if (query) return;
  list.querySelector<HTMLElement>('.active')?.scrollIntoView({ block: 'nearest' });
}

const stage = $<HTMLDivElement>('#stage');
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
const maxRenderPixelRatio = Math.min(window.devicePixelRatio, 2);
const minPlaygroundPixelRatio = Math.min(maxRenderPixelRatio, 0.75);
let playgroundRenderPixelRatio = maxRenderPixelRatio;
let playgroundRenderSampleStart = 0;
let playgroundRenderSampleFrames = 0;
let playgroundLowFpsSamples = 0;
let playgroundHighFpsSamples = 0;
renderer.setPixelRatio(maxRenderPixelRatio);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const skillPreviewRequested = new URLSearchParams(window.location.search).has('skillfx');
const skillPreviewBackground = 0x18232d;
scene.background = skillPreviewRequested ? new THREE.Color(skillPreviewBackground) : null;
scene.fog = new THREE.FogExp2(skillPreviewRequested ? skillPreviewBackground : 0xe9eee8, 0.03);
const camera = new THREE.PerspectiveCamera(34, 1, 0.01, 1000);
camera.position.set(6, 3.5, 7);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.screenSpacePanning = true;
const ambientLight = new THREE.AmbientLight(0xdde7e1, 0.42);
scene.add(ambientLight);
const hemisphereLight = new THREE.HemisphereLight(0xd8f4e5, 0x35443d, 0.9);
scene.add(hemisphereLight);
const keyLight = new THREE.DirectionalLight(0xfff0cf, 1.25);
keyLight.position.set(4, 7, 5);
scene.add(keyLight);
scene.add(keyLight.target);
const defaultShadowMapSize = window.innerWidth > 900 ? 2048 : 1024;
keyLight.shadow.mapSize.set(defaultShadowMapSize, defaultShadowMapSize);
keyLight.shadow.camera.left = -55;
keyLight.shadow.camera.right = 55;
keyLight.shadow.camera.top = 55;
keyLight.shadow.camera.bottom = -55;
keyLight.shadow.camera.near = 1;
keyLight.shadow.camera.far = 300;
keyLight.shadow.bias = -0.00015;
keyLight.shadow.normalBias = 0.035;
const rimLight = new THREE.DirectionalLight(0x72c6a1, 0.42);
rimLight.position.set(-5, 2, -4);
scene.add(rimLight);
const grid = new THREE.GridHelper(14, 28, 0xc0d2ca, 0xe0e9e5);
grid.material.transparent = true;
grid.material.opacity = 0.5;
scene.add(grid);
const modelRoot = new THREE.Group();
scene.add(modelRoot);

const textureLoader = new DDSLoader();
const gltfLoader = new GLTFLoader();
const geometryCache = new Map<string, THREE.BufferGeometry>();
const textureCache = new Map<string, THREE.CompressedTexture>();
const textureToneCache = new WeakMap<THREE.Texture, number>();
const customSceneCache = new Map<string, Promise<THREE.Group>>();
const animationCache = new Map<string, THREE.AnimationClip>();
const customAnimationsByModel: Record<string, { name: string; file: string; label: string }[]> = {
  zj_shusheng_007: [{
    name: 'crawl30',
    file: '/custom-animations/zj_shusheng_007/crawl_30f.glb',
    label: '贴地爬行',
  }],
};
let catalog: ModelCatalog;
let activeEntry: ModelCatalogEntry | null = null;
let activeConfig: CharacterConfig | null = null;
let activeMaterials = new Map<string, MaterialEntry>();
let skeletonData: SkeletonData | null = null;
let requestedWeaponName = '';
let requestedFabaoName = '';
let selectedWeaponName = '';
let loadedFabaoName = '';
let weaponVariants: { name: string; label: string; group: THREE.Group }[] = [];
let activeSkeleton: THREE.Skeleton | null = null;
let equipmentGroups: THREE.Group[] = [];
let equipmentGfxUpdates: ((time: number) => void)[] = [];
let equipmentGfxTime = 0;
let skillGfxElapsed = 0;
let characterParticleGroups: THREE.Group[] = [];
let characterParticleUpdates: ((time: number) => void)[] = [];
const equipmentTemplateCache = new Map<string, Promise<{ config: CharacterConfig; materials: Map<string, MaterialEntry> }>>();
let enabledParts = new Set<string>();
let enabledParticles = new Set<string>();
let defaultPantsAutoHidden = false;
const customLowPolyModel = 'ys_chuanshanjia_026';
const customLowPolyPart = 'm_st_001';
const customLowPolyUrl = '/custom-parts/ys_chuanshanjia_026_LP.glb';
let customLowPolyEnabled = false;
let replacedLowPolyPart = false;
type CustomModelVariant = { id: string; name: string; url: string };
let savedModelVariants: CustomModelVariant[] = [];
let selectedModelVariant = 'original';
let uploadedModelVariant: CustomModelVariant | null = null;
let uploadedModelParts: string[] = [];
let replacedUploadedParts = new Set<string>();
let modelFilePending = false;
let modelSelectionRequest = 0;
let pendingDeleteModel: { id: string; modelId: string } | null = null;
let deleteDialogClosing: Promise<void> | null = null;
let editingModelVariant = '';
let builtinModelName = '低模 · 重绘贴图';
let builtinModelHidden = false;
const builtinModelPreferenceKey = 'xunxian-model-variant:ys_chuanshanjia_026:builtin-lp';
function saveBuiltinModelPreference(): void {
  localStorage.setItem(builtinModelPreferenceKey, JSON.stringify({ name: builtinModelName, hidden: builtinModelHidden }));
}
function loadBuiltinModelPreference(): void {
  try {
    const stored = JSON.parse(localStorage.getItem(builtinModelPreferenceKey) ?? '{}') as { name?: unknown; hidden?: unknown };
    builtinModelName = typeof stored.name === 'string' && stored.name.trim() ? stored.name : '低模 · 重绘贴图';
    builtinModelHidden = stored.hidden === true;
  } catch {
    builtinModelName = '低模 · 重绘贴图';
    builtinModelHidden = false;
  }
}
const wireframe = false;
const skeletonVisible = false;
let skeletonHelper: THREE.SkeletonHelper | null = null;
let mixer: THREE.AnimationMixer | null = null;
let animationSpeed = 1;
let animationPaused = false;
let currentAction: THREE.AnimationAction | null = null;
let currentClip: THREE.AnimationClip | null = null;
type LogicalAnimation = { name: string; segments: { name: string; file: string }[]; aliasOf?: string };
let logicalAnimations: LogicalAnimation[] = [];
let hideAnimationDuplicates = true;
let animationRequest = 0;
let exportPending = false;
let sequenceClips: { name: string; clip: THREE.AnimationClip; action: THREE.AnimationAction }[] = [];
let sequenceIndex = 0;
let fadingOutActions: { action: THREE.AnimationAction; until: number }[] = [];
let loadGeneration = 0;
type PreparedAnimation = { name: string; clip: THREE.AnimationClip; action: THREE.AnimationAction };
let playgroundActive = false;
let playgroundLoading = false;
type PlaygroundMotion = 'walk' | 'run' | 'idle' | 'jump' | 'flyEnter' | 'fly';
let playgroundAnimations: Partial<Record<PlaygroundMotion, PreparedAnimation>> | null = null;
let playgroundMotion: PlaygroundMotion | null = null;
let playgroundPrevious: { names: string[]; paused: boolean } | null = null;
// World units per second. The same character speed applies in every map.
const playgroundWalkSpeed = 2.1;
const playgroundRunMultiplier = 1.5;
const playgroundFlightMultiplier = 5;
const playgroundFlightSprintMultiplier = 10;
let playgroundFlying = false;
let playgroundFlightGroundY = 0;
let playgroundOneShot: 'jump' | 'flyEnter' | null = null;
let playgroundFlightSprint = false;
const movementKeys = new Set<string>();
const movementKeyAliases: Record<string, string> = {
  KeyW: 'ArrowUp', KeyA: 'ArrowLeft', KeyS: 'ArrowDown', KeyD: 'ArrowRight',
};
const movementKeyCodes = new Set([...Object.keys(movementKeyAliases), ...Object.values(movementKeyAliases)]);
function movementPressed(key: string): boolean {
  return movementKeys.has(key) || movementKeys.has(movementKeyAliases[key]);
}
function setPlaygroundKeycard(name: string, pressed: boolean): void {
  $<HTMLElement>(`[data-keycard="${name}"]`).classList.toggle('is-pressed', playgroundActive && pressed);
}
function syncMovementKeycards(): void {
  setPlaygroundKeycard('forward', movementPressed('KeyW'));
  setPlaygroundKeycard('left', movementPressed('KeyA'));
  setPlaygroundKeycard('back', movementPressed('KeyS'));
  setPlaygroundKeycard('right', movementPressed('KeyD'));
}
function resetPlaygroundKeycards(): void {
  $('#playground-keybar').querySelectorAll('.playground-keycard').forEach((card) => card.classList.remove('is-pressed'));
}
const movementDirection = new THREE.Vector3();
const movementVelocity = new THREE.Vector3();
const targetVelocity = new THREE.Vector3();
const cameraForward = new THREE.Vector3();
const cameraRight = new THREE.Vector3();
const cameraLookOffset = new THREE.Vector3();
const cameraLookSpherical = new THREE.Spherical();
const worldUp = new THREE.Vector3(0, 1, 0);
const playgroundLookSensitivity = 0.003;
const playgroundTurnSpeed = 6;
const playgroundTurnResponse = 10;
const playgroundAcceleration = 9;
const playgroundDeceleration = 13;
const playgroundCameraDistanceMultiplier = 2;
const playgroundCameraTransitionSeconds = 0.48;
const playgroundZoomSensitivity = 0.00055;
const playgroundZoomResponse = 9;
let playgroundZoomReferenceDistance = 0;
let playgroundZoomTargetDistance: number | null = null;
let playgroundOriginalScale: number | null = null;
type ViewTransition = { fromPosition: THREE.Vector3; toPosition: THREE.Vector3; fromTarget: THREE.Vector3; toTarget: THREE.Vector3; elapsed: number };
let viewTransition: ViewTransition | null = null;
const movementStep = new THREE.Vector3();
const clock = new THREE.Clock();
let waterUpdate: ((time: number) => void) | null = null;
let waterTime = 0;
let sceneWindUpdate: ((time: number) => void) | null = null;
let sceneBackgroundLoaded = false;
let sceneAssetsReady = false;
let sceneLoadPromise: Promise<void> | null = null;
let mapSelectionRequest = 0;
type ThirdPartyMap = 'san_francisco' | 'europe';
type PlaygroundMap = 'empty' | 'fb_xiaosangcun' | 'fb_menpai' | 'fb_nverguo' | ThirdPartyMap;
const thirdPartyMapConfigs: Record<ThirdPartyMap, ThirdPartySceneConfig> = {
  san_francisco: { name: '旧金山', file: 'SFStreet.glb', scale: 5, spawn: [1.5, -2.5], streetLevel: -0.8, streetBand: 0.3 },
  europe: { name: 'Europe', file: 'Europe.glb', scale: 3, spawn: [0, 4], streetLevel: -0.1, streetBand: 0.4 },
};
let selectedPlaygroundMap: PlaygroundMap = 'empty';
let sceneEnvironmentRoot: THREE.Group | null = null;
let sceneNativeObjectRoot: THREE.Group | null = null;
let sceneTerrainHeight: TerrainHeightSampler | null = null;
let sceneTerrainLodUpdate: ((viewerX: number, viewerZ: number) => void) | null = null;
let sceneTerrainTextureDetailUpdate: ((viewerX: number, viewerZ: number, enabled: boolean) => void) | null = null;
let sceneObjectLodGroups: THREE.Group[] = [];
let sceneColliders: SceneCollider[] = [];
let sceneSurfaces: SceneSurfaceIndex = new Map();
const cameraProbeOrigin = new THREE.Vector3();
const cameraProbeDirection = new THREE.Vector3();
let cameraProbeRequestedDistance = -1;
let cameraProbeSafeDistance = 0;
let playgroundGroundOffset = 0;
let playgroundSceneViewHeight = 1.1;
// playerbegin in mark.xml is at (2461.5, 1352.45); x/z are relative to the
// centered terrain. The y coordinate is resolved from height.short at runtime.
const sceneSpawn = new THREE.Vector3(-29, 0, 72);
const playgroundHomeStoragePrefix = 'xunxian-playground-home:';
let sceneCollisionMirrored = true;
let xiaosangSceneRoot: THREE.Group | null = null;
let xiaosangTerrainHeight: TerrainHeightSampler | null = null;
let xiaosangTerrainLodUpdate: ((viewerX: number, viewerZ: number) => void) | null = null;
let xiaosangObjectLodGroup: THREE.Group | null = null;
let xiaosangColliders: SceneCollider[] = [];
let xiaosangSurfaces: SceneSurfaceIndex = new Map();
let xiaosangWindUpdate: ((time: number) => void) | null = null;
let xiaosangWaterUpdate: ((time: number) => void) | null = null;
type CatalogPlaygroundScene = {
  group: THREE.Group;
  heightAt: TerrainHeightSampler;
  updateTerrainLod: (viewerX: number, viewerZ: number) => void;
  objectLodGroup: THREE.Group;
  colliders: SceneCollider[];
  surfaces: SceneSurfaceIndex;
  spawn: THREE.Vector3;
  atmosphere: Awaited<ReturnType<typeof loadSceneAtmosphere>> | null;
  updateWind: (time: number) => void;
  updateWater: (time: number) => void;
};
let menpaiScene: CatalogPlaygroundScene | null = null;
let menpaiSceneLoadPromise: Promise<CatalogPlaygroundScene> | null = null;
let nverguoScene: CatalogPlaygroundScene | null = null;
let nverguoSceneLoadPromise: Promise<CatalogPlaygroundScene> | null = null;
const thirdPartyScenes: Partial<Record<ThirdPartyMap, ThirdPartyScene>> = {};
const thirdPartyLoadPromises: Partial<Record<ThirdPartyMap, Promise<ThirdPartyScene>>> = {};

function assetUrl(entry: ModelCatalogEntry, relative: string): string {
  return `/model-assets/${entry.assetPath}/${relative.replaceAll('\\', '/')}`;
}

function showError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  const box = $<HTMLDivElement>('#model-error');
  box.hidden = false;
  box.textContent = message;
  setLoadState($('.workspace').classList.contains('scene-catalog-mode') || $('.workspace').classList.contains('object-catalog-mode') ? message : '该档案暂时无法载入');
  if ($<HTMLButtonElement>('#animation-play').dataset.state === 'loading') setPlayButtonState(currentAction && !animationPaused ? 'pause' : 'play');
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
  textureToneCache.set(texture, darkTextureGamma(texture));
  textureCache.set(path, texture);
  return texture;
}

function clearModel(): void {
  leavePlayground(false);
  viewTransition = null;
  animationRequest++;
  sequenceClips = [];
  sequenceIndex = 0;
  fadingOutActions = [];
  animationPaused = false;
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
  clearCharacterParticles();
  weaponVariants = [];
  loadedFabaoName = '';
  activeSkeleton = null;
  equipmentGroups = [];
  modelRoot.position.set(0, 0, 0);
  modelRoot.rotation.set(0, 0, 0);
  modelRoot.scale.setScalar(1);
  skeletonHelper = null;
  setText('#animation-time', '0.00 / 0.00');
  $<HTMLInputElement>('#animation-progress').value = '0';
  setPlayButtonState('play');
  updatePlaygroundButton();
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

function startViewTransition(position: THREE.Vector3, target: THREE.Vector3): void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    viewTransition = null;
    camera.position.copy(position);
    controls.target.copy(target);
    controls.update();
    return;
  }
  viewTransition = {
    fromPosition: camera.position.clone(), toPosition: position,
    fromTarget: controls.target.clone(), toTarget: target,
    elapsed: 0,
  };
}

function fitCamera(transition = false): void {
  const box = new THREE.Box3().setFromObject(modelRoot);
  if (box.isEmpty()) return;
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const radius = Math.max(sphere.radius, 0.25);
  const verticalFov = THREE.MathUtils.degToRad(camera.fov);
  const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * camera.aspect);
  const distance = radius / Math.sin(Math.min(verticalFov, horizontalFov) / 2) * 1.2;
  const target = sphere.center;
  const position = sphere.center.clone().addScaledVector(new THREE.Vector3(0.72, 0.34, -1).normalize(), distance);
  if (transition) startViewTransition(position, target);
  else {
    viewTransition = null;
    controls.target.copy(target);
    camera.position.copy(position);
    controls.update();
  }
  camera.near = Math.max(0.001, distance / 500);
  camera.far = Math.max(100, distance * 30);
  camera.updateProjectionMatrix();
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

function syncDefaultPantsWithSkirt(): void {
  if (!activeConfig) return;
  const pants = [...activeConfig.models.keys()].find((name) => name.toLowerCase() === 'm_kz001_kz_001');
  if (!pants) return;
  if ([...enabledParts].some((name) => /_qz_003$/i.test(name))) {
    if (enabledParts.delete(pants)) defaultPantsAutoHidden = true;
  } else if (defaultPantsAutoHidden) {
    enabledParts.add(pants);
    defaultPantsAutoHidden = false;
  }
}

function updatePartSummary(): void {
  setText('#part-summary', activeConfig ? `已装配${enabledParts.size + (customLowPolyEnabled ? 1 : 0) + uploadedModelParts.length}/${activeConfig.models.size}` : '');
}

function updateModelFileButtons(): void {
  $<HTMLButtonElement>('#download-model').disabled = modelFilePending || !activeEntry || !activeConfig
    || (selectedModelVariant === 'original' && !enabledParts.size);
  $<HTMLButtonElement>('#upload-model').disabled = modelFilePending || !activeEntry || !activeConfig || !skeletonData;
  setText('#download-model', modelFilePending ? '处理中…' : '下载模型');
  setText('#upload-model', modelFilePending ? '处理中…' : '上传自定义模型');
}

function renderModelChoices(): void {
  const choices = [
    { id: 'original', name: '原始模型', number: '00' },
    ...(activeEntry?.id === customLowPolyModel && activeConfig?.models.has(customLowPolyPart) && !builtinModelHidden
      ? [{ id: 'builtin-lp', name: builtinModelName, number: '' }] : []),
    ...savedModelVariants.map((item, index) => ({ ...item, number: String(index + 1).padStart(2, '0') })),
  ];
  $('#model-variant-list').innerHTML = choices.map((item) => `
    <div class="model-variant-row" data-variant-id="${escapeHtml(item.id)}">
      ${editingModelVariant === item.id ? `<input class="model-variant-name-input" type="text" value="${escapeHtml(item.name)}" maxlength="80" aria-label="重命名模型" />` : `
      <label class="model-variant"><input type="radio" name="model-variant" value="${escapeHtml(item.id)}" ${item.id === selectedModelVariant ? 'checked' : ''} />${item.number ? `<span class="model-variant-number">${item.number}</span>` : ''}<span>${escapeHtml(item.name)}</span></label>`}
      ${item.id === 'original' ? '' : `<div class="model-variant-actions">
        <button type="button" data-model-action="rename" aria-label="重命名 ${escapeHtml(item.name)}" title="重命名"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4 13.5 9.6-9.6 2.5 2.5-9.6 9.6-3.5 1zM11.9 5.6l2.5 2.5"/></svg></button>
        <button type="button" data-model-action="delete" aria-label="删除 ${escapeHtml(item.name)}" title="删除"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 5.5h11M7 5.5V3.7h6v1.8m1.5 0-.6 11H6.1l-.6-11M8.5 8v5.5m3-5.5v5.5"/></svg></button>
      </div>`}
    </div>`).join('');
  if (editingModelVariant) {
    const input = $<HTMLInputElement>('.model-variant-name-input');
    input.focus();
    input.select();
  }
  updateModelFileButtons();
}

function showModelFileError(message: string): void {
  const error = $<HTMLParagraphElement>('#model-file-error');
  error.textContent = message;
  error.hidden = !message;
}

function applyDarkTextureLift(material: THREE.MeshLambertMaterial, gamma: number): void {
  if (gamma >= 1) return;
  // Apply the same viewer-only adjustment to DDS and GLB textures.
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>\ndiffuseColor.rgb = pow(diffuseColor.rgb, vec3(${gamma.toFixed(2)}));`,
    );
  };
  material.customProgramCacheKey = () => `dark-atlas-${gamma.toFixed(2)}`;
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
    <label class="part-toggle${(customLowPolyEnabled && name === customLowPolyPart) || uploadedModelParts.includes(name) ? ' is-replaced' : ''}"><input type="checkbox" value="${escapeHtml(name)}" ${enabledParts.has(name) ? 'checked' : ''} ${(customLowPolyEnabled && name === customLowPolyPart) || uploadedModelParts.includes(name) ? 'disabled' : ''} /><span>${escapeHtml(name)}</span></label>`).join('');
  updatePartSummary();
}

const showParticlePreviewControls = false;

function renderParticleControls(): void {
  if (!activeConfig) return;
  const section = $<HTMLElement>('#particle-section');
  section.hidden = !showParticlePreviewControls || activeConfig.particles.length === 0;
  if (!showParticlePreviewControls) return;
  const search = $<HTMLInputElement>('#particle-search');
  const query = search.value.trim().toLowerCase();
  search.hidden = activeConfig.particles.length <= 24;
  const matches = activeConfig.particles.filter((particle) => !query || particle.name.toLowerCase().includes(query));
  const visible = [...new Map([
    ...activeConfig.particles.filter((particle) => enabledParticles.has(particle.name)),
    ...matches.slice(0, 120),
  ].map((particle) => [particle.name, particle])).values()];
  $('#particle-list').innerHTML = visible.map((particle) => `
    <label class="part-toggle"><input type="checkbox" value="${escapeHtml(particle.name)}" ${enabledParticles.has(particle.name) ? 'checked' : ''} /><span>${escapeHtml(particle.name)}</span></label>`).join('');
  setText('#particle-summary', `已选${enabledParticles.size}/${activeConfig.particles.length}`);
}

function clearCharacterParticles(): void {
  for (const group of characterParticleGroups) {
    group.traverse((child) => {
      if (child instanceof THREE.Sprite) {
        (child.userData.ownsMaps as THREE.Texture[] | undefined)?.forEach((map) => map.dispose());
        child.material.dispose();
      } else if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        (child.userData.ownsMaps as THREE.Texture[] | undefined)?.forEach((map) => map.dispose());
        if (Array.isArray(child.material)) child.material.forEach((material) => material.dispose());
        else child.material.dispose();
      }
    });
    group.removeFromParent();
  }
  characterParticleGroups = [];
  characterParticleUpdates = [];
}

async function assembleCharacterParticles(config: CharacterConfig, skeleton: THREE.Skeleton, generation: number): Promise<void> {
  clearCharacterParticles();
  const warnings: string[] = [];
  const selected = config.particles.filter((particle) => enabledParticles.has(particle.name));
  for (const particle of selected) {
    const hinge = particle.hingePointName
      ? [...config.hingePoints.values()].find((item) => item.name.toLowerCase() === particle.hingePointName.toLowerCase())
      : undefined;
    const rootBoneIndex = skeletonData?.bones.findIndex((item) => item.parent < 0) ?? -1;
    const bone = hinge
      ? skeleton.bones[hinge.boneId]
      : !particle.hingePointName && rootBoneIndex >= 0
        ? skeleton.bones[rootBoneIndex]
        : undefined;
    if (!bone) { warnings.push(`${particle.name}: 找不到挂点 ${particle.hingePointName || '(未指定)'}`); continue; }
    try {
      let preview: Awaited<ReturnType<typeof loadParticlePreview>>;
      try {
        preview = await loadParticlePreview(particle.file, loadTexture);
      } catch (xmlError) {
        const mgxPath = particle.file.replace('/gfx/gfx/', '/gfx/mgx/').replace(/\.gfx$/i, '.mgx');
        if (mgxPath === particle.file) throw xmlError;
        try {
          const mgxPreview = await loadGfxPreview(mgxPath, loadTexture);
          if (mgxPreview.skippedLayers) warnings.push(`${particle.name}: MGX 预览跳过 ${mgxPreview.skippedLayers} 个图层`);
          preview = { ...mgxPreview, duration: 0, layers: [] };
        } catch {
          throw xmlError;
        }
      }
      if (generation !== loadGeneration) throw new Error('obsolete-load');
      const anchor = new THREE.Group();
      anchor.name = `${particle.name}: ${hinge?.name ?? 'root'}`;
      anchor.position.fromArray(hinge?.translation ?? [0, 0, 0]);
      anchor.quaternion.fromArray(hinge?.rotation ?? [0, 0, 0, 1]).normalize();
      const attachment = new THREE.Group();
      attachment.name = particle.name;
      attachment.position.fromArray(particle.translation);
      attachment.quaternion.fromArray(particle.rotation).normalize();
      attachment.scale.setScalar(particle.scaling);
      attachment.add(preview.group);
      anchor.add(attachment);
      bone.add(anchor);
      characterParticleGroups.push(anchor);
      characterParticleUpdates.push(preview.update);
    } catch (error) {
      if ((error as Error).message === 'obsolete-load') throw error;
      warnings.push(`${particle.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const warning = $<HTMLElement>('#gfx-warning');
  warning.classList.toggle('visible', showParticlePreviewControls && warnings.length > 0);
  setText('#gfx-warning-text', warnings.slice(0, 4).join('；') + (warnings.length > 4 ? `；另有 ${warnings.length - 4} 项` : ''));
  characterParticleUpdates.forEach((update) => update(equipmentGfxTime));
}

async function assembleSkillGfxPreview(config: CharacterConfig, skeleton: THREE.Skeleton): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const requestedPath = params.get('skillfx')?.trim();
  const report = $<HTMLDetailsElement>('#skill-preview-report');
  const reportList = $('#skill-preview-layers');
  report.hidden = !requestedPath;
  reportList.replaceChildren();
  if (!requestedPath) return;

  const requestedLayer = params.get('skillfxlayer');
  const layerIndex = requestedLayer === null ? undefined : Number(requestedLayer);
  if (requestedLayer !== null && (!Number.isInteger(layerIndex) || layerIndex! < 0)) {
    throw new Error('skillfxlayer 必须是 0 或更大的 GFX 图层序号');
  }
  const requestedTime = params.get('skillfxtime');
  const fixedEffectTime = requestedTime === null ? null : Number(requestedTime);
  if (fixedEffectTime !== null && (!Number.isFinite(fixedEffectTime) || fixedEffectTime < 0)) {
    throw new Error('skillfxtime 必须是 0 或更大的秒数');
  }
  const requestedFrame = params.get('skillfxatframe') ?? params.get('atFrame');
  const triggerFrame = requestedFrame === null ? null : Number(requestedFrame);
  if (triggerFrame !== null && (!Number.isInteger(triggerFrame) || triggerFrame < 0)) {
    throw new Error('skillfxatframe 必须是 0 或更大的整数帧');
  }
  const gfxPath = requestedPath.startsWith('/model-assets/') || /^https?:\/\//i.test(requestedPath)
    ? requestedPath
    : resolveResourcePath(requestedPath.includes('/') || requestedPath.includes('\\')
      ? requestedPath
      : `$(res)\\gfx\\gfx\\${requestedPath}`);
  const attach = params.get('skillfxattach') ?? 'equip_bei';
  if (attach !== 'equip_bei' && attach !== 'origin') throw new Error('skillfxattach 仅支持 equip_bei 或 origin');
  const hinge = attach === 'equip_bei'
    ? [...config.hingePoints.values()].find((item) => item.name.toLowerCase() === 'equip_bei')
    : undefined;
  if (attach === 'equip_bei' && !hinge) throw new Error(`${config.filename} 中找不到技能特效挂点 equip_bei`);
  const bone = hinge ? skeleton.bones[hinge.boneId] : null;
  if (hinge && !bone) throw new Error(`equip_bei 指向不存在的骨骼 ${hinge.boneId}`);

  const preview = await loadParticlePreview(gfxPath, loadTexture, { layerIndex, loop: false });
  const startedAt = equipmentGfxTime;
  const anchor = new THREE.Group();
  anchor.name = `skill GFX ${requestedPath} @ ${attach}`;
  if (hinge) {
    anchor.position.fromArray(hinge.translation);
    anchor.quaternion.fromArray(hinge.rotation).normalize();
  }
  anchor.add(preview.group);
  (bone ?? modelRoot).add(anchor);
  characterParticleGroups.push(anchor);
  characterParticleUpdates.push((time) => preview.update(
    fixedEffectTime ?? (currentAction
      ? (sequenceClips.length === 1 ? currentAction.time : skillGfxElapsed) - (triggerFrame ?? 0) / 30
      : (time - startedAt) % preview.duration),
  ));
  report.querySelector('summary')!.textContent = triggerFrame === null
    ? '技能 GFX 逐层报告 · 触发帧未验证'
    : `技能 GFX 逐层报告 · 指定第 ${triggerFrame} 帧触发`;
  reportList.innerHTML = preview.layers.map((layer) => {
    const status = layer.status === 'rendered' ? '资源已加载'
      : layer.status === 'control' ? '控制层' : layer.status === 'not-selected' ? '本次未选' : '未显示';
    return `<li><strong>${layer.index}: ${escapeHtml(layer.flag || '(空)')} · ${status}</strong><span>${escapeHtml(layer.detail)}</span></li>`;
  }).join('');
}

async function loadCustomPartScene(url: string, generation: number): Promise<THREE.Group> {
  let scenePromise = customSceneCache.get(url);
  if (!scenePromise) {
    scenePromise = gltfLoader.loadAsync(url).then((result) => result.scene);
    customSceneCache.set(url, scenePromise);
    scenePromise.catch(() => customSceneCache.delete(url));
  }
  const sourceScene = await scenePromise;
  if (generation !== loadGeneration) throw new Error('obsolete-load');
  return sourceScene;
}

function makeCustomSkinnedMesh(sourceScene: THREE.Group, partName: string): THREE.SkinnedMesh {
  if (!skeletonData) throw new Error('骨骼尚未载入');
  // glTF normalizes spaces in node names to underscores; PSF keeps the spaces.
  const boneKey = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, '');
  const targetBoneIndices = new Map(skeletonData.bones.map((bone, index) => [boneKey(bone.name), index]));
  const source = sourceScene.getObjectByName(partName);
  if (!(source instanceof THREE.SkinnedMesh)) throw new Error(`自定义模型缺少蒙皮部件：${partName}`);
  const geometry = source.geometry.clone();
  const originalIndices = geometry.getAttribute('skinIndex');
  const weights = geometry.getAttribute('skinWeight');
  if (!originalIndices || !weights) throw new Error(`自定义部件缺少骨骼权重：${partName}`);
  const remapped = new Uint16Array(originalIndices.count * 4);
  for (let vertex = 0; vertex < originalIndices.count; vertex++) {
    for (let slot = 0; slot < 4; slot++) {
      if (weights.getComponent(vertex, slot) <= 0) continue;
      const originalBone = source.skeleton.bones[originalIndices.getComponent(vertex, slot)];
      const targetIndex = originalBone && targetBoneIndices.get(boneKey(originalBone.name));
      if (targetIndex === undefined) throw new Error(`自定义部件的骨骼未在角色中找到：${originalBone?.name ?? '未知'}`);
      remapped[vertex * 4 + slot] = targetIndex;
    }
  }
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(remapped, 4));
  const sourceMaterial = source.material as THREE.MeshStandardMaterial;
  if (sourceMaterial.map) sourceMaterial.map.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const material = new THREE.MeshLambertMaterial({
    map: sourceMaterial.map,
    color: sourceMaterial.color,
    transparent: sourceMaterial.transparent,
    alphaTest: sourceMaterial.alphaTest,
    side: sourceMaterial.side,
    fog: false,
    wireframe,
  });
  if (sourceMaterial.map) {
    let gamma = textureToneCache.get(sourceMaterial.map);
    if (gamma === undefined) {
      gamma = darkImageTextureGamma(sourceMaterial.map);
      textureToneCache.set(sourceMaterial.map, gamma);
    }
    applyDarkTextureLift(material, gamma);
  }
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.name = partName;
  return mesh;
}

async function makeCustomLowPolyMeshes(generation: number): Promise<THREE.SkinnedMesh[]> {
  const sourceScene = await loadCustomPartScene(customLowPolyUrl, generation);
  return [makeCustomSkinnedMesh(sourceScene, customLowPolyPart)];
}

function customModelPartNames(sourceScene: THREE.Group): string[] {
  if (!activeConfig) throw new Error('模型配置尚未载入');
  const knownParts = new Set(activeConfig.models.keys());
  const parts = new Set<string>();
  sourceScene.traverse((object) => {
    if (!(object instanceof THREE.SkinnedMesh)) return;
    const name = object.name;
    if (!knownParts.has(name)) throw new Error(`GLB 部件 ${name} 与当前模型不匹配，请保留原部件名称`);
    if (parts.has(name)) throw new Error(`GLB 中有重复部件：${name}`);
    parts.add(name);
    makeCustomSkinnedMesh(sourceScene, name);
  });
  if (!parts.size) throw new Error('GLB 中没有可替换的蒙皮网格');
  return [...parts];
}

async function makeUploadedModelMeshes(generation: number): Promise<THREE.SkinnedMesh[]> {
  if (!uploadedModelVariant) return [];
  const sourceScene = await loadCustomPartScene(uploadedModelVariant.url, generation);
  return [...uploadedModelParts].sort(compareOutfitLayers).map((name) => makeCustomSkinnedMesh(sourceScene, name));
}

function outfitLayerOrder(name: string): number {
  if (/^m_yf[^_]*_[a-z]+_10\d$/i.test(name)) return 1;
  if (/^m_yf[^_]*_[a-z]+_00\d$/i.test(name)) return 2;
  return 0;
}

function compareOutfitLayers(a: string, b: string): number {
  return outfitLayerOrder(a) - outfitLayerOrder(b);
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
  if (generation !== loadGeneration) throw new Error('obsolete-load');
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
  const gamma = texture ? textureToneCache.get(texture) ?? 1 : 1;
  applyDarkTextureLift(material, gamma);
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.name = name;
  return mesh;
}

function equipVariantLabel(entry: EquipEntry): string {
  if (/xiedai|^equip_bei/i.test(entry.hingePointName)) return '佩戴';
  if (/weap|weapon/i.test(entry.hingePointName)) return '握持';
  return entry.hingePointName || entry.name;
}

function weaponFamily(entry: EquipEntry, config: CharacterConfig): EquipEntry[] {
  const base = entry.name.replace(/^(.*_\d+[a-z]*)_\d+$/i, '$1');
  return [...config.equips.values()].filter((candidate) => {
    const name = candidate.name.toLowerCase();
    const stem = base.toLowerCase();
    return (name === stem || name.startsWith(`${stem}_`) && /^\d+$/.test(name.slice(stem.length + 1)))
      && candidate.templateFile === entry.templateFile && candidate.parts.join('*') === entry.parts.join('*');
  });
}

function canonicalWeaponName(entry: EquipEntry, config: CharacterConfig): string {
  const base = entry.name.replace(/^(.*_\d+[a-z]*)_\d+$/i, '$1');
  const baseEntry = config.equips.get(base);
  return baseEntry && baseEntry.templateFile === entry.templateFile && baseEntry.parts.join('*') === entry.parts.join('*')
    ? baseEntry.name : entry.name;
}

function renderEquipmentChoices(): void {
  const config = activeConfig;
  const entries = config ? [...config.equips.values()] : [];
  const weapons = entries.filter((entry) => /^e_wq/i.test(entry.name) && canonicalWeaponName(entry, config!) === entry.name);
  const fabao = entries.filter((entry) => /^e_fb/i.test(entry.name));
  const render = (kind: 'weapon' | 'fabao', choices: EquipEntry[], requested: string): void => {
    const select = $<HTMLSelectElement>(`#${kind}-select`);
    const requestedEntry = entries.find((entry) => entry.name.toLowerCase() === requested.toLowerCase());
    const selected = kind === 'weapon' && requestedEntry ? canonicalWeaponName(requestedEntry, config!) : requested;
    const selectedEntry = choices.find((entry) => entry.name === selected);
    select.replaceChildren(new Option(kind === 'weapon' ? '不使用武器' : '不使用法宝', ''),
      ...choices.map((entry) => new Option(entry.name, entry.name)));
    if (selected && !selectedEntry) select.add(new Option(`未找到：${selected}`, selected));
    select.value = selected;
    select.disabled = !activeSkeleton;
  };
  render('weapon', weapons, requestedWeaponName);
  render('fabao', fabao, requestedFabaoName);
}

function updateEquipmentUrl(): void {
  const url = new URL(window.location.href);
  if (requestedWeaponName) url.searchParams.set('weapon', requestedWeaponName); else url.searchParams.delete('weapon');
  if (requestedFabaoName) url.searchParams.set('fabao', requestedFabaoName); else url.searchParams.delete('fabao');
  history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
}

function updateWeaponVariantDisplay(): void {
  const modes = $('#equipment-mode');
  const holdVariant = weaponVariants.find((variant) => variant.label === '握持');
  const wearVariant = weaponVariants.find((variant) => variant.label === '佩戴');
  const selectedVariant = weaponVariants.find((variant) => variant.name === selectedWeaponName);
  const currentMode = selectedVariant?.label === '佩戴' ? '佩戴' : '握持';
  const nextVariant = currentMode === '佩戴' ? holdVariant : wearVariant;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'equipment-mode-button';
  const iconUrl = currentMode === '佩戴' ? weaponHoldIconUrl : weaponWearIconUrl;
  button.innerHTML = `<img src="${iconUrl}" alt="" />`;
  const hasWeapon = Boolean(requestedWeaponName && selectedVariant);
  button.disabled = !hasWeapon || !nextVariant;
  button.title = hasWeapon
    ? `${currentMode}中，点击切换为${currentMode === '佩戴' ? '握持' : '佩戴'}`
    : '选择武器后切换握持/佩戴';
  button.setAttribute('aria-label', button.title);
  if (nextVariant) button.dataset.equipName = nextVariant.name;
  modes.replaceChildren(button);
  weaponVariants.forEach((variant) => { variant.group.visible = variant.name === selectedWeaponName; });
}

function clearEquipmentGroups(): void {
  for (const group of equipmentGroups) {
    group.traverse((child) => {
      if (child instanceof THREE.Mesh) (child.material as THREE.Material).dispose();
      if (child instanceof THREE.Sprite) {
        if (child.userData.ownsMap) child.material.map?.dispose();
        child.material.dispose();
      }
    });
    group.removeFromParent();
  }
  equipmentGroups = [];
  equipmentGfxUpdates = [];
  equipmentGfxTime = 0;
}

async function loadEquipmentTemplate(path: string): Promise<{ config: CharacterConfig; materials: Map<string, MaterialEntry> }> {
  let cached = equipmentTemplateCache.get(path);
  if (!cached) {
    cached = parseCharacter(path).then(async (config) => ({ config, materials: await parseMaterials(config.materialFile) }));
    equipmentTemplateCache.set(path, cached);
    cached.catch(() => equipmentTemplateCache.delete(path));
  }
  return cached;
}

function findNamedEntry<T>(entries: Map<string, T>, name: string): T | undefined {
  return entries.get(name) ?? [...entries].find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];
}

async function makeEquipmentMesh(part: ModelEntry, materials: Map<string, MaterialEntry>): Promise<{ mesh: THREE.Mesh; warning?: string }> {
  const geometry = await loadGeometry(part.meshFile);
  const materialEntry = findNamedEntry(materials, part.materialName);
  let texture: THREE.CompressedTexture | null = null;
  let warning = '';
  if (part.materialName && !materialEntry) warning = `${part.name} 找不到材质 ${part.materialName}`;
  if (materialEntry?.textureFile) {
    try { texture = await loadTexture(materialEntry.textureFile); }
    catch { warning = `${part.name} 的贴图无法读取：${materialEntry.textureFile}`; }
  }
  const material = new THREE.MeshLambertMaterial({
    map: texture,
    color: materialEntry ? new THREE.Color(...materialEntry.diffuse) : new THREE.Color(0x91a89d),
    side: part.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    fog: false,
  });
  if (texture) applyDarkTextureLift(material, textureToneCache.get(texture) ?? 1);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = part.name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return { mesh, warning: warning || undefined };
}

async function loadConfiguredEquipment(entry: EquipEntry, config: CharacterConfig, skeleton: THREE.Skeleton,
  generation: number): Promise<{ group: THREE.Group | null; warnings: string[] }> {
  const warnings: string[] = [];
  const hinge = [...config.hingePoints.values()].find((item) => item.name.toLowerCase() === entry.hingePointName.toLowerCase());
  const bone = hinge && skeleton.bones[hinge.boneId];
  if (!hinge || !bone) return { group: null, warnings: [`${entry.name} 找不到骨骼挂点 ${entry.hingePointName}`] };
  if (!entry.templateFile || !entry.parts.length) return { group: null, warnings: [`${entry.name} 缺少模板或部件配置`] };
  const template = await loadEquipmentTemplate(entry.templateFile);
  if (generation !== loadGeneration) throw new Error('obsolete-load');
  const effectParts = entry.parts.map((name) => findNamedEntry(template.config.gfxs, name));
  if (effectParts.length && effectParts.every(Boolean)) {
    const staticParts = entry.parts.map((name) => name.replace(/^x_/i, 'm_'));
    try {
      const previews = await Promise.all(effectParts.map((part) => loadGfxPreview(part!.file, loadTexture)));
      if (generation !== loadGeneration) throw new Error('obsolete-load');
      const hingeGroup = new THREE.Group();
      hingeGroup.name = `${entry.name}: ${hinge.name}`;
      hingeGroup.position.fromArray(hinge.translation);
      hingeGroup.quaternion.fromArray(hinge.rotation).normalize();
      const equipGroup = new THREE.Group();
      equipGroup.position.fromArray(entry.translation);
      equipGroup.quaternion.fromArray(entry.rotation).normalize();
      equipGroup.scale.setScalar(entry.scaling);
      hingeGroup.add(equipGroup);
      for (const name of staticParts) {
        const part = findNamedEntry(template.config.models, name);
        if (!part) continue;
        try {
          const result = await makeEquipmentMesh(part, template.materials);
          if (generation !== loadGeneration) throw new Error('obsolete-load');
          equipGroup.add(result.mesh);
          if (result.warning) warnings.push(result.warning);
        } catch (error) {
          if ((error as Error).message === 'obsolete-load') throw error;
          warnings.push(`${entry.name} 的普通模型 ${name} 无法载入`);
        }
      }
      previews.forEach((preview, index) => {
        const gfx = effectParts[index]!;
        const gfxGroup = new THREE.Group();
        gfxGroup.position.fromArray(gfx.translation);
        gfxGroup.quaternion.fromArray(gfx.rotation).normalize();
        gfxGroup.scale.setScalar(gfx.scaling);
        gfxGroup.add(preview.group);
        equipGroup.add(gfxGroup);
        equipmentGfxUpdates.push(preview.update);
        if (preview.skippedLayers) warnings.push(`${entry.name} 的 ${preview.skippedLayers} 个网格特效层暂不支持`);
      });
      bone.add(hingeGroup);
      equipmentGroups.push(hingeGroup);
      return { group: hingeGroup, warnings };
    } catch (error) {
      if ((error as Error).message === 'obsolete-load') throw error;
      warnings.push(`${entry.name} 的 GFX 无法载入：${error instanceof Error ? error.message : String(error)}`);
    }
    const fallback = [...config.equips.values()].find((candidate) =>
      candidate.name !== entry.name
      && candidate.templateFile === entry.templateFile
      && candidate.hingePointName.toLowerCase() === entry.hingePointName.toLowerCase()
      && candidate.parts.length === staticParts.length
      && candidate.parts.every((name, index) => name.toLowerCase() === staticParts[index].toLowerCase())
      && candidate.parts.every((name) => findNamedEntry(template.config.models, name)),
    );
    if (fallback) {
      const loaded = await loadConfiguredEquipment(fallback, config, skeleton, generation);
      return { group: loaded.group, warnings: [
        `${entry.name} 当前以普通武器 ${fallback.name} 预览`,
        ...warnings,
        ...loaded.warnings,
      ] };
    }
    const staticModels = staticParts.map((name) => findNamedEntry(template.config.models, name));
    if (staticModels.every(Boolean)) {
      const hingeGroup = new THREE.Group();
      hingeGroup.name = `${entry.name}: ${hinge.name}`;
      hingeGroup.position.fromArray(hinge.translation);
      hingeGroup.quaternion.fromArray(hinge.rotation).normalize();
      const equipGroup = new THREE.Group();
      equipGroup.position.fromArray(entry.translation);
      equipGroup.quaternion.fromArray(entry.rotation).normalize();
      equipGroup.scale.setScalar(entry.scaling);
      hingeGroup.add(equipGroup);
      for (const part of staticModels) {
        const result = await makeEquipmentMesh(part!, template.materials);
        if (generation !== loadGeneration) throw new Error('obsolete-load');
        equipGroup.add(result.mesh);
        if (result.warning) warnings.push(result.warning);
      }
      bone.add(hingeGroup);
      equipmentGroups.push(hingeGroup);
      return { group: hingeGroup, warnings: [`${entry.name} 当前以普通模型预览`, ...warnings] };
    }
    return { group: null, warnings: [...warnings, `${entry.name} 仅引用 GFX 特效，没有可用的普通模型`] };
  }
  const hingeGroup = new THREE.Group();
  hingeGroup.name = `${entry.name}: ${hinge.name}`;
  hingeGroup.position.fromArray(hinge.translation);
  hingeGroup.quaternion.fromArray(hinge.rotation).normalize();
  const equipGroup = new THREE.Group();
  equipGroup.position.fromArray(entry.translation);
  equipGroup.quaternion.fromArray(entry.rotation).normalize();
  equipGroup.scale.setScalar(entry.scaling);
  hingeGroup.add(equipGroup);
  // Some fabao equips list only a cloth shell and a GFX. The matching static
  // PMF is defined in the shared template but omitted from Equip itself.
  const hasGfxPart = entry.parts.some((name) => findNamedEntry(template.config.gfxs, name));
  const hasModelPart = entry.parts.some((name) => findNamedEntry(template.config.models, name));
  if (hasGfxPart && !hasModelPart) {
    const addedModels = new Set<string>();
    for (const name of entry.parts) {
      const cloth = findNamedEntry(template.config.cloths, name);
      if (!cloth) continue;
      const bodyMesh = cloth.meshFile.replace(/[a-z](?=\.pmf$)/i, '');
      const body = [...template.config.models.values()].find((model) =>
        model.meshFile.toLowerCase() === bodyMesh.toLowerCase()
        && model.materialName.toLowerCase() === cloth.materialName.toLowerCase());
      if (!body || addedModels.has(body.name)) continue;
      addedModels.add(body.name);
      try {
        const result = await makeEquipmentMesh(body, template.materials);
        if (generation !== loadGeneration) throw new Error('obsolete-load');
        equipGroup.add(result.mesh);
        if (result.warning) warnings.push(result.warning);
      } catch (error) {
        if ((error as Error).message === 'obsolete-load') throw error;
        warnings.push(`${entry.name} 的主体 ${body.name} 无法载入`);
      }
    }
  }
  for (const name of entry.parts) {
    const gfx = findNamedEntry(template.config.gfxs, name);
    if (gfx) {
      try {
        const preview = await loadGfxPreview(gfx.file, loadTexture);
        if (generation !== loadGeneration) throw new Error('obsolete-load');
        const gfxGroup = new THREE.Group();
        gfxGroup.position.fromArray(gfx.translation);
        gfxGroup.quaternion.fromArray(gfx.rotation).normalize();
        gfxGroup.scale.setScalar(gfx.scaling);
        gfxGroup.add(preview.group);
        equipGroup.add(gfxGroup);
        equipmentGfxUpdates.push(preview.update);
        if (preview.skippedLayers) warnings.push(`${entry.name} 的 ${preview.skippedLayers} 个网格特效层暂不支持`);
      } catch (error) {
        if ((error as Error).message === 'obsolete-load') throw error;
        warnings.push(`${entry.name} 的 GFX ${name} 无法载入：${error instanceof Error ? error.message : String(error)}`);
      }
      continue;
    }
    const part = findNamedEntry(template.config.models, name) ?? findNamedEntry(template.config.cloths, name);
    if (!part) { warnings.push(`${entry.name} 的部件 ${name} 未在共享模板中找到`); continue; }
    try {
      const result = await makeEquipmentMesh(part, template.materials);
      if (generation !== loadGeneration) throw new Error('obsolete-load');
      equipGroup.add(result.mesh);
      if (result.warning) warnings.push(result.warning);
      if (findNamedEntry(template.config.cloths, name)) warnings.push(`${name} 以静态网格显示，暂不模拟布料运动`);
    } catch (error) {
      if ((error as Error).message === 'obsolete-load') throw error;
      warnings.push(`${entry.name} 的部件 ${name} 无法载入：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (!equipGroup.children.length) return { group: null, warnings: [`${entry.name} 没有可显示的部件`, ...warnings] };
  bone.add(hingeGroup);
  equipmentGroups.push(hingeGroup);
  return { group: hingeGroup, warnings };
}

async function assembleEquipment(config: CharacterConfig, skeleton: THREE.Skeleton, generation: number): Promise<void> {
  clearEquipmentGroups();
  weaponVariants = [];
  loadedFabaoName = '';
  if (!requestedWeaponName && !requestedFabaoName) {
    updateWeaponVariantDisplay();
    $<HTMLElement>('#equipment-warning').hidden = true;
    return;
  }
  const warnings: string[] = [];
  const entries = [...config.equips.values()];
  const findEquip = (name: string) => entries.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
  if (requestedWeaponName) {
    const requested = findEquip(requestedWeaponName);
    if (!requested) warnings.push(`武器 ${requestedWeaponName} 未在当前角色 CCT 中找到`);
    else {
      const candidates = weaponFamily(requested, config);
      for (const entry of candidates) {
        try {
          const loaded = await loadConfiguredEquipment(entry, config, skeleton, generation);
          warnings.push(...loaded.warnings);
          if (loaded.group) weaponVariants.push({ name: entry.name, label: equipVariantLabel(entry), group: loaded.group });
        } catch (error) {
          if ((error as Error).message === 'obsolete-load') throw error;
          warnings.push(`武器 ${entry.name} 无法载入：${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (!weaponVariants.length) warnings.push(`武器 ${requestedWeaponName} 没有可显示的状态`);
      else {
        if (!weaponVariants.some((variant) => variant.name === selectedWeaponName)) selectedWeaponName = weaponVariants[0].name;
      }
    }
  }
  if (requestedFabaoName) {
    const entry = findEquip(requestedFabaoName);
    if (!entry) warnings.push(`法宝 ${requestedFabaoName} 未在当前角色 CCT 中找到`);
    else {
      try {
        const loaded = await loadConfiguredEquipment(entry, config, skeleton, generation);
        warnings.push(...loaded.warnings);
        if (loaded.group) loadedFabaoName = entry.name;
      } catch (error) {
        if ((error as Error).message === 'obsolete-load') throw error;
        warnings.push(`法宝 ${entry.name} 无法载入：${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
  if (generation !== loadGeneration) throw new Error('obsolete-load');
  updateWeaponVariantDisplay();
  setText('#equipment-warning', warnings.join('；'));
  $<HTMLElement>('#equipment-warning').hidden = warnings.length === 0;
}

async function refreshEquipmentSelection(): Promise<void> {
  if (!activeConfig || !activeSkeleton) return;
  const generation = ++loadGeneration;
  renderEquipmentChoices();
  await assembleEquipment(activeConfig, activeSkeleton, generation);
}

async function assembleParts(): Promise<void> {
  if (!activeConfig || !skeletonData) return;
  const generation = ++loadGeneration;
  clearCharacterParticles();
  clearModel();
  setLoadState('正在装配所选部件');
  const [standardMeshes, customLowPolyMeshes, uploadedMeshes] = await Promise.all([
    Promise.all([...enabledParts].sort(compareOutfitLayers).map((name) => makeMesh(name, generation))),
    customLowPolyEnabled ? makeCustomLowPolyMeshes(generation) : Promise.resolve([]),
    uploadedModelVariant ? makeUploadedModelMeshes(generation) : Promise.resolve([]),
  ]);
  const meshes = [...standardMeshes, ...customLowPolyMeshes, ...uploadedMeshes]
    .sort((a, b) => compareOutfitLayers(a.name, b.name));
  if (generation !== loadGeneration) return;
  const rig = createRig(skeletonData);
  activeSkeleton = rig.skeleton;
  modelRoot.add(...meshes);
  modelRoot.updateMatrixWorld(true);
  meshes.forEach((mesh) => mesh.bind(rig.skeleton, new THREE.Matrix4()));
  meshes.forEach((mesh) => {
    // Paired 10x body and 00x garment entries often share identical PMF geometry.
    // Explicit draw order lets the garment material win at equal depth.
    mesh.renderOrder = outfitLayerOrder(mesh.name);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  });
  try { await assembleCharacterParticles(activeConfig, rig.skeleton, generation); }
  catch (error) {
    if ((error as Error).message === 'obsolete-load') return;
    throw error;
  }
  try { await assembleEquipment(activeConfig, rig.skeleton, generation); }
  catch (error) {
    if ((error as Error).message === 'obsolete-load') return;
    throw error;
  }
  modelRoot.scale.setScalar(activeConfig.scaling || 1);
  modelRoot.updateMatrixWorld(true);
  skeletonHelper = new THREE.SkeletonHelper(rig.root);
  skeletonHelper.visible = skeletonVisible;
  (skeletonHelper.material as THREE.LineBasicMaterial).color.set(0x91c8ae);
  modelRoot.add(skeletonHelper);
  mixer = new THREE.AnimationMixer(modelRoot);
  renderEquipmentChoices();
  setLoadState('');
  fitCamera();
  updatePlaygroundButton();
  updateExportButton();
}

async function loadEntry(entry: ModelCatalogEntry, requestedParts?: string[], configPath = entry.config,
  requestedAnimations?: string[], requestedCustomize = '00'): Promise<void> {
  const generation = ++loadGeneration;
  selectedWeaponName = requestedWeaponName;
  defaultPantsAutoHidden = false;
  activeEntry = entry;
  $<HTMLElement>('#equipment-section').hidden = !entry.id.toLowerCase().startsWith('zj_');
  activeConfig = null;
  skeletonData = null;
  customLowPolyEnabled = false;
  replacedLowPolyPart = false;
  savedModelVariants = [];
  selectedModelVariant = 'original';
  editingModelVariant = '';
  uploadedModelVariant = null;
  uploadedModelParts = [];
  replacedUploadedParts = new Set();
  enabledParticles = new Set();
  $('#model-variant-list').innerHTML = '';
  showModelFileError('');
  updateModelFileButtons();
  $<HTMLDivElement>('#model-error').hidden = true;
  document.querySelectorAll('#model-list .model-button').forEach((button) => button.classList.toggle('active', (button as HTMLElement).dataset.id === entry.id));
  setText('#model-name', entry.id);
  $('#part-list').innerHTML = '';
  $<HTMLInputElement>('#part-search').value = '';
  $<HTMLInputElement>('#part-search').hidden = true;
  $<HTMLInputElement>('#particle-search').value = '';
  $('#particle-list').innerHTML = '';
  $<HTMLElement>('#particle-section').hidden = true;
  $('#gfx-warning').classList.remove('visible');
  setText('#part-summary', '');
  $<HTMLSelectElement>('#animation-select').innerHTML = '';
  logicalAnimations = [];
  updateExportButton();
  hideAnimationDuplicates = true;
  setText('#animation-summary', '—');
  setText('#duplicate-toggle-label', '隐藏重复 (0)');
  $<HTMLButtonElement>('#toggle-animation-duplicates').dataset.mode = 'hidden';
  setLoadState(`正在检读 ${entry.id}`);
  clearModel();
  renderEquipmentChoices();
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
    const particlesByLowerName = new Map(config.particles.map((particle) => [particle.name.toLowerCase(), particle.name]));
    enabledParticles = new Set(requestedParts.flatMap((name) => {
      const particleName = particlesByLowerName.get(name.toLowerCase());
      return particleName ? [particleName] : [];
    }));
  } else {
    enabledParts = chooseDefaultParts(config);
    enabledParticles = new Set();
  }
  syncDefaultPantsWithSkirt();
  addDefaultBelt(entry, config, enabledParts);
  loadBuiltinModelPreference();
  try {
    const response = await fetch(`/api/custom-models?model=${encodeURIComponent(entry.id)}`);
    if (!response.ok) throw new Error(`读取自定义模型失败（${response.status}）`);
    savedModelVariants = await response.json() as CustomModelVariant[];
  } catch (error) {
    showModelFileError(error instanceof Error ? error.message : String(error));
  }
  if (generation !== loadGeneration) return;
  if (requestedCustomize !== '00') {
    const variant = savedModelVariants[Number(requestedCustomize) - 1];
    if (!variant) throw new Error(`模型 ${entry.id} 没有编号 ${requestedCustomize} 的自定义模型`);
    const sourceScene = await loadCustomPartScene(variant.url, generation);
    if (generation !== loadGeneration) return;
    uploadedModelParts = customModelPartNames(sourceScene);
    replacedUploadedParts = new Set(uploadedModelParts.filter((name) => enabledParts.has(name)));
    replacedUploadedParts.forEach((name) => enabledParts.delete(name));
    uploadedModelVariant = variant;
    selectedModelVariant = variant.id;
  }
  renderModelChoices();
  renderPartControls();
  renderParticleControls();
  const grouped = new Map<string, { name: string; file: string }[]>();
  for (const animation of config.animations) {
    const segmented = animation.name.match(/^(.*)_(ca|hd|tk)$/i);
    const name = segmented?.[1] ?? animation.name;
    const segments = grouped.get(name) ?? [];
    segments.push(animation);
    grouped.set(name, segments);
  }
  for (const animation of customAnimationsByModel[entry.id] ?? []) {
    grouped.set(animation.name, [{ name: animation.name, file: animation.file }]);
  }
  logicalAnimations = [...grouped].map(([name, segments]) => ({ name, segments, aliasOf: entry.animationAliases?.[name] }));
  const targetAnimations = requestedAnimations?.map((name) => {
    const animation = logicalAnimations.find((item) => item.name.toLowerCase() === name.toLowerCase());
    if (!animation) throw new Error(`URL 指定的动作不存在：${name}`);
    return animation;
  });
  if (targetAnimations?.some((animation) => animation.aliasOf)) hideAnimationDuplicates = false;
  renderAnimationOptions();
  updatePlaygroundButton();
  await assembleParts();
  if (activeEntry === entry && activeConfig === config && activeSkeleton) {
    await assembleSkillGfxPreview(config, activeSkeleton);
  }
  if (targetAnimations?.length && activeEntry === entry && activeConfig === config) {
    await playAnimationSequence(targetAnimations);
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
      const displayLabel = label === animation.name ? label : `${label}（${animation.name}）`;
      const aliasLabel = animation.aliasOf ? animationDisplayLabel(animation.aliasOf) : '';
      const fullLabel = `${displayLabel}${aliasLabel ? ` ≈ ${aliasLabel}` : ''}`;
      return `<option value="${escapeHtml(animation.name)}" title="${escapeHtml(fullLabel)}">${escapeHtml(fullLabel)}</option>`;
    }).join('')
    : '<option value="">无动作</option>';
  const previousAnimation = logicalAnimations.find((animation) => animation.name === previous);
  const fallback = previousAnimation?.aliasOf ?? previous;
  if (visible.some((animation) => animation.name === fallback)) select.value = fallback;
  const toggle = $<HTMLButtonElement>('#toggle-animation-duplicates');
  toggle.disabled = aliases.length === 0;
  toggle.setAttribute('aria-pressed', String(hideAnimationDuplicates));
  toggle.dataset.mode = hideAnimationDuplicates ? 'hidden' : 'all';
  setText('#duplicate-toggle-label', hideAnimationDuplicates ? `隐藏重复 (${aliases.length})` : '显示所有');
  setText('#animation-summary', `${visible.length} / ${logicalAnimations.length} 个动作`);
  $<HTMLButtonElement>('#animation-play').disabled = visible.length === 0;
  $<HTMLButtonElement>('#animation-previous').disabled = visible.length < 2;
  $<HTMLButtonElement>('#animation-next').disabled = visible.length < 2;
  updateExportButton();
}

function updateExportButton(): void {
  const button = $<HTMLButtonElement>('#export-model-animation');
  button.disabled = exportPending || !activeEntry || !activeConfig || !mixer || !enabledParts.size
    || !logicalAnimations.some((animation) => animation.name === $<HTMLSelectElement>('#animation-select').value)
    || customLowPolyEnabled || uploadedModelVariant !== null;
  button.dataset.state = exportPending ? 'loading' : 'idle';
  button.setAttribute('aria-busy', String(exportPending));
  button.setAttribute('aria-label', exportPending ? '正在生成 Blender 动画工程' : '下载动画');
  button.title = exportPending ? '正在生成 Blender 动画工程' : customLowPolyEnabled || uploadedModelVariant
    ? '当前自定义部件暂不支持此导出方式' : '下载可在 Blender 中直接编辑的动画工程';
}

function animationDisplayLabel(name: string): string {
  const customLabel = customAnimationsByModel[activeEntry?.id ?? '']?.find((item) => item.name === name)?.label;
  if (customLabel) return customLabel;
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
  if (file.endsWith('.glb')) {
    const gltf = await gltfLoader.loadAsync(file);
    const source = gltf.animations[0];
    if (!source) throw new Error(`GLB 中没有动作：${file}`);
    const boneNames = new Map(skeletonData.bones.map((bone) => [bone.name.replaceAll(' ', '_'), bone.name]));
    const tracks = source.tracks.map((track) => {
      const dot = track.name.lastIndexOf('.');
      const boneName = boneNames.get(track.name.slice(0, dot));
      if (dot < 0 || !boneName) throw new Error(`自定义动作的骨骼不匹配：${track.name}`);
      const mapped = track.clone();
      mapped.name = `${boneName}${track.name.slice(dot)}`;
      return mapped;
    });
    const clip = new THREE.AnimationClip(name, source.duration, tracks);
    animationCache.set(file, clip);
    return clip;
  }
  const response = await fetch(file);
  if (!response.ok) throw new Error(`动作读取失败：${file} (${response.status})`);
  const clip = parsePaf(await response.arrayBuffer(), skeletonData, name);
  animationCache.set(file, clip);
  return clip;
}

function findLocomotion(prefix: 'zl' | 'pb' | 'xx'): LogicalAnimation | undefined {
  return logicalAnimations.find((animation) => animation.name.toLowerCase() === `${prefix}01` && !animation.aliasOf)
    ?? logicalAnimations.find((animation) => new RegExp(`^${prefix}\\d`, 'i').test(animation.name) && !animation.aliasOf)
    ?? logicalAnimations.find((animation) => animation.name.toLowerCase() === `${prefix}01`)
    ?? logicalAnimations.find((animation) => new RegExp(`^${prefix}\\d`, 'i').test(animation.name));
}

function findExactAnimation(name: string): LogicalAnimation | undefined {
  const normalized = name.toLowerCase();
  return logicalAnimations.find((animation) => animation.name.toLowerCase() === normalized && !animation.aliasOf)
    ?? logicalAnimations.find((animation) => animation.name.toLowerCase() === normalized);
}

function findPlaygroundGaits(): { walk?: LogicalAnimation; run?: LogicalAnimation } {
  const walk = findLocomotion('zl');
  const run = scenePreviewPlayground
    ? logicalAnimations.find((animation) => animation.name.toLowerCase() === 'pb01') ?? findLocomotion('pb')
    : findLocomotion('pb');
  return {
    walk: walk?.aliasOf?.toLowerCase() === run?.name.toLowerCase() ? undefined : walk,
    run: run?.aliasOf?.toLowerCase() === walk?.name.toLowerCase() ? undefined : run,
  };
}

function findJump(): LogicalAnimation | undefined {
  return logicalAnimations.find((animation) => animation.name.toLowerCase() === 'ty01' && !animation.aliasOf)
    ?? logicalAnimations.find((animation) => /^ty\d/i.test(animation.name) && !animation.aliasOf)
    ?? logicalAnimations.find((animation) => animation.name.toLowerCase() === 'ty01')
    ?? logicalAnimations.find((animation) => /^ty\d/i.test(animation.name));
}

function updatePlaygroundButton(): void {
  const button = $<HTMLButtonElement>('#toggle-playground');
  const { walk, run } = findPlaygroundGaits();
  const available = Boolean(activeConfig && mixer && (walk || run));
  button.disabled = !playgroundActive && (!available || playgroundLoading);
  button.textContent = playgroundLoading ? '正在准备 Playground…' : playgroundActive ? '退出 Playground ↙' : '进入 Playground ↗';
  button.removeAttribute('title');
  if (available) button.removeAttribute('aria-description');
  else button.setAttribute('aria-description', '当前模型缺少走路和跑步动作');
  button.setAttribute('aria-pressed', String(playgroundActive));
}

async function prepareAnimation(animation: LogicalAnimation, activeMixer: THREE.AnimationMixer): Promise<PreparedAnimation> {
  const clips = await Promise.all(animation.segments.map((item) => loadAnimation(item.file, item.name)));
  const trackMap = new Map(clips.flatMap((clip) => clip.tracks).map((track) => [track.name, track]));
  const durations = clips.map((item) => item.duration);
  // Split attack files may have a longer head track than the hand/body strike.
  const duration = /^gj\d/i.test(animation.name) ? Math.min(...durations) : Math.max(...durations);
  const clip = clips.length === 1
    ? clips[0]
    : new THREE.AnimationClip(animation.name, duration, [...trackMap.values()]);
  return { name: animation.name, clip, action: activeMixer.clipAction(clip) };
}

function setPlaygroundMotion(motion: PlaygroundMotion): void {
  if (!playgroundActive || !playgroundAnimations || motion === playgroundMotion) return;
  playgroundMotion = motion;
  const animation = playgroundAnimations[motion];
  if (!animation) {
    currentAction?.stop();
    currentAction = null;
    currentClip = null;
    sequenceClips = [];
    setPlayButtonState('play');
    return;
  }
  sequenceClips = [animation];
  startSequenceClip(0);
  if (['jump', 'flyEnter'].includes(motion) && currentAction) {
    currentAction.setLoop(THREE.LoopOnce, 1);
    currentAction.clampWhenFinished = true;
  }
}

function updatePlaygroundMovementMotion(): void {
  if (!playgroundActive || !playgroundAnimations || playgroundOneShot) return;
  if (playgroundFlying) {
    setText('#playground-move-label', '飞行');
    setPlaygroundMotion('fly');
    return;
  }
  const moving = movementPressed('KeyW') !== movementPressed('KeyS')
    || movementPressed('KeyA') !== movementPressed('KeyD')
    || movementVelocity.lengthSq() > 0.01;
  const motion = usePlaygroundRun() ? 'run' : playgroundAnimations.walk ? 'walk' : 'run';
  setText('#playground-move-label', motion === 'run' ? '跑步' : '行走');
  setPlaygroundMotion(moving ? motion : 'idle');
}

function usePlaygroundRun(): boolean {
  return Boolean(playgroundAnimations?.run && (!playgroundAnimations.walk || playgroundFlightSprint));
}

function setPlaygroundLayout(active: boolean): void {
  $('.shell').classList.toggle('playground-mode', active);
  $('.workspace').classList.toggle('playground-mode', active);
  playgroundUiVisible = true;
  $('.workspace').classList.remove('playground-ui-hidden');
  $('.workspace').classList.remove('playground-map-revealed');
  $('.workspace').classList.remove('playground-help-revealed');
  $<HTMLSelectElement>('#scene-character-select').disabled = active;
  const masthead = $<HTMLElement>('.masthead');
  masthead.inert = active;
  masthead.setAttribute('aria-hidden', String(active));
  for (const selector of ['.catalogue', '.inspector']) {
    const sidebar = $<HTMLElement>(selector);
    sidebar.inert = active;
    sidebar.setAttribute('aria-hidden', String(active));
  }
  const card = $<HTMLElement>('#playground-controls');
  card.hidden = !active;
  card.inert = !active;
  $<HTMLElement>('#playground-keybar').hidden = !active;
  const mapCard = $<HTMLElement>('#playground-map');
  mapCard.hidden = !active || scenePreviewPlayground;
  mapCard.inert = !active || scenePreviewPlayground;
}

function setPlaygroundControlsCollapsed(collapsed: boolean): void {
  $('#playground-controls').classList.toggle('is-collapsed', collapsed);
  const button = $<HTMLButtonElement>('#playground-controls-tab');
  button.textContent = collapsed ? '帮助 (H)' : '›';
  button.setAttribute('aria-label', collapsed ? '展开帮助（H）' : '收起帮助（H）');
  button.setAttribute('aria-expanded', String(!collapsed));
  $<HTMLElement>('#playground-controls-body').inert = collapsed;
  if (!collapsed) setPlaygroundMapCollapsed(true);
}

function setPlaygroundMapCollapsed(collapsed: boolean): void {
  const card = $('#playground-map');
  card.classList.toggle('is-collapsed', collapsed);
  const button = $<HTMLButtonElement>('#playground-map-toggle');
  button.setAttribute('aria-expanded', String(!collapsed));
  button.setAttribute('aria-label', collapsed ? '展开地图选择（M）' : '收起地图选择（M）');
  $<HTMLElement>('#playground-map-body').inert = collapsed;
  if (!collapsed) setPlaygroundControlsCollapsed(true);
}

function updatePlaygroundMapSelection(): void {
  setText('#playground-map-current', selectedPlaygroundMap === 'empty' ? '空白世界'
    : selectedPlaygroundMap === 'fb_xiaosangcun' ? '小桑村'
      : selectedPlaygroundMap === 'fb_menpai' ? '门派广场'
        : selectedPlaygroundMap === 'fb_nverguo' ? '女儿国' : thirdPartyMapConfigs[selectedPlaygroundMap].name);
  for (const option of document.querySelectorAll<HTMLButtonElement>('.playground-map-option')) {
    option.setAttribute('aria-pressed', String(option.dataset.map === selectedPlaygroundMap));
  }
}

function startPlaygroundAction(motion: 'jump'): void {
  if (!playgroundActive || playgroundFlying || !playgroundAnimations?.[motion] || playgroundOneShot) return;
  playgroundOneShot = motion;
  setPlaygroundMotion(motion);
}

function rotatePlaygroundCamera(deltaX: number, deltaY: number): void {
  if (!playgroundActive || (!deltaX && !deltaY)) return;
  viewTransition = null;
  cameraLookOffset.copy(camera.position).sub(controls.target);
  cameraLookSpherical.setFromVector3(cameraLookOffset);
  cameraLookSpherical.theta -= deltaX * playgroundLookSensitivity;
  cameraLookSpherical.phi = THREE.MathUtils.clamp(
    cameraLookSpherical.phi - deltaY * playgroundLookSensitivity,
    0.12, Math.PI - 0.12,
  );
  camera.position.copy(controls.target).add(cameraLookOffset.setFromSpherical(cameraLookSpherical));
  keepPlaygroundCameraAboveTerrain();
  camera.lookAt(controls.target);
}

function sceneSafeCameraDistance(requestedDistance: number): number {
  if (!sceneBackgroundLoaded || !sceneTerrainHeight) return requestedDistance;
  const direction = camera.position.clone().sub(controls.target).normalize();
  if (cameraProbeRequestedDistance === requestedDistance
    && cameraProbeOrigin.distanceToSquared(controls.target) < 0.000001
    && cameraProbeDirection.distanceToSquared(direction) < 0.000001) return cameraProbeSafeDistance;
  const sample = new THREE.Vector3();
  const steps = Math.max(12, Math.ceil(requestedDistance / 0.15));
  let safeDistance = requestedDistance;
  for (let index = 1; index <= steps; index++) {
    const distance = requestedDistance * index / steps;
    sample.copy(controls.target).addScaledVector(direction, distance);
    const ground = sceneTerrainHeight(sample.x, sample.z);
    if (ground !== undefined && sample.y < ground + 0.22) {
      safeDistance = Math.max(0.08, requestedDistance * (index - 1) / steps);
      break;
    }
  }
  const localOrigin = controls.target.clone();
  if (sceneCollisionMirrored) localOrigin.x *= -1;
  const localDirection = direction.clone();
  if (sceneCollisionMirrored) localDirection.x *= -1;
  const obstruction = sceneCameraObstructionDistance(sceneColliders, localOrigin, localDirection, safeDistance);
  if (obstruction < safeDistance - 0.0001) safeDistance = Math.max(0.08, obstruction - 0.35);
  cameraProbeOrigin.copy(controls.target);
  cameraProbeDirection.copy(direction);
  cameraProbeRequestedDistance = requestedDistance;
  cameraProbeSafeDistance = safeDistance;
  return safeDistance;
}

function keepPlaygroundCameraAboveTerrain(): void {
  if (!playgroundActive || !sceneBackgroundLoaded || !sceneTerrainHeight) return;
  const currentDistance = camera.position.distanceTo(controls.target);
  const safeDistance = sceneSafeCameraDistance(playgroundZoomTargetDistance ?? currentDistance);
  if (currentDistance > safeDistance) {
    camera.position.sub(controls.target).multiplyScalar(safeDistance / currentDistance).add(controls.target);
  }
}

function setPlaygroundControlsDisabled(disabled: boolean): void {
  for (const selector of ['#animation-select', '#animation-play', '#animation-previous', '#animation-next', '#animation-progress', '#toggle-animation-duplicates']) {
    $<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>(selector).disabled = disabled;
  }
  if (!disabled) renderAnimationOptions();
}

function placePlaygroundModelOnTerrain(): void {
  const home = getPlaygroundHome();
  if (!sceneBackgroundLoaded || !sceneTerrainHeight) {
    if (home) modelRoot.position.set(home.x, home.y, home.z);
    return;
  }
  const bounds = new THREE.Box3().setFromObject(modelRoot);
  const footOffset = -bounds.min.y + 0.04;
  let spawnX = home?.x ?? sceneSpawn.x;
  let spawnZ = home?.z ?? sceneSpawn.z;
  let ground = sceneTerrainHeight(spawnX, spawnZ);
  if (ground === undefined && home) {
    spawnX = sceneSpawn.x;
    spawnZ = sceneSpawn.z;
    ground = sceneTerrainHeight(spawnX, spawnZ);
  }
  if (ground === undefined) return;
  playgroundGroundOffset = footOffset;
  modelRoot.position.set(spawnX, ground + footOffset, spawnZ);
  // The skeleton helper can extend well beyond the visible body, so its box
  // is not a reliable camera target. A low torso target frames the character.
  playgroundSceneViewHeight = 1.0;
}

function playgroundHomeKey(): string {
  const map = scenePreviewPlayground && selectedSceneName ? selectedSceneName : selectedPlaygroundMap;
  return `${playgroundHomeStoragePrefix}${map}`;
}

function getPlaygroundHome(): { x: number; y: number; z: number } | null {
  try {
    const value = localStorage.getItem(playgroundHomeKey());
    if (!value) return null;
    const home = JSON.parse(value) as { x?: unknown; y?: unknown; z?: unknown };
    if (typeof home.x !== 'number' || !Number.isFinite(home.x)
      || typeof home.y !== 'number' || !Number.isFinite(home.y)
      || typeof home.z !== 'number' || !Number.isFinite(home.z)) return null;
    return { x: home.x, y: home.y, z: home.z };
  } catch {
    return null;
  }
}

function savePlaygroundHome(position: THREE.Vector3): boolean {
  try {
    localStorage.setItem(playgroundHomeKey(), JSON.stringify({ x: position.x, y: position.y, z: position.z }));
    return true;
  } catch {
    return false;
  }
}

function clearPlaygroundHome(): boolean {
  try {
    localStorage.removeItem(playgroundHomeKey());
    return true;
  } catch {
    return false;
  }
}

function maskTerrainUnderBuildingFloors(terrain: THREE.Group, surfaces: SceneSurfaceIndex): void {
  for (const mesh of terrain.children) {
    if (!(mesh instanceof THREE.Mesh)) continue;
    const distanceLod = mesh.userData.distanceLod as { medium: THREE.BufferGeometry; low: THREE.BufferGeometry } | undefined;
    const geometries = [mesh.geometry as THREE.BufferGeometry, ...(distanceLod ? [distanceLod.medium, distanceLod.low] : [])];
    for (const geometry of geometries) {
      const positions = geometry.getAttribute('position');
      const indices = geometry.getIndex();
      if (!indices) continue;
      const kept: number[] = [];
      for (let i = 0; i < indices.count; i += 3) {
        const a = indices.getX(i), b = indices.getX(i + 1), c = indices.getX(i + 2);
        const x = mesh.position.x + (positions.getX(a) + positions.getX(b) + positions.getX(c)) / 3;
        const z = mesh.position.z + (positions.getZ(a) + positions.getZ(b) + positions.getZ(c)) / 3;
        const y = (positions.getY(a) + positions.getY(b) + positions.getY(c)) / 3;
        const covered = sceneSurfaceHeightAt(surfaces, x, z, y, 1.5, 1.0, true) !== undefined
          && [a, b, c].every((vertex) => sceneSurfaceHeightAt(surfaces,
            mesh.position.x + positions.getX(vertex), mesh.position.z + positions.getZ(vertex),
            positions.getY(vertex), 1.5, 1.0, true) !== undefined);
        if (!covered) kept.push(a, b, c);
      }
      geometry.setIndex(kept);
    }
  }
}

async function loadXiaosangScene(): Promise<void> {
  if (sceneAssetsReady) return;
  if (sceneLoadPromise) return sceneLoadPromise;
  sceneLoadPromise = (async () => {
    const environment = new THREE.Group();
    environment.name = 'fb_xiaosangcun environment';
    environment.scale.x = -1;
    const atmosphere = await loadSceneAtmosphere();
    environment.add(atmosphere.sky);
    const { group, tiles, centerX, centerZ, center, heightAt, updateLod } = await loadSceneTerrain('fb_xiaosangcun', { distanceLod: true });
    environment.add(group);
    const water = await loadSceneWater('fb_xiaosangcun', tiles, centerX, centerZ);
    environment.add(water.group);
    const objectSceneName = new URLSearchParams(window.location.search).get('scene')?.trim() || 'fb_xiaosangcun';
    const objects = await loadPlaygroundSceneObjects(objectSceneName, tiles, centerX, centerZ, sceneSpawn, group);
    environment.add(objects.group);
    environment.visible = false;
    scene.add(environment);
    xiaosangSceneRoot = environment;
    xiaosangTerrainHeight = (x, z) => heightAt(-x, z);
    xiaosangTerrainLodUpdate = updateLod;
    xiaosangObjectLodGroup = objects.group;
    xiaosangColliders = objects.colliders;
    xiaosangSurfaces = objects.surfaces;
    xiaosangWindUpdate = objects.updateWind;
    xiaosangWaterUpdate = water.update;
    sceneAssetsReady = true;
    setLoadState('');
    sceneAtmosphere = atmosphere;
    scenePreviewCenter.copy(center);
  })();
  try { await sceneLoadPromise; } finally { sceneLoadPromise = null; }
}

async function loadPlaygroundSceneObjects(
  name: string,
  tiles: { x: number; z: number }[],
  centerX: number,
  centerZ: number,
  spawn: THREE.Vector3,
  terrain: THREE.Group,
): Promise<{ group: THREE.Group; colliders: SceneCollider[]; surfaces: SceneSurfaceIndex; updateWind: (time: number) => void }> {
  const group = new THREE.Group();
  group.name = `${name} streamed objects`;
  const colliders: SceneCollider[] = [];
  const surfaces: SceneSurfaceIndex = new Map();
  const windUpdates: ((time: number) => void)[] = [];
  const spawnX = Math.floor((centerX - spawn.x) / 256);
  const spawnZ = Math.floor((centerZ + spawn.z) / 256);
  const ordered = [...tiles].sort((a, b) =>
    Math.hypot(a.x - spawnX, a.z - spawnZ) - Math.hypot(b.x - spawnX, b.z - spawnZ));
  const appendTile = async (tile: { x: number; z: number }, initial: boolean) => {
    const progress = initial ? (message: string) => {
      setLoadState(message);
      const status = $<HTMLElement>('#playground-map-status');
      if (!status.hidden) status.textContent = message;
    } : () => {};
    const objects = await loadSceneObjects(name, [tile], centerX, centerZ, progress);
    if (objects.group.children.length) group.add(...objects.group.children);
    colliders.push(...objects.colliders);
    for (const [key, entries] of objects.surfaces) {
      const existing = surfaces.get(key) ?? [];
      existing.push(...entries);
      surfaces.set(key, existing);
    }
    maskTerrainUnderBuildingFloors(terrain, objects.surfaces);
    windUpdates.push(objects.updateWind);
  };
  await appendTile(ordered[0], true);
  // Enter with the spawn tile ready; fill in distant objects afterward.
  window.setTimeout(() => {
    void (async () => {
      const remaining = ordered.slice(1);
      while (remaining.length) {
        const viewerX = Math.floor((centerX - modelRoot.position.x) / 256);
        const viewerZ = Math.floor((centerZ + modelRoot.position.z) / 256);
        remaining.sort((a, b) =>
          Math.hypot(a.x - viewerX, a.z - viewerZ) - Math.hypot(b.x - viewerX, b.z - viewerZ));
        const tile = remaining.shift()!;
        try { await appendTile(tile, false); }
        catch (error) { console.warn(`${name} 地块 (${tile.x},${tile.z}) 物件加载失败`, error); }
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      }
    })();
  }, 0);
  return { group, colliders, surfaces, updateWind: (time) => { for (const update of windUpdates) update(time); } };
}

async function loadMenpaiScene(): Promise<CatalogPlaygroundScene> {
  if (menpaiScene) return menpaiScene;
  menpaiSceneLoadPromise ??= (async () => {
    const name = 'fb_menpai';
    const environment = new THREE.Group();
    environment.name = `${name} environment`;
    environment.scale.x = -1;
    const atmosphere = await loadSceneAtmosphere(name).catch(() => null);
    if (atmosphere) environment.add(atmosphere.sky);
    const terrain = await loadSceneTerrain(name, {
      distanceLod: true,
      onProgress: (done, total) => setLoadState(`正在读取门派广场地块 ${done} / ${total}`),
    });
    environment.add(terrain.group);
    const spawn = await loadSceneSpawn(name, terrain.tiles, terrain.centerX, terrain.centerZ, terrain.heightAt);
    const objects = await loadPlaygroundSceneObjects(name, terrain.tiles, terrain.centerX, terrain.centerZ, spawn.position, terrain.group);
    environment.add(objects.group);
    environment.visible = false;
    scene.add(environment);
    return {
      group: environment,
      heightAt: (x, z) => terrain.heightAt(-x, z),
      updateTerrainLod: terrain.updateLod,
      objectLodGroup: objects.group,
      colliders: objects.colliders,
      surfaces: objects.surfaces,
      spawn: spawn.position,
      atmosphere,
      updateWind: objects.updateWind,
      updateWater: () => {},
    };
  })();
  try {
    menpaiScene = await menpaiSceneLoadPromise;
    return menpaiScene;
  } finally {
    menpaiSceneLoadPromise = null;
  }
}

async function loadNverguoScene(): Promise<CatalogPlaygroundScene> {
  if (nverguoScene) return nverguoScene;
  nverguoSceneLoadPromise ??= (async () => {
    const name = 'fb_nverguo';
    const environment = new THREE.Group();
    environment.name = `${name} environment`;
    environment.scale.x = -1;
    const atmosphere = await loadSceneAtmosphere(name).catch(() => null);
    if (atmosphere) environment.add(atmosphere.sky);
    const terrain = await loadSceneTerrain(name, {
      distanceLod: true,
      onProgress: (done, total) => setLoadState(`正在读取女儿国地块 ${done} / ${total}`),
    });
    environment.add(terrain.group);
    const water = await loadSceneWater(name, terrain.tiles, terrain.centerX, terrain.centerZ);
    environment.add(water.group);
    const spawn = await loadSceneSpawn(name, terrain.tiles, terrain.centerX, terrain.centerZ, terrain.heightAt);
    const objects = await loadPlaygroundSceneObjects(name, terrain.tiles, terrain.centerX, terrain.centerZ, spawn.position, terrain.group);
    environment.add(objects.group);
    environment.visible = false;
    scene.add(environment);
    return {
      group: environment,
      heightAt: (x, z) => terrain.heightAt(-x, z),
      updateTerrainLod: terrain.updateLod,
      objectLodGroup: objects.group,
      colliders: objects.colliders,
      surfaces: objects.surfaces,
      spawn: spawn.position,
      atmosphere,
      updateWind: objects.updateWind,
      updateWater: water.update,
    };
  })();
  try {
    nverguoScene = await nverguoSceneLoadPromise;
    return nverguoScene;
  } finally {
    nverguoSceneLoadPromise = null;
  }
}

async function ensureScenePreviewObjects(): Promise<void> {
  if (!scenePreviewPlayground || !sceneEnvironmentRoot || !scenePreviewObjectTiles.length) return;
  // Only the spawn tile must be ready before movement starts. The surrounding
  // tiles are streamed in after entry instead of blocking the Playground button.
  return loadScenePreviewObjectsNear(sceneSpawn.x, sceneSpawn.z, 0);
}

function scenePreviewObjectTileAt(x: number, z: number): { x: number; z: number } {
  return {
    x: Math.floor((scenePreviewObjectCenterX - x) / 256),
    z: Math.floor((scenePreviewObjectCenterZ + z) / 256),
  };
}

function updateSceneCoordinateHud(): void {
  const container = $<HTMLDivElement>('#playground-status-hud');
  const hud = $<HTMLOutputElement>('#playground-coordinates');
  const visible = playgroundHudVisible && playgroundActive;
  hud.hidden = !visible;
  container.hidden = !visible;
  if (!visible) return;
  // Convert the centered, mirrored viewer coordinates back to the map's X/Y axes.
  const x = scenePreviewPlayground && sceneBackgroundLoaded && !selectedCustomScene
    ? scenePreviewObjectCenterX - modelRoot.position.x
    : modelRoot.position.x;
  const y = scenePreviewPlayground && sceneBackgroundLoaded && !selectedCustomScene
    ? scenePreviewObjectCenterZ + modelRoot.position.z
    : modelRoot.position.z;
  const value = `(${x.toFixed(1)}, ${y.toFixed(1)})`;
  const output = $<HTMLElement>('#playground-coordinate-value');
  if (output.textContent !== value) output.textContent = value;

  const cameraOffset = camera.position.clone().sub(controls.target);
  const distance = cameraOffset.length();
  const yaw = Math.atan2(cameraOffset.x, cameraOffset.z) * 180 / Math.PI;
  const pitch = distance > 0
    ? Math.asin(THREE.MathUtils.clamp(cameraOffset.y / distance, -1, 1)) * 180 / Math.PI
    : 0;
  const distanceOutput = $<HTMLElement>('#playground-camera-distance');
  const distanceValue = distance.toFixed(1);
  if (distanceOutput.textContent !== distanceValue) distanceOutput.textContent = distanceValue;
  const angleOutput = $<HTMLElement>('#playground-camera-angle');
  const angleValue = `${yaw.toFixed(1)}° / ${pitch.toFixed(1)}°`;
  if (angleOutput.textContent !== angleValue) angleOutput.textContent = angleValue;
  const scaleOutput = $<HTMLElement>('#playground-character-scale');
  const scaleValue = `${modelRoot.scale.x.toFixed(2)}×`;
  if (scaleOutput.textContent !== scaleValue) scaleOutput.textContent = scaleValue;
}

function openPlaygroundCommand(): void {
  const panel = $<HTMLDivElement>('#playground-command');
  const input = $<HTMLInputElement>('#playground-command-input');
  if (document.pointerLockElement) document.exitPointerLock();
  panel.hidden = false;
  $<HTMLFormElement>('#playground-command-form').hidden = false;
  input.value = '/';
  input.focus();
  input.setSelectionRange(1, 1);
}

function closePlaygroundCommand(): void {
  const output = $<HTMLOutputElement>('#playground-command-output');
  $<HTMLFormElement>('#playground-command-form').hidden = true;
  $<HTMLInputElement>('#playground-command-input').blur();
  if (output.hidden) $<HTMLDivElement>('#playground-command').hidden = true;
}

function teleportPlaygroundTo(x: number, y: number): string | null {
  let targetX = x;
  let targetZ = y;
  if (scenePreviewPlayground && sceneBackgroundLoaded && !selectedCustomScene) {
    // The scene preview HUD reports the map's original X/Y coordinates, while
    // the centered and mirrored scene uses local X/Z coordinates internally.
    targetX = scenePreviewObjectCenterX - x;
    targetZ = y - scenePreviewObjectCenterZ;
  }

  const ground = sceneBackgroundLoaded && sceneTerrainHeight
    ? sceneTerrainHeight(targetX, targetZ)
    : undefined;
  if (sceneBackgroundLoaded && sceneTerrainHeight && ground === undefined) {
    return `坐标 (${x}, ${y}) 不在可行走区域。`;
  }

  const previous = modelRoot.position.clone();
  const minimumY = ground === undefined ? previous.y : ground + playgroundGroundOffset;
  const targetY = playgroundFlying ? Math.max(previous.y, minimumY) : minimumY;
  const offset = new THREE.Vector3(targetX - previous.x, targetY - previous.y, targetZ - previous.z);
  modelRoot.position.set(targetX, targetY, targetZ);
  movementKeys.clear();
  movementVelocity.set(0, 0, 0);
  viewTransition = null;
  movePlaygroundView(offset);
  controls.update();
  modelRoot.updateMatrixWorld(true);
  requestScenePreviewObjectsNear(targetX, targetZ);
  if (scenePreviewPlayground) void loadScenePreviewNpcsAt(targetX, targetZ);
  updateSceneCoordinateHud();
  return null;
}

function runPlaygroundCommand(commandText: string): void {
  const parts = commandText.trim().replace(/^\/+/, '').split(/\s+/);
  const command = (parts[0] ?? '').toLowerCase();
  const output = $<HTMLOutputElement>('#playground-command-output');
  if (playgroundCommandOutputTimer !== null) window.clearTimeout(playgroundCommandOutputTimer);
  playgroundCommandOutputTimer = null;
  if (command === 'h' || command === 'help') {
    output.hidden = false;
    output.textContent = '可用命令：\n/h 或 /help  显示帮助\n/p、/posision 或 /position  切换坐标和帧率显示\n/ui  切换 Playground 图标界面显示\n/go x,y  传送到整数坐标（使用 /p 显示的坐标）\n/sethome  将当前位置设为本地图出生点\n/resethome  清除本地图自定义出生点\n/exit  退出 Playground';
    playgroundCommandOutputTimer = window.setTimeout(() => {
      output.hidden = true;
      if ($<HTMLFormElement>('#playground-command-form').hidden) {
        $<HTMLDivElement>('#playground-command').hidden = true;
      }
      playgroundCommandOutputTimer = null;
    }, 5000);
  } else if (command === 'p' || command === 'posision' || command === 'position') {
    playgroundHudVisible = !playgroundHudVisible;
    output.hidden = true;
    if (playgroundHudVisible) {
      playgroundFpsSampleStart = performance.now();
      playgroundFpsSampleFrames = 0;
    }
    updateSceneCoordinateHud();
  } else if (command === 'ui') {
    playgroundUiVisible = !playgroundUiVisible;
    const workspace = $('.workspace');
    workspace.classList.toggle('playground-ui-hidden', !playgroundUiVisible);
    workspace.classList.remove('playground-map-revealed');
    workspace.classList.remove('playground-help-revealed');
    output.hidden = false;
    output.textContent = playgroundUiVisible ? 'Playground 图标界面已显示。' : 'Playground 图标界面已隐藏。';
    playgroundCommandOutputTimer = window.setTimeout(() => {
      output.hidden = true;
      if ($<HTMLFormElement>('#playground-command-form').hidden) {
        $<HTMLDivElement>('#playground-command').hidden = true;
      }
      playgroundCommandOutputTimer = null;
    }, 5000);
  } else if (command === 'exit') {
    leavePlayground(true);
    return;
  } else if (command === 'go') {
    const match = parts.slice(1).join('').match(/^(-?\d+),(-?\d+)$/);
    if (!match) {
      output.hidden = false;
      output.textContent = '格式错误，请输入整数坐标，例如 /go 1017,708。';
    } else {
      const x = Number(match[1]);
      const y = Number(match[2]);
      const error = teleportPlaygroundTo(x, y);
      output.hidden = false;
      output.textContent = error ?? `已传送到 (${x}, ${y})。`;
    }
    playgroundCommandOutputTimer = window.setTimeout(() => {
      output.hidden = true;
      if ($<HTMLFormElement>('#playground-command-form').hidden) {
        $<HTMLDivElement>('#playground-command').hidden = true;
      }
      playgroundCommandOutputTimer = null;
    }, 5000);
  } else if (command === 'sethome') {
    output.hidden = false;
    output.textContent = savePlaygroundHome(modelRoot.position)
      ? '已将当前位置设为本地图出生点。'
      : '保存出生点失败，请检查浏览器存储空间或权限。';
    playgroundCommandOutputTimer = window.setTimeout(() => {
      output.hidden = true;
      if ($<HTMLFormElement>('#playground-command-form').hidden) {
        $<HTMLDivElement>('#playground-command').hidden = true;
      }
      playgroundCommandOutputTimer = null;
    }, 5000);
  } else if (command === 'resethome') {
    output.hidden = false;
    output.textContent = clearPlaygroundHome()
      ? '已清除本地图自定义出生点，下次进入将使用地图默认出生点。'
      : '清除出生点失败，请检查浏览器存储权限。';
    playgroundCommandOutputTimer = window.setTimeout(() => {
      output.hidden = true;
      if ($<HTMLFormElement>('#playground-command-form').hidden) {
        $<HTMLDivElement>('#playground-command').hidden = true;
      }
      playgroundCommandOutputTimer = null;
    }, 5000);
  } else if (!command) {
    output.hidden = false;
    output.textContent = '请输入命令。输入 /help 查看可用命令。';
    playgroundCommandOutputTimer = window.setTimeout(() => {
      output.hidden = true;
      if ($<HTMLFormElement>('#playground-command-form').hidden) {
        $<HTMLDivElement>('#playground-command').hidden = true;
      }
      playgroundCommandOutputTimer = null;
    }, 5000);
  } else {
    output.hidden = false;
    output.textContent = `未知命令：/${command}。输入 /help 查看可用命令。`;
    playgroundCommandOutputTimer = window.setTimeout(() => {
      output.hidden = true;
      if ($<HTMLFormElement>('#playground-command-form').hidden) {
        $<HTMLDivElement>('#playground-command').hidden = true;
      }
      playgroundCommandOutputTimer = null;
    }, 5000);
  }
  closePlaygroundCommand();
}

function updatePlaygroundFpsOutput(): void {
  if (!playgroundHudVisible || !playgroundActive) return;
  const now = performance.now();
  playgroundFpsSampleFrames++;
  const elapsed = now - playgroundFpsSampleStart;
  if (elapsed >= 500) {
    const fps = Math.round(playgroundFpsSampleFrames * 1000 / elapsed);
    $<HTMLElement>('#playground-fps-value').textContent = String(fps);
    playgroundFpsSampleStart = now;
    playgroundFpsSampleFrames = 0;
  }
}

function setPlaygroundRenderPixelRatio(pixelRatio: number): void {
  playgroundRenderPixelRatio = THREE.MathUtils.clamp(pixelRatio, minPlaygroundPixelRatio, maxRenderPixelRatio);
  renderer.setPixelRatio(playgroundRenderPixelRatio);
  const { width, height } = stage.getBoundingClientRect();
  renderer.setSize(width, height, false);
}

function startPlaygroundRenderScaling(): void {
  setPlaygroundRenderPixelRatio(maxRenderPixelRatio);
  playgroundRenderSampleStart = performance.now();
  playgroundRenderSampleFrames = 0;
  playgroundLowFpsSamples = 0;
  playgroundHighFpsSamples = 0;
}

function updatePlaygroundRenderScaling(): void {
  if (!playgroundActive) return;
  playgroundRenderSampleFrames++;
  const now = performance.now();
  const elapsed = now - playgroundRenderSampleStart;
  if (elapsed < 1000) return;

  const fps = playgroundRenderSampleFrames * 1000 / elapsed;
  playgroundRenderSampleStart = now;
  playgroundRenderSampleFrames = 0;
  if (fps < 54) {
    playgroundLowFpsSamples++;
    playgroundHighFpsSamples = 0;
    if (playgroundLowFpsSamples >= 2 && playgroundRenderPixelRatio > minPlaygroundPixelRatio) {
      setPlaygroundRenderPixelRatio(playgroundRenderPixelRatio - 0.2);
      playgroundLowFpsSamples = 0;
    }
  } else if (fps >= 59) {
    playgroundHighFpsSamples++;
    playgroundLowFpsSamples = 0;
    if (playgroundHighFpsSamples >= 3 && playgroundRenderPixelRatio < maxRenderPixelRatio) {
      setPlaygroundRenderPixelRatio(playgroundRenderPixelRatio + 0.1);
      playgroundHighFpsSamples = 0;
    }
  } else {
    playgroundLowFpsSamples = 0;
    playgroundHighFpsSamples = 0;
  }
}

function renderSceneCharacterChoices(): void {
  const select = $<HTMLSelectElement>('#scene-character-select');
  if (!catalog) return;
  const selectedId = select.value || activeEntry?.id || 'zj_houzi_014';
  const entries = catalog.models.filter((entry) => entry.id.startsWith('zj_') && entry.supported
  );
  select.innerHTML = entries.map((entry) => `<option value="${escapeHtml(entry.id)}">${escapeHtml(entry.id)}</option>`).join('');
  if (entries.some((entry) => entry.id === selectedId)) select.value = selectedId;
  else if (entries.some((entry) => entry.id === 'zj_houzi_014')) select.value = 'zj_houzi_014';
  else if (entries.length) select.value = entries[0].id;
  select.disabled = playgroundActive || !entries.length;
}

function loadScenePreviewNpcsAt(x: number, z: number): Promise<void> {
  if (!scenePreviewNpcsEnabled || !sceneEnvironmentRoot || !scenePreviewNpcRoot) return Promise.resolve();
  const tile = scenePreviewObjectTileAt(x, z);
  const key = `${tile.x},${tile.z}`;
  if (scenePreviewLastNpcTile === key) return scenePreviewNpcPromise;
  scenePreviewLastNpcTile = key;
  if (scenePreviewLoadedNpcTiles.has(key)) {
    return scenePreviewNpcPromise;
  }
  if (scenePreviewPendingNpcTiles.has(key)) return scenePreviewNpcPromise;
  scenePreviewPendingNpcTiles.add(key);
  const generation = scenePreviewNpcGeneration;
  const next = scenePreviewNpcPromise.catch(() => {}).then(async () => {
    try {
      const loadingMessage = `正在读取 ${selectedSceneName} 地块 ${key} 的 NPC…`;
      setLoadState(loadingMessage);
      const npcs = await loadSceneNpcs(selectedSceneName, scenePreviewObjectCenterX, scenePreviewObjectCenterZ,
        scenePreviewNpcAliases, tile);
      if (generation !== scenePreviewNpcGeneration || !scenePreviewNpcsEnabled || !scenePreviewNpcRoot) return;
      scenePreviewNpcRoot.add(npcs.group);
      scenePreviewNpcLabelRoot?.add(npcs.labels);
      scenePreviewNpcNameLabels.push(...npcs.labels.children.filter((child): child is THREE.Sprite => child instanceof THREE.Sprite));
      scenePreviewNpcMixers.push(...npcs.mixers);
      scenePreviewNpcCount += npcs.rendered;
      scenePreviewLoadedNpcTiles.add(key);
      setLoadState(`${scenePreviewNpcCount} 个 NPC 已载入`);
    } catch (error) {
      if (generation === scenePreviewNpcGeneration) {
        const message = `地块 ${key} NPC 载入失败：${error instanceof Error ? error.message : String(error)}`;
        setLoadState(message);
      }
    } finally {
      if (generation === scenePreviewNpcGeneration) scenePreviewPendingNpcTiles.delete(key);
    }
  });
  scenePreviewNpcPromise = next;
  return next;
}

function setScenePreviewNpcsEnabled(enabled: boolean): void {
  scenePreviewNpcsEnabled = enabled;
  scenePreviewNpcGeneration++;
  scenePreviewLoadedNpcTiles.clear();
  scenePreviewPendingNpcTiles.clear();
  scenePreviewLastNpcTile = '';
  scenePreviewNpcCount = 0;
  scenePreviewNpcMixers.forEach((mixer) => mixer.stopAllAction());
  scenePreviewNpcMixers.length = 0;
  scenePreviewNpcNameLabels.length = 0;
  if (scenePreviewNpcRoot) scenePreviewNpcRoot.clear();
  if (scenePreviewNpcLabelRoot) scenePreviewNpcLabelRoot.clear();
}

function loadScenePreviewObjectsNear(x: number, z: number, radius = 1): Promise<void> {
  if (!scenePreviewPlayground || (selectedCustomScene && !selectedCustomScene.baseScene) || !sceneEnvironmentRoot) return Promise.resolve();
  const current = scenePreviewObjectTileAt(x, z);
  scenePreviewLastObjectTile = `${current.x},${current.z}`;
  const movedSources = new Set((selectedCustomScene?.nativeObjectEdits ?? []).filter((edit) => !edit.hidden
    && Math.hypot(edit.position[0] - x, edit.position[2] - z) <= 512)
    .map((edit) => edit.id.split(':')[1]));
  const tiles = scenePreviewObjectTiles.filter((tile) => (Math.abs(tile.x - current.x) <= radius && Math.abs(tile.z - current.z) <= radius
      || movedSources.has(`${tile.x},${tile.z}`))
    && !scenePreviewLoadedObjectTiles.has(`${tile.x},${tile.z}`)
    && !scenePreviewPendingObjectTiles.has(`${tile.x},${tile.z}`))
    .sort((a, b) => Math.hypot(a.x - current.x, a.z - current.z) - Math.hypot(b.x - current.x, b.z - current.z));
  if (!tiles.length) return scenePreviewObjectsPromise ?? Promise.resolve();
  for (const tile of tiles) scenePreviewPendingObjectTiles.add(`${tile.x},${tile.z}`);
  const previous = scenePreviewObjectsPromise ?? Promise.resolve();
  const next = previous.catch(() => {}).then(async () => {
    try {
      setLoadState(`正在读取 ${selectedSceneName} 附近 ${tiles.length} 个地块的物品…`);
      // Attach each small batch as soon as it is ready. A single 3×3 batch can
      // contain hundreds of distinct templates and otherwise appears frozen.
      for (let start = 0; start < tiles.length; start += 2) {
        const batch = tiles.slice(start, start + 2);
        const objects = await loadSceneObjects(selectedCustomScene?.baseScene ?? selectedSceneName, batch,
          scenePreviewObjectCenterX, scenePreviewObjectCenterZ, setLoadState,
          selectedCustomScene?.baseScene ? { nativeObjectEdits: selectedCustomScene.nativeObjectEdits } : {});
        (sceneNativeObjectRoot ?? sceneEnvironmentRoot!).add(objects.group);
        sceneObjectLodGroups.push(objects.group);
        sceneColliders.push(...objects.colliders);
        for (const [key, surfaces] of objects.surfaces) {
          const existing = sceneSurfaces.get(key) ?? [];
          existing.push(...surfaces);
          sceneSurfaces.set(key, existing);
        }
        scenePreviewWindUpdates.push(objects.updateWind);
        sceneWindUpdate = (time) => { for (const update of scenePreviewWindUpdates) update(time); };
        sceneCollisionMirrored = true;
        scenePreviewObjectCount += objects.instances;
        for (const tile of batch) scenePreviewLoadedObjectTiles.add(`${tile.x},${tile.z}`);
        setLoadState(`${scenePreviewLoadedObjectTiles.size} 地块 · ${scenePreviewObjectCount} 个物体已加载`);
      }
    } finally {
      for (const tile of tiles) scenePreviewPendingObjectTiles.delete(`${tile.x},${tile.z}`);
    }
  });
  scenePreviewObjectsPromise = next;
  return next;
}

function requestScenePreviewObjectsNear(x: number, z: number): void {
  if (!scenePreviewPlayground || (selectedCustomScene && !selectedCustomScene.baseScene)) return;
  const tile = scenePreviewObjectTileAt(x, z);
  if (`${tile.x},${tile.z}` === scenePreviewLastObjectTile) return;
  loadScenePreviewObjectsNear(x, z).catch((error) => {
    setLoadState(`附近物品读取失败：${error instanceof Error ? error.message : String(error)}`);
  });
}

function activateSceneMap(map: Exclude<PlaygroundMap, 'empty'>): void {
  if (sceneEnvironmentRoot) sceneEnvironmentRoot.visible = false;
  if (map === 'fb_xiaosangcun') {
    sceneEnvironmentRoot = xiaosangSceneRoot;
    sceneTerrainHeight = xiaosangTerrainHeight;
    sceneTerrainLodUpdate = xiaosangTerrainLodUpdate;
    sceneObjectLodGroups = xiaosangObjectLodGroup ? [xiaosangObjectLodGroup] : [];
    sceneColliders = xiaosangColliders;
    sceneSurfaces = xiaosangSurfaces;
    sceneWindUpdate = xiaosangWindUpdate;
    waterUpdate = xiaosangWaterUpdate;
    sceneSpawn.set(-29, 0, 72);
    sceneCollisionMirrored = true;
  } else if (map === 'fb_menpai') {
    const mapScene = menpaiScene!;
    sceneEnvironmentRoot = mapScene.group;
    sceneTerrainHeight = mapScene.heightAt;
    sceneTerrainLodUpdate = mapScene.updateTerrainLod;
    sceneObjectLodGroups = [mapScene.objectLodGroup];
    sceneColliders = mapScene.colliders;
    sceneSurfaces = mapScene.surfaces;
    sceneWindUpdate = mapScene.updateWind;
    waterUpdate = null;
    sceneSpawn.copy(mapScene.spawn);
    sceneCollisionMirrored = true;
    sceneAtmosphere = mapScene.atmosphere;
  } else if (map === 'fb_nverguo') {
    const mapScene = nverguoScene!;
    sceneEnvironmentRoot = mapScene.group;
    sceneTerrainHeight = mapScene.heightAt;
    sceneTerrainLodUpdate = mapScene.updateTerrainLod;
    sceneObjectLodGroups = [mapScene.objectLodGroup];
    sceneColliders = mapScene.colliders;
    sceneSurfaces = mapScene.surfaces;
    sceneWindUpdate = mapScene.updateWind;
    waterUpdate = mapScene.updateWater;
    sceneSpawn.copy(mapScene.spawn);
    sceneCollisionMirrored = true;
    sceneAtmosphere = mapScene.atmosphere;
  } else {
    const mapScene = thirdPartyScenes[map]!;
    sceneEnvironmentRoot = mapScene.group;
    sceneTerrainHeight = mapScene.heightAt;
    sceneTerrainLodUpdate = null;
    sceneObjectLodGroups = [];
    sceneColliders = mapScene.colliders;
    sceneSurfaces = mapScene.surfaces;
    sceneWindUpdate = null;
    waterUpdate = null;
    sceneSpawn.copy(mapScene.spawn);
    sceneCollisionMirrored = false;
    sceneAtmosphere = null;
  }
}

async function ensureThirdPartyScene(map: ThirdPartyMap): Promise<void> {
  if (thirdPartyScenes[map]) return;
  thirdPartyLoadPromises[map] ??= loadThirdPartyScene(thirdPartyMapConfigs[map]);
  try {
    const mapScene = await thirdPartyLoadPromises[map];
    if (!thirdPartyScenes[map]) {
      scene.add(mapScene.group);
      thirdPartyScenes[map] = mapScene;
    }
  } finally {
    delete thirdPartyLoadPromises[map];
  }
}

let sceneAtmosphere: Awaited<ReturnType<typeof loadSceneAtmosphere>> | null = null;
const scenePreviewCenter = new THREE.Vector3();
const sceneSunDirection = new THREE.Vector3();
const sceneShadowAnchor = new THREE.Vector3();
const sceneSkyCameraWorld = new THREE.Vector3();
const playgroundGroundShadowMapSize = new THREE.Vector2();
let playgroundFlightShadowReduced = false;

function positionSceneSun(target: THREE.Vector3): void {
  sceneShadowAnchor.copy(target);
  keyLight.target.position.copy(target);
  keyLight.position.copy(target).addScaledVector(sceneSunDirection, 150);
  keyLight.target.updateMatrixWorld();
  keyLight.updateMatrixWorld();
}

function setSceneAppearance(active: boolean): void {
  renderer.toneMappingExposure = active ? 1.18 : 1.05;
  scene.background = active && !sceneAtmosphere
    ? new THREE.Color(0xd9edf0)
    : !active && skillPreviewRequested ? new THREE.Color(skillPreviewBackground) : null;
  if (active && sceneAtmosphere) {
    scene.fog = null;
    ambientLight.color.copy(sceneAtmosphere.ambient);
    ambientLight.intensity = 0.62;
    hemisphereLight.color.copy(sceneAtmosphere.ambient);
    hemisphereLight.intensity = 1.04;
    keyLight.color.copy(sceneAtmosphere.diffuse);
    keyLight.intensity = 1.5;
    sceneSunDirection.copy(sceneAtmosphere.sun).setX(-sceneAtmosphere.sun.x).normalize();
    keyLight.castShadow = true;
    positionSceneSun(modelRoot.children.length ? modelRoot.position : scenePreviewCenter);
    rimLight.intensity = 0.32;
    grid.visible = false;
    camera.far = 5000;
    controls.maxDistance = 2200;
  } else if (active) {
    scene.fog = null;
    ambientLight.color.set(0xe9f3ed);
    ambientLight.intensity = 0.72;
    hemisphereLight.color.set(0xe7f6fb);
    hemisphereLight.intensity = 1.05;
    keyLight.color.set(0xfff2da);
    keyLight.intensity = 1.5;
    sceneSunDirection.set(-0.4, 1, 0.5).normalize();
    keyLight.castShadow = false;
    keyLight.position.set(-30, 60, 40);
    rimLight.intensity = 0.2;
    grid.visible = false;
    camera.far = 5000;
    controls.maxDistance = 2200;
  } else {
    scene.fog = new THREE.FogExp2(skillPreviewRequested ? skillPreviewBackground : 0xe9eee8, 0.03);
    ambientLight.color.set(0xdde7e1);
    ambientLight.intensity = 0.42;
    hemisphereLight.color.set(0xd8f4e5);
    hemisphereLight.intensity = 0.9;
    keyLight.color.set(0xfff0cf);
    keyLight.intensity = 1.25;
    keyLight.position.set(4, 7, 5);
    keyLight.target.position.set(0, 0, 0);
    keyLight.castShadow = false;
    rimLight.intensity = 0.42;
    grid.visible = true;
    controls.maxDistance = Infinity;
  }
  camera.updateProjectionMatrix();
}

function resetPlaygroundCharacter(): void {
  movementKeys.clear();
  movementVelocity.set(0, 0, 0);
  playgroundFlying = false;
  playgroundFlightGroundY = 0;
  playgroundOneShot = null;
  playgroundFlightSprint = false;
  resetPlaygroundKeycards();
  syncPlaygroundFlightControls();
  modelRoot.position.set(0, 0, 0);
  modelRoot.rotation.set(0, 0, 0);
  modelRoot.updateMatrixWorld(true);
  updatePlaygroundMovementMotion();
}

async function selectPlaygroundMap(map: PlaygroundMap): Promise<void> {
  if (!playgroundActive) return;
  const request = ++mapSelectionRequest;
  const status = $<HTMLElement>('#playground-map-status');
  if (map === selectedPlaygroundMap && (map === 'empty' || sceneBackgroundLoaded)) return;
  if (map !== 'empty') {
    status.hidden = false;
    status.textContent = `正在载入${map === 'fb_xiaosangcun' ? '小桑村'
      : map === 'fb_menpai' ? '门派广场'
        : map === 'fb_nverguo' ? '女儿国' : thirdPartyMapConfigs[map].name}…`;
    for (const option of document.querySelectorAll<HTMLButtonElement>('.playground-map-option')) option.disabled = true;
    try {
      if (map === 'fb_xiaosangcun') await loadXiaosangScene();
      else if (map === 'fb_menpai') await loadMenpaiScene();
      else if (map === 'fb_nverguo') await loadNverguoScene();
      else await ensureThirdPartyScene(map);
      if (!playgroundActive || request !== mapSelectionRequest) return;
      activateSceneMap(map);
      selectedPlaygroundMap = map;
      sceneBackgroundLoaded = true;
      playgroundOriginalScale ??= modelRoot.scale.x;
      modelRoot.scale.setScalar(playgroundOriginalScale * 1.4);
      resetPlaygroundCharacter();
      placePlaygroundModelOnTerrain();
      sceneEnvironmentRoot!.visible = true;
      setSceneAppearance(true);
      const target = modelRoot.position.clone().add(new THREE.Vector3(0, playgroundSceneViewHeight, 0));
      const direction = new THREE.Vector3(0.72, 0.34, -1).normalize();
      const offset = direction.clone().multiplyScalar(15.2);
      // Rebase beside the new spawn before showing the map, so a transition
      // from the empty world's origin does not fly through distant geometry.
      camera.position.copy(target).addScaledVector(direction, 7.6);
      controls.target.copy(target);
      controls.update();
      playgroundZoomReferenceDistance = 7.6;
      playgroundZoomTargetDistance = offset.length();
      startViewTransition(target.clone().add(offset), target);
      status.hidden = true;
      updatePlaygroundMapSelection();
      setPlaygroundMapCollapsed(true);
    } catch (error) {
      status.textContent = `载入失败：${error instanceof Error ? error.message : String(error)}`;
    } finally {
      for (const option of document.querySelectorAll<HTMLButtonElement>('.playground-map-option')) option.disabled = false;
    }
    return;
  }
  selectedPlaygroundMap = 'empty';
  sceneBackgroundLoaded = false;
  sceneTerrainLodUpdate = null;
  sceneObjectLodGroups = [];
  if (sceneEnvironmentRoot) sceneEnvironmentRoot.visible = false;
  if (playgroundOriginalScale !== null) modelRoot.scale.setScalar(playgroundOriginalScale);
  playgroundOriginalScale = null;
  resetPlaygroundCharacter();
  setSceneAppearance(false);
  const bounds = new THREE.Box3().setFromObject(modelRoot);
  const sphere = bounds.getBoundingSphere(new THREE.Sphere());
  const target = new THREE.Vector3(modelRoot.position.x, sphere.center.y, modelRoot.position.z);
  const distance = Math.max(sphere.radius * 4, 3) * playgroundCameraDistanceMultiplier;
  const direction = new THREE.Vector3(0.72, 0.34, -1).normalize();
  playgroundZoomReferenceDistance = distance;
  playgroundZoomTargetDistance = distance;
  // Rebase both camera and target at the empty-world spawn before transitioning.
  // Otherwise the character teleports home while the camera flies across the
  // village, leaving the character off-screen until the transition finishes.
  camera.position.copy(target).addScaledVector(direction, distance * 0.5);
  controls.target.copy(target);
  controls.update();
  startViewTransition(target.clone().addScaledVector(direction, distance), target);
  status.hidden = true;
  updatePlaygroundMapSelection();
  setPlaygroundMapCollapsed(true);
}

function clampPlaygroundPosition(previous: THREE.Vector3): void {
  if (!sceneBackgroundLoaded || !sceneTerrainHeight) return;
  const desiredX = modelRoot.position.x;
  const desiredZ = modelRoot.position.z;
  modelRoot.position.copy(previous);
  const stepX = desiredX - previous.x;
  const stepZ = desiredZ - previous.z;
  const steps = Math.max(1, Math.ceil(Math.hypot(stepX, stepZ) / 0.25));
  const tryStep = (x: number, z: number, from: THREE.Vector3): boolean => {
    const ground = sceneTerrainHeight!(x, z);
    if (ground === undefined) return false;
    const previousFoot = from.y - playgroundGroundOffset;
      const surface = sceneSurfaceHeightAt(sceneSurfaces, sceneCollisionMirrored ? -x : x, z, previousFoot);
    const footY = surface ?? ground;
    if (footY > previousFoot + 0.95 || footY < previousFoot - 1.5) return false;
    const candidate = new THREE.Vector3(x, footY + playgroundGroundOffset, z);
    const collisionPrevious = from.clone();
    const collisionCandidate = candidate.clone();
    if (sceneCollisionMirrored) {
      collisionPrevious.x *= -1;
      collisionCandidate.x *= -1;
    }
    if (blocksSceneMovement(sceneColliders, collisionPrevious, collisionCandidate, footY, 0.7, 3.4)) return false;
    modelRoot.position.copy(candidate);
    return true;
  };
  for (let index = 0; index < steps; index++) {
    const from = modelRoot.position.clone();
    const x = from.x + stepX / steps;
    const z = from.z + stepZ / steps;
    if (!tryStep(x, z, from) && !tryStep(x, from.z, from) && !tryStep(from.x, z, from)) break;
  }
}

function movePlaygroundView(offset: THREE.Vector3): void {
  camera.position.add(offset);
  controls.target.add(offset);
  if (viewTransition) {
    viewTransition.fromPosition.add(offset);
    viewTransition.toPosition.add(offset);
    viewTransition.fromTarget.add(offset);
    viewTransition.toTarget.add(offset);
  }
}

function syncPlaygroundFlightControls(): void {
  const flying = playgroundFlying && !!playgroundAnimations?.fly;
  $<HTMLElement>('#playground-jump-row').hidden = flying || !playgroundAnimations?.jump;
  $<HTMLElement>('[data-keycard="jump"]').hidden = flying || !playgroundAnimations?.jump;
  $<HTMLElement>('#playground-flight-height-row').hidden = !flying;
  $<HTMLElement>('#playground-flight-sprint-row').hidden = !flying;
  $<HTMLElement>('#playground-ground-sprint-row').hidden = flying || !playgroundAnimations?.walk || !playgroundAnimations?.run;
  $<HTMLElement>('[data-keycard="ascend"]').hidden = !flying;
  $<HTMLElement>('[data-keycard="descend"]').hidden = !flying;
  const shift = $<HTMLElement>('[data-keycard="shift"]');
  shift.hidden = !flying && (!playgroundAnimations?.walk || !playgroundAnimations?.run);
  shift.querySelector('span')!.textContent = flying ? '飞行加速' : '跑步';
  setPlaygroundKeycard('shift', playgroundFlightSprint);
  setPlaygroundKeycard('flight', flying);
  setPlaygroundKeycard('ascend', flying && movementKeys.has('KeyQ'));
  setPlaygroundKeycard('descend', flying && movementKeys.has('KeyE'));
}

function setPlaygroundFlightShadowQuality(reduced: boolean): void {
  if (playgroundFlightShadowReduced === reduced) return;
  if (reduced) {
    playgroundGroundShadowMapSize.copy(keyLight.shadow.mapSize);
    const size = Math.min(keyLight.shadow.mapSize.x, 1024);
    keyLight.shadow.mapSize.set(size, size);
  } else {
    keyLight.shadow.mapSize.copy(playgroundGroundShadowMapSize);
  }
  keyLight.shadow.map?.dispose();
  keyLight.shadow.map = null;
  keyLight.shadow.needsUpdate = true;
  playgroundFlightShadowReduced = reduced;
}

function togglePlaygroundFlight(): void {
  if (!playgroundActive || !playgroundAnimations?.fly) return;
  const previousY = modelRoot.position.y;
  if (playgroundFlying) {
    const ground = sceneBackgroundLoaded && sceneTerrainHeight
      ? sceneTerrainHeight(modelRoot.position.x, modelRoot.position.z)
      : undefined;
    modelRoot.position.y = ground === undefined ? playgroundFlightGroundY : ground + playgroundGroundOffset;
    playgroundFlying = false;
    setPlaygroundFlightShadowQuality(false);
    playgroundOneShot = null;
    requestScenePreviewObjectsNear(modelRoot.position.x, modelRoot.position.z);
  } else {
    playgroundFlightGroundY = previousY;
    playgroundFlying = true;
    setPlaygroundFlightShadowQuality(true);
    playgroundOneShot = playgroundAnimations.flyEnter ? 'flyEnter' : null;
  }
  movementVelocity.set(0, 0, 0);
  movePlaygroundView(new THREE.Vector3(0, modelRoot.position.y - previousY, 0));
  syncPlaygroundFlightControls();
  if (playgroundFlying) {
    setText('#playground-move-label', '飞行');
    setPlaygroundMotion(playgroundAnimations.flyEnter ? 'flyEnter' : 'fly');
  }
  updatePlaygroundMovementMotion();
}

async function enterPlayground(): Promise<void> {
  if (playgroundActive || playgroundLoading || !mixer) return;
  const { walk, run } = findPlaygroundGaits();
  if (!walk && !run) return;
  playgroundLoading = true;
  updatePlaygroundButton();
  const request = ++animationRequest;
  const activeMixer = mixer;
  const previous = { names: sequenceClips.map((item) => item.name), paused: animationPaused };
  try {
    if (scenePreviewPlayground) {
      scenePreviewCameraPosition.copy(camera.position);
      scenePreviewCameraTarget.copy(controls.target);
      scenePreviewCameraFar = camera.far;
      scenePreviewMaxDistance = controls.maxDistance;
    }
    if (scenePreviewPlayground) {
      await ensureScenePreviewObjects();
      if (scenePreviewNpcsEnabled) await loadScenePreviewNpcsAt(sceneSpawn.x, sceneSpawn.z);
    }
    // Prefer the actual xx01 entry even when duplicate filtering aliases it to ui02.
    const idle = logicalAnimations.find((animation) => animation.name.toLowerCase() === 'xx01') ?? findLocomotion('xx');
    const jump = findJump();
    const legacyFlightEntry = findExactAnimation('szty01');
    const legacyFlight = findExactAnimation('szdsd01');
    const hasLegacyFlightPair = Boolean(legacyFlightEntry && legacyFlight);
    const flightEntry = hasLegacyFlightPair ? legacyFlightEntry : undefined;
    const flight = hasLegacyFlightPair
      ? legacyFlight
      : findExactAnimation('pb01') ?? findExactAnimation('zl01');
    const [walkClip, runClip, idleClip, jumpClip, flyEnterClip, flyClip] = await Promise.all([
      walk ? prepareAnimation(walk, activeMixer) : Promise.resolve(undefined),
      run ? prepareAnimation(run, activeMixer) : Promise.resolve(undefined),
      idle ? prepareAnimation(idle, activeMixer).catch(() => undefined) : Promise.resolve(undefined),
      jump ? prepareAnimation(jump, activeMixer).catch(() => undefined) : Promise.resolve(undefined),
      flightEntry ? prepareAnimation(flightEntry, activeMixer).catch(() => undefined) : Promise.resolve(undefined),
      flight ? prepareAnimation(flight, activeMixer).catch(() => undefined) : Promise.resolve(undefined),
    ]);
    if (request !== animationRequest || mixer !== activeMixer) return;
    playgroundAnimations = {
      walk: walkClip, run: runClip, idle: idleClip, jump: jumpClip, flyEnter: flyEnterClip, fly: flyClip,
    };
    playgroundPrevious = previous;
    sceneBackgroundLoaded = scenePreviewPlayground || (selectedPlaygroundMap === 'fb_xiaosangcun' && sceneAssetsReady)
      || (selectedPlaygroundMap === 'fb_menpai' && !!menpaiScene)
      || (selectedPlaygroundMap === 'fb_nverguo' && !!nverguoScene)
      || (selectedPlaygroundMap !== 'empty' && selectedPlaygroundMap !== 'fb_xiaosangcun'
        && selectedPlaygroundMap !== 'fb_menpai' && selectedPlaygroundMap !== 'fb_nverguo'
        && !!thirdPartyScenes[selectedPlaygroundMap]);
    if (sceneBackgroundLoaded) {
      if (!scenePreviewPlayground) activateSceneMap(selectedPlaygroundMap as Exclude<PlaygroundMap, 'empty'>);
      playgroundOriginalScale = modelRoot.scale.x;
      modelRoot.scale.multiplyScalar(scenePreviewPlayground ? 2 : 1.4);
      modelRoot.updateMatrixWorld(true);
      modelRoot.visible = true;
      placePlaygroundModelOnTerrain();
      if (sceneEnvironmentRoot) sceneEnvironmentRoot.visible = true;
      setSceneAppearance(true);
      if (scenePreviewPlayground) {
        scene.background = new THREE.Color(0xd9e8e7);
        keyLight.castShadow = false;
      }
      const modelSphere = new THREE.Box3().setFromObject(modelRoot).getBoundingSphere(new THREE.Sphere());
      const distance = Math.max(modelSphere.radius * 4, 3);
      const sceneTarget = modelRoot.position.clone().add(new THREE.Vector3(0, playgroundSceneViewHeight, 0));
      camera.position.copy(sceneTarget).add(new THREE.Vector3(0.72, 0.34, -1).normalize().multiplyScalar(distance));
      controls.target.copy(sceneTarget);
      camera.near = 0.01;
      camera.far = 5000;
      camera.updateProjectionMatrix();
      controls.update();
    } else if (getPlaygroundHome()) {
      const previous = modelRoot.position.clone();
      placePlaygroundModelOnTerrain();
      const offset = modelRoot.position.clone().sub(previous);
      camera.position.add(offset);
      controls.target.add(offset);
      controls.update();
    }
    playgroundActive = true;
    if (scenePreviewPlayground) void loadScenePreviewObjectsNear(modelRoot.position.x, modelRoot.position.z)
      .catch((error) => setLoadState(`附近物品读取失败：${error instanceof Error ? error.message : String(error)}`));
    if (scenePreviewPlayground) sceneTerrainTextureDetailUpdate?.(modelRoot.position.x, modelRoot.position.z, true);
    startPlaygroundRenderScaling();
    controls.enabled = false;
    playgroundMotion = null;
    playgroundFlying = false;
    playgroundFlightGroundY = modelRoot.position.y;
    movementKeys.clear();
    movementVelocity.set(0, 0, 0);
    playgroundOneShot = null;
    playgroundFlightSprint = false;
    sequenceClips = [];
    $<HTMLElement>('.gesture-hint').hidden = true;
    setText('#playground-move-label', walkClip ? '行走' : '跑步');
    $<HTMLElement>('#playground-jump-row').hidden = !jumpClip;
    $<HTMLElement>('#playground-flight-row').hidden = !flyClip;
    $<HTMLElement>('#playground-map-help-row').hidden = scenePreviewPlayground;
    $<HTMLElement>('#playground-coordinate-help-row').hidden = !scenePreviewPlayground;
    $<HTMLElement>('[data-keycard="jump"]').hidden = !jumpClip;
    $<HTMLElement>('[data-keycard="flight"]').hidden = !flyClip;
    syncPlaygroundFlightControls();
    resetPlaygroundKeycards();
    setPlaygroundControlsCollapsed(true);
    setPlaygroundMapCollapsed(true);
    updatePlaygroundMapSelection();
    setPlaygroundLayout(true);
    updateSceneCoordinateHud();
    playgroundZoomReferenceDistance = camera.position.distanceTo(controls.target) * playgroundCameraDistanceMultiplier;
    playgroundZoomTargetDistance = playgroundZoomReferenceDistance;
    startViewTransition(camera.position.clone().sub(controls.target).multiplyScalar(playgroundCameraDistanceMultiplier).add(controls.target), controls.target.clone());
    if (sceneBackgroundLoaded) {
      // The scene assets are much larger than a character model. Keep a compact
      // third-person framing so the spawned character remains visible instead
      // of letting the normal model-viewer fit distance push it into the vista.
      const sceneTarget = modelRoot.position.clone().add(new THREE.Vector3(0, playgroundSceneViewHeight, 0));
      const sceneOffset = new THREE.Vector3(0.72, 0.34, -1).normalize().multiplyScalar(15.2);
      // Keep the existing wheel-zoom range; only move the entry view farther back.
      playgroundZoomReferenceDistance = 7.6;
      playgroundZoomTargetDistance = sceneOffset.length();
      startViewTransition(sceneTarget.clone().add(sceneOffset), sceneTarget);
    }
    $<HTMLButtonElement>('#toggle-playground').blur();
    grid.scale.setScalar(Math.max(grid.scale.x, 3));
    setPlaygroundControlsDisabled(true);
    setPlaygroundMotion('idle');
  } catch (error) {
    if (request === animationRequest) {
      const box = $<HTMLDivElement>('#model-error');
      box.hidden = false;
      box.textContent = `Playground 载入失败：${error instanceof Error ? error.message : String(error)}`;
      if (scenePreviewPlayground) setLoadState(box.textContent);
    }
  } finally {
    playgroundLoading = false;
    updatePlaygroundButton();
  }
}

function leavePlayground(restore: boolean): void {
  if (!playgroundActive && !playgroundLoading) return;
  animationRequest++;
  mapSelectionRequest++;
  playgroundActive = false;
  sceneTerrainTextureDetailUpdate?.(0, 0, false);
  setPlaygroundFlightShadowQuality(false);
  setPlaygroundRenderPixelRatio(maxRenderPixelRatio);
  playgroundHudVisible = false;
  if (playgroundCommandOutputTimer !== null) window.clearTimeout(playgroundCommandOutputTimer);
  playgroundCommandOutputTimer = null;
  $<HTMLDivElement>('#playground-command').hidden = true;
  $<HTMLFormElement>('#playground-command-form').hidden = true;
  $<HTMLInputElement>('#playground-command-input').blur();
  $<HTMLOutputElement>('#playground-command-output').hidden = true;
  updateSceneCoordinateHud();
  playgroundZoomReferenceDistance = 0;
  playgroundZoomTargetDistance = null;
  if (playgroundOriginalScale !== null) modelRoot.scale.setScalar(playgroundOriginalScale);
  playgroundOriginalScale = null;
  controls.enabled = true;
  if (document.pointerLockElement === renderer.domElement) document.exitPointerLock();
  playgroundLoading = false;
  playgroundAnimations = null;
  playgroundMotion = null;
  playgroundFlying = false;
  playgroundFlightGroundY = 0;
  playgroundOneShot = null;
  playgroundFlightSprint = false;
  movementKeys.clear();
  resetPlaygroundKeycards();
  movementVelocity.set(0, 0, 0);
  setPlaygroundLayout(false);
  if (sceneEnvironmentRoot) sceneEnvironmentRoot.visible = scenePreviewPlayground;
  sceneBackgroundLoaded = scenePreviewPlayground;
  setSceneAppearance(scenePreviewPlayground);
  if (scenePreviewPlayground) {
    scene.background = new THREE.Color(0xd9e8e7);
    keyLight.castShadow = false;
  }
  $<HTMLElement>('.gesture-hint').hidden = false;
  setPlaygroundControlsDisabled(false);
  sequenceClips = [];
  currentAction?.stop();
  currentAction = null;
  currentClip = null;
  fadingOutActions.forEach(({ action }) => action.stop());
  fadingOutActions = [];
  modelRoot.position.set(0, 0, 0);
  modelRoot.rotation.set(0, 0, 0);
  if (scenePreviewPlayground) {
    modelRoot.visible = false;
    camera.position.copy(scenePreviewCameraPosition);
    controls.target.copy(scenePreviewCameraTarget);
    camera.far = scenePreviewCameraFar;
    controls.maxDistance = scenePreviewMaxDistance;
    camera.updateProjectionMatrix();
    controls.update();
    viewTransition = null;
  }
  if (restore && !scenePreviewPlayground) {
    fitCamera(true);
    const previous = playgroundPrevious;
    if (previous?.names.length) {
      const animations = previous.names.map((name) => logicalAnimations.find((item) => item.name === name)).filter((item): item is LogicalAnimation => Boolean(item));
      const restoreMixer = mixer;
      if (animations.length) playAnimationSequence(animations).then(() => {
        if (previous.paused && mixer === restoreMixer && mixer && !playgroundActive) {
          animationPaused = true;
          mixer.timeScale = 0;
          setPlayButtonState('play');
        }
      }).catch(showError);
    } else {
      setPlayButtonState('play');
      setText('#animation-time', '0.00 / 0.00');
      $<HTMLInputElement>('#animation-progress').value = '0';
    }
  }
  playgroundPrevious = null;
  updatePlaygroundButton();
}

function transitionDuration(from: THREE.AnimationClip, to: THREE.AnimationClip): number {
  return Math.min(0.12, from.duration * 0.2, to.duration * 0.2);
}

function startSequenceClip(index: number): void {
  if (!mixer || !sequenceClips.length) return;
  if (index === 0) skillGfxElapsed = 0;
  const previousAction = currentAction;
  const previousClip = currentClip;
  sequenceIndex = index;
  const { name, clip, action } = sequenceClips[index];
  fadingOutActions = fadingOutActions.filter((item) => item.action !== action);
  const select = $<HTMLSelectElement>('#animation-select');
  if ([...select.options].some((option) => option.value === name)) select.value = name;
  currentClip = clip;
  currentAction = action.reset().setLoop(sequenceClips.length > 1 ? THREE.LoopOnce : THREE.LoopRepeat, sequenceClips.length > 1 ? 1 : Infinity).play();
  currentAction.clampWhenFinished = sequenceClips.length > 1;
  if (previousAction && previousAction !== currentAction && previousClip) {
    const duration = transitionDuration(previousClip, clip);
    currentAction.crossFadeFrom(previousAction, duration, false);
    fadingOutActions.push({ action: previousAction, until: mixer.time + duration });
  }
  animationPaused = false;
  mixer.timeScale = animationSpeed;
  setPlayButtonState('pause');
}

async function playAnimationSequence(animations: LogicalAnimation[]): Promise<void> {
  if (!activeConfig || !mixer || !animations.length) return;
  const request = ++animationRequest;
  const activeMixer = mixer;
  sequenceClips = [];
  setPlayButtonState('loading');
  const loaded = await Promise.all(animations.map((animation) => prepareAnimation(animation, activeMixer)));
  if (request !== animationRequest || mixer !== activeMixer) return;
  sequenceClips = loaded;
  startSequenceClip(0);
}

async function playSelectedAnimation(): Promise<void> {
  const name = $<HTMLSelectElement>('#animation-select').value;
  const animation = logicalAnimations.find((item) => item.name === name);
  if (animation) await playAnimationSequence([animation]);
}

async function exportSelectedAnimation(): Promise<void> {
  if (!activeEntry || !activeConfig || exportPending || customLowPolyEnabled || uploadedModelVariant) return;
  const animation = logicalAnimations.find((item) => item.name === $<HTMLSelectElement>('#animation-select').value);
  if (!animation || !enabledParts.size) return;
  const button = $<HTMLButtonElement>('#export-model-animation');
  let failure: string | null = null;
  exportPending = true;
  updateExportButton();
  try {
    const response = await fetch('/api/export-model-blend', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: activeEntry.id,
        cct: activeConfig.filename,
        parts: [...enabledParts],
        animation: animation.name,
        animationFiles: animation.segments.map((segment) => segment.file),
      }),
    });
    if (!response.ok) {
      const details = await response.json().catch(() => null) as { error?: string } | null;
      throw new Error(details?.error ?? `导出失败（${response.status}）`);
    }
    const blob = await response.blob();
    const filename = `${activeEntry.id}__${animation.name}.blend`;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    failure = `导出失败：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    exportPending = false;
    updateExportButton();
    if (failure) {
      button.dataset.state = 'error';
      button.title = failure;
      button.setAttribute('aria-label', failure);
      window.setTimeout(() => {
        if (button.dataset.state === 'error') updateExportButton();
      }, 6000);
    }
  }
}

async function selectModelVariant(id: string): Promise<void> {
  if (!activeConfig || !skeletonData || id === selectedModelVariant) return;
  const request = ++modelSelectionRequest;
  const variant = savedModelVariants.find((item) => item.id === id) ?? null;
  if (id !== 'original' && id !== 'builtin-lp' && !variant) throw new Error('找不到所选自定义模型');
  if (id === 'builtin-lp' && (activeEntry?.id !== customLowPolyModel || !activeConfig.models.has(customLowPolyPart))) {
    throw new Error('当前角色没有此低模版本');
  }
  let variantParts: string[] = [];
  if (variant) {
    const sourceScene = await loadCustomPartScene(variant.url, loadGeneration);
    variantParts = customModelPartNames(sourceScene);
  }
  if (request !== modelSelectionRequest) return;
  const wasPlaying = Boolean(currentClip);
  if (customLowPolyEnabled && replacedLowPolyPart) enabledParts.add(customLowPolyPart);
  replacedUploadedParts.forEach((name) => enabledParts.add(name));
  customLowPolyEnabled = false;
  replacedLowPolyPart = false;
  uploadedModelVariant = null;
  uploadedModelParts = [];
  replacedUploadedParts.clear();
  if (id === 'builtin-lp') {
    customLowPolyEnabled = true;
    replacedLowPolyPart = enabledParts.delete(customLowPolyPart);
  } else if (variant) {
    uploadedModelVariant = variant;
    uploadedModelParts = variantParts;
    replacedUploadedParts = new Set(variantParts.filter((name) => enabledParts.has(name)));
    replacedUploadedParts.forEach((name) => enabledParts.delete(name));
  }
  selectedModelVariant = id;
  showModelFileError('');
  renderModelChoices();
  renderPartControls();
  await assembleParts();
  if (wasPlaying) await playSelectedAnimation();
}

async function renameModelVariant(id: string, name: string): Promise<void> {
  if (modelFilePending || id === 'original') return;
  editingModelVariant = '';
  const nextName = name.trim().slice(0, 80);
  if (!nextName) {
    showModelFileError('模型名称不能为空');
    renderModelChoices();
    return;
  }
  modelFilePending = true;
  updateModelFileButtons();
  try {
    if (id === 'builtin-lp') {
      builtinModelName = nextName;
      saveBuiltinModelPreference();
    } else {
      if (!activeEntry) throw new Error('模型尚未载入');
      const response = await fetch(`/api/custom-models?${new URLSearchParams({ model: activeEntry.id, id })}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: nextName }),
      });
      if (!response.ok) {
        const details = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(details?.error ?? `重命名失败（${response.status}）`);
      }
      const variant = savedModelVariants.find((item) => item.id === id);
      if (variant) variant.name = nextName;
    }
    showModelFileError('');
  } catch (error) {
    showModelFileError(error instanceof Error ? error.message : String(error));
  } finally {
    modelFilePending = false;
    renderModelChoices();
  }
}

function openDeleteModelDialog(id: string): void {
  if (modelFilePending || id === 'original' || !activeEntry) return;
  const dialog = $<HTMLDialogElement>('#model-delete-dialog');
  if (dialog.open || deleteDialogClosing) return;
  const variant = savedModelVariants.find((item) => item.id === id);
  const name = id === 'builtin-lp' ? builtinModelName : variant?.name;
  if (!name) return;
  pendingDeleteModel = { id, modelId: activeEntry.id };
  setText('#model-delete-model-name', name);
  dialog.showModal();
  $<HTMLButtonElement>('#model-delete-cancel').focus();
}

function closeDeleteModelDialog(): Promise<void> {
  if (deleteDialogClosing) return deleteDialogClosing;
  const dialog = $<HTMLDialogElement>('#model-delete-dialog');
  if (!dialog.open) return Promise.resolve();
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    dialog.close();
    return Promise.resolve();
  }
  dialog.classList.add('is-closing');
  deleteDialogClosing = new Promise<void>((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      dialog.removeEventListener('animationend', onAnimationEnd);
      window.clearTimeout(timeout);
      dialog.close();
      dialog.classList.remove('is-closing');
      deleteDialogClosing = null;
      resolve();
    };
    const onAnimationEnd = (event: AnimationEvent) => {
      if (event.target === dialog) finish();
    };
    dialog.addEventListener('animationend', onAnimationEnd);
    const timeout = window.setTimeout(finish, 220);
  });
  return deleteDialogClosing;
}

async function deleteModelVariant(id: string): Promise<void> {
  if (modelFilePending || id === 'original' || !activeEntry) return;
  const variant = savedModelVariants.find((item) => item.id === id);
  editingModelVariant = '';
  modelFilePending = true;
  updateModelFileButtons();
  try {
    if (selectedModelVariant === id) await selectModelVariant('original');
    if (id === 'builtin-lp') {
      builtinModelHidden = true;
      saveBuiltinModelPreference();
    } else {
      const response = await fetch(`/api/custom-models?${new URLSearchParams({ model: activeEntry.id, id })}`, { method: 'DELETE' });
      if (!response.ok) {
        const details = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(details?.error ?? `删除失败（${response.status}）`);
      }
      savedModelVariants = savedModelVariants.filter((item) => item.id !== id);
      if (variant) customSceneCache.delete(variant.url);
    }
    showModelFileError('');
  } catch (error) {
    showModelFileError(error instanceof Error ? error.message : String(error));
  } finally {
    modelFilePending = false;
    renderModelChoices();
  }
}

async function downloadSelectedModel(): Promise<void> {
  if (!activeEntry || !activeConfig || modelFilePending) return;
  modelFilePending = true;
  updateModelFileButtons();
  showModelFileError('');
  try {
    let response: Response;
    let filename: string;
    if (selectedModelVariant === 'original') {
      response = await fetch('/api/export-model-glb', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: activeEntry.id,
          cct: activeConfig.filename,
          parts: [...enabledParts],
        }),
      });
      filename = `${activeEntry.id}.glb`;
    } else {
      const variant = selectedModelVariant === 'builtin-lp'
        ? { name: `${activeEntry.id}_LP`, url: customLowPolyUrl } : uploadedModelVariant;
      if (!variant) throw new Error('找不到所选自定义模型');
      response = await fetch(variant.url);
      filename = `${variant.name}.glb`;
    }
    if (!response.ok) {
      const details = await response.json().catch(() => null) as { error?: string } | null;
      throw new Error(details?.error ?? `下载失败（${response.status}）`);
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    showModelFileError(error instanceof Error ? error.message : String(error));
  } finally {
    modelFilePending = false;
    updateModelFileButtons();
  }
}

async function uploadCustomModel(file: File): Promise<void> {
  if (!activeEntry || !activeConfig || !skeletonData || modelFilePending) return;
  modelFilePending = true;
  updateModelFileButtons();
  showModelFileError('');
  try {
    if (!file.name.toLowerCase().endsWith('.glb')) throw new Error('请选择 Blender 导出的 .glb 文件');
    const gltf = await gltfLoader.parseAsync(await file.arrayBuffer(), '');
    customModelPartNames(gltf.scene);
    const params = new URLSearchParams({ model: activeEntry.id, name: file.name });
    const response = await fetch(`/api/custom-models?${params}`, {
      method: 'POST',
      headers: { 'Content-Type': 'model/gltf-binary' },
      body: file,
    });
    if (!response.ok) {
      const details = await response.json().catch(() => null) as { error?: string } | null;
      throw new Error(details?.error ?? `上传失败（${response.status}）`);
    }
    const variant = await response.json() as CustomModelVariant;
    savedModelVariants.push(variant);
    await selectModelVariant(variant.id);
  } catch (error) {
    showModelFileError(error instanceof Error ? error.message : String(error));
    renderModelChoices();
  } finally {
    modelFilePending = false;
    updateModelFileButtons();
  }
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
  renderer.render(scene, camera);
}

$('#model-list').addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('.model-button');
  const entry = catalog.models.find((item) => item.id === button?.dataset.id);
  if (entry) loadEntry(entry).catch((error) => { if ((error as Error).message !== 'obsolete-load') showError(error); });
});
$<HTMLInputElement>('#model-search').addEventListener('input', renderCatalog);
$<HTMLInputElement>('#scene-search').addEventListener('input', renderSceneCatalog);
$<HTMLSelectElement>('#scene-character-select').addEventListener('change', async (event) => {
  const id = (event.currentTarget as HTMLSelectElement).value;
  const entry = catalog?.models.find((item) => item.id === id && item.supported);
  if (!entry || playgroundActive || !scenePreviewPlayground) return;
  const cameraPosition = camera.position.clone();
  const cameraTarget = controls.target.clone();
  const cameraNear = camera.near;
  const cameraFar = camera.far;
  const maxDistance = controls.maxDistance;
  try {
    await loadEntry(entry);
    if (activeEntry !== entry) return;
    modelRoot.position.copy(sceneSpawn);
    modelRoot.visible = false;
    sceneEnvironmentRoot!.visible = true;
    camera.position.copy(cameraPosition);
    controls.target.copy(cameraTarget);
    camera.near = cameraNear;
    camera.far = cameraFar;
    controls.maxDistance = maxDistance;
    camera.updateProjectionMatrix();
    controls.update();
    updatePlaygroundButton();
  } catch (error) {
    showError(error);
  }
});
$<HTMLInputElement>('#scene-load-npcs').addEventListener('change', (event) => {
  setScenePreviewNpcsEnabled((event.currentTarget as HTMLInputElement).checked);
});
$<HTMLInputElement>('#object-search').addEventListener('input', renderObjectCatalog);
$('#object-list').addEventListener('click', (event) => {
  const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('.object-list-item');
  if (link) sessionStorage.setItem('object-list-scroll', JSON.stringify({
    object: new URL(link.href).searchParams.get('object'),
    top: $('#object-list').scrollTop,
    query: $<HTMLInputElement>('#object-search').value,
  }));
});
$('#scene-list').addEventListener('click', (event) => {
  const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('.scene-list-item');
  if (link) sessionStorage.setItem('scene-list-scroll', JSON.stringify({
    scene: new URL(link.href).searchParams.get('scene'),
    top: $('#scene-list').scrollTop,
    query: $<HTMLInputElement>('#scene-search').value,
  }));
});
let deletingCustomScene = false;
$<HTMLButtonElement>('#delete-custom-scene').addEventListener('click', () => {
  if (!selectedCustomScene) return;
  const dialog = $<HTMLDialogElement>('#scene-delete-dialog');
  setText('#scene-delete-scene-name', selectedCustomScene.name);
  $<HTMLElement>('#scene-delete-error').hidden = true;
  dialog.showModal();
  $<HTMLButtonElement>('#scene-delete-cancel').focus();
});
$<HTMLButtonElement>('#scene-delete-cancel').addEventListener('click', () => {
  if (!deletingCustomScene) $<HTMLDialogElement>('#scene-delete-dialog').close();
});
$<HTMLDialogElement>('#scene-delete-dialog').addEventListener('cancel', (event) => {
  if (deletingCustomScene) event.preventDefault();
});
$<HTMLButtonElement>('#scene-delete-confirm').addEventListener('click', async () => {
  const selected = selectedCustomScene;
  if (!selected || deletingCustomScene) return;
  deletingCustomScene = true;
  const confirmButton = $<HTMLButtonElement>('#scene-delete-confirm');
  const cancelButton = $<HTMLButtonElement>('#scene-delete-cancel');
  confirmButton.disabled = true;
  cancelButton.disabled = true;
  try {
    await deleteCustomScene(selected.id);
    $<HTMLDialogElement>('#scene-delete-dialog').close();
    sessionStorage.removeItem('scene-list-scroll');
    location.assign('/?scene=');
  } catch (error) {
    const message = $<HTMLElement>('#scene-delete-error');
    message.textContent = error instanceof Error ? error.message : String(error);
    message.hidden = false;
  } finally {
    deletingCustomScene = false;
    confirmButton.disabled = false;
    cancelButton.disabled = false;
  }
});
window.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
  if (event.repeat || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || playgroundActive) return;
  const target = event.target;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement
    || target instanceof HTMLElement && target.isContentEditable) return;
  const workspace = $('.workspace');
  const sceneMode = workspace.classList.contains('scene-catalog-mode');
  if (!sceneMode && !workspace.classList.contains('object-catalog-mode')) return;
  const list = $<HTMLElement>(sceneMode ? '#scene-list' : '#object-list');
  const links = [...list.querySelectorAll<HTMLAnchorElement>(sceneMode ? '.scene-list-item' : '.object-list-item')];
  const current = links.findIndex((link) => link.classList.contains('active'));
  const direction = event.key === 'ArrowDown' ? 1 : -1;
  let next = current < 0 ? direction > 0 ? 0 : links.length - 1 : current + direction;
  event.preventDefault();
  const link = links[next];
  if (!link) return;
  link.scrollIntoView({ block: 'nearest' });
  link.click();
});
$<HTMLInputElement>('#supported-only').addEventListener('change', renderCatalog);
$<HTMLInputElement>('#part-search').addEventListener('input', renderPartControls);
$<HTMLInputElement>('#particle-search').addEventListener('input', renderParticleControls);
$('#part-list').addEventListener('change', (event) => {
  const input = event.target as HTMLInputElement;
  if (!input.matches('input[type="checkbox"]')) return;
  if (input.checked) enabledParts.add(input.value); else enabledParts.delete(input.value);
  syncDefaultPantsWithSkirt();
  renderPartControls();
  assembleParts().catch(showError);
});
$('#particle-list').addEventListener('change', (event) => {
  const input = event.target as HTMLInputElement;
  if (!input.matches('input[type="checkbox"]')) return;
  if (input.checked) enabledParticles.add(input.value); else enabledParticles.delete(input.value);
  renderParticleControls();
  assembleParts().catch(showError);
});
$('#equipment-mode').addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>('button[data-equip-name]');
  if (!button || !weaponVariants.some((variant) => variant.name === button.dataset.equipName)) return;
  selectedWeaponName = button.dataset.equipName!;
  requestedWeaponName = selectedWeaponName;
  updateEquipmentUrl();
  renderEquipmentChoices();
  updateWeaponVariantDisplay();
});
for (const kind of ['weapon', 'fabao'] as const) {
  $<HTMLSelectElement>(`#${kind}-select`).addEventListener('change', (event) => {
    const name = (event.target as HTMLSelectElement).value;
    if (kind === 'weapon') { requestedWeaponName = name; selectedWeaponName = name; }
    else requestedFabaoName = name;
    updateEquipmentUrl();
    refreshEquipmentSelection().catch(showError);
  });
}
$('#model-variant-list').addEventListener('change', (event) => {
  const input = event.target as HTMLInputElement;
  if (!input.matches('input[name="model-variant"]')) return;
  selectModelVariant(input.value).catch((error) => {
    showModelFileError(error instanceof Error ? error.message : String(error));
    renderModelChoices();
  });
});
$('#model-variant-list').addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>('button[data-model-action]');
  if (!button) return;
  const id = button.closest<HTMLElement>('[data-variant-id]')?.dataset.variantId;
  if (!id) return;
  if (button.dataset.modelAction === 'rename') {
    editingModelVariant = id;
    renderModelChoices();
  } else if (button.dataset.modelAction === 'delete') {
    openDeleteModelDialog(id);
  }
});
$<HTMLButtonElement>('#model-delete-cancel').addEventListener('click', () => {
  closeDeleteModelDialog().catch(showError);
});
$<HTMLButtonElement>('#model-delete-confirm').addEventListener('click', () => {
  if (deleteDialogClosing) return;
  const pending = pendingDeleteModel;
  closeDeleteModelDialog().then(() => {
    if (pending && activeEntry?.id === pending.modelId) return deleteModelVariant(pending.id);
  }).catch(showError);
});
$<HTMLDialogElement>('#model-delete-dialog').addEventListener('cancel', (event) => {
  event.preventDefault();
  closeDeleteModelDialog().catch(showError);
});
$<HTMLDialogElement>('#model-delete-dialog').addEventListener('close', () => {
  pendingDeleteModel = null;
});
$('#model-variant-list').addEventListener('keydown', (event) => {
  const input = event.target as HTMLInputElement;
  if (!input.matches('.model-variant-name-input')) return;
  const key = (event as KeyboardEvent).key;
  if (key === 'Escape') {
    editingModelVariant = '';
    renderModelChoices();
  } else if (key === 'Enter') {
    event.preventDefault();
    const id = editingModelVariant;
    if (id) renameModelVariant(id, input.value).catch(showError);
  }
});
$('#model-variant-list').addEventListener('focusout', (event) => {
  const input = event.target as HTMLInputElement;
  if (!input.matches('.model-variant-name-input')) return;
  const id = editingModelVariant;
  if (id) renameModelVariant(id, input.value).catch(showError);
});
$('#download-model').addEventListener('click', () => { downloadSelectedModel().catch(showError); });
$('#upload-model').addEventListener('click', () => { $<HTMLInputElement>('#upload-model-file').click(); });
$('#upload-model-file').addEventListener('change', (event) => {
  const input = event.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) uploadCustomModel(file).catch(showError);
});
renderer.domElement.addEventListener('pointerdown', (event) => {
  viewTransition = null;
  if (!playgroundActive || event.button !== 0) return;
  if (document.pointerLockElement !== renderer.domElement) renderer.domElement.requestPointerLock?.().catch(() => {});
  event.preventDefault();
  event.stopImmediatePropagation();
}, true);
renderer.domElement.addEventListener('mousemove', (event) => {
  rotatePlaygroundCamera(event.movementX, event.movementY);
});
renderer.domElement.addEventListener('contextmenu', (event) => {
  if (playgroundActive) event.preventDefault();
});
renderer.domElement.addEventListener('wheel', (event) => {
  viewTransition = null;
  if (!playgroundActive) return;
  event.preventDefault();
  // Shift + wheel is reported as horizontal scrolling in some browsers.
  const wheelDelta = event.shiftKey && Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
  const delta = wheelDelta * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? window.innerHeight : 1);
  const currentDistance = camera.position.distanceTo(controls.target);
  if (currentDistance <= 0 || playgroundZoomReferenceDistance <= 0) return;
  playgroundZoomTargetDistance = THREE.MathUtils.clamp(
    (playgroundZoomTargetDistance ?? currentDistance) * Math.exp(THREE.MathUtils.clamp(delta, -180, 180) * playgroundZoomSensitivity),
    playgroundZoomReferenceDistance * 0.35,
    playgroundZoomReferenceDistance * 5,
  );
}, { passive: false });
$('#toggle-playground').addEventListener('click', () => {
  if (playgroundActive) leavePlayground(true);
  else enterPlayground().catch(showError);
});
$('#playground-controls-tab').addEventListener('click', () => {
  setPlaygroundControlsCollapsed(!$('#playground-controls').classList.contains('is-collapsed'));
  $<HTMLButtonElement>('#playground-controls-tab').blur();
});
$('#playground-map-toggle').addEventListener('click', () => {
  setPlaygroundMapCollapsed(!$('#playground-map').classList.contains('is-collapsed'));
  $<HTMLButtonElement>('#playground-map-toggle').blur();
});
$('#playground-command-form').addEventListener('submit', (event) => {
  event.preventDefault();
  runPlaygroundCommand($<HTMLInputElement>('#playground-command-input').value);
});
document.querySelectorAll<HTMLButtonElement>('.playground-map-option').forEach((button) => {
  button.addEventListener('click', () => { selectPlaygroundMap(button.dataset.map as PlaygroundMap).catch(showError); });
});
window.addEventListener('keydown', (event) => {
  if (!playgroundActive) return;
  const commandPanel = $<HTMLDivElement>('#playground-command');
  const commandForm = $<HTMLFormElement>('#playground-command-form');
  if (!commandPanel.hidden && !commandForm.hidden) {
    if (event.code === 'Escape') {
      event.preventDefault();
      closePlaygroundCommand();
    }
    return;
  }
  if (!commandPanel.hidden && event.code === 'Escape') {
    event.preventDefault();
    if (playgroundCommandOutputTimer !== null) window.clearTimeout(playgroundCommandOutputTimer);
    playgroundCommandOutputTimer = null;
    commandPanel.hidden = true;
    $<HTMLOutputElement>('#playground-command-output').hidden = true;
    return;
  }
  if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey
    && !(event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement
      || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    openPlaygroundCommand();
    return;
  }
  if (event.code === 'Escape') { event.preventDefault(); leavePlayground(true); return; }
  if (event.code === 'KeyH' && !event.metaKey && !event.ctrlKey && !event.altKey
    && !(event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement)) {
    event.preventDefault();
    if (!event.repeat) {
      const workspace = $('.workspace');
      if (workspace.classList.contains('playground-ui-hidden')) {
        const revealed = !workspace.classList.contains('playground-help-revealed');
        workspace.classList.toggle('playground-help-revealed', revealed);
        workspace.classList.remove('playground-map-revealed');
        if (revealed) setPlaygroundControlsCollapsed(false);
      } else {
        setPlaygroundControlsCollapsed(!$('#playground-controls').classList.contains('is-collapsed'));
      }
    }
    return;
  }
  if (event.code === 'KeyP' && !event.metaKey && !event.ctrlKey && !event.altKey && scenePreviewPlayground
    && !(event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    if (!event.repeat) {
      playgroundHudVisible = !playgroundHudVisible;
      if (playgroundHudVisible) {
        playgroundFpsSampleStart = performance.now();
        playgroundFpsSampleFrames = 0;
      }
      updateSceneCoordinateHud();
    }
    return;
  }
  if (event.code === 'KeyM' && !event.metaKey && !event.ctrlKey && !event.altKey
    && !scenePreviewPlayground
    && !(event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement)) {
    event.preventDefault();
    if (!event.repeat) {
      const workspace = $('.workspace');
      if (workspace.classList.contains('playground-ui-hidden')) {
        const revealed = !workspace.classList.contains('playground-map-revealed');
        workspace.classList.toggle('playground-map-revealed', revealed);
        workspace.classList.remove('playground-help-revealed');
        if (revealed) setPlaygroundMapCollapsed(false);
      } else {
        setPlaygroundMapCollapsed(!$('#playground-map').classList.contains('is-collapsed'));
      }
    }
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey || event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLButtonElement) return;
  if (event.code === 'KeyF' && playgroundAnimations?.fly) {
    event.preventDefault();
    if (!event.repeat) togglePlaygroundFlight();
    return;
  }
  if ((event.code === 'KeyQ' || event.code === 'KeyE') && playgroundFlying) {
    event.preventDefault();
    movementKeys.add(event.code);
    setPlaygroundKeycard(event.code === 'KeyQ' ? 'ascend' : 'descend', playgroundFlying);
    return;
  }
  if (event.code === 'Space') {
    event.preventDefault();
    setPlaygroundKeycard('jump', !playgroundFlying);
    if (!event.repeat) startPlaygroundAction('jump');
    return;
  }
  if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
    event.preventDefault();
    playgroundFlightSprint = true;
    setPlaygroundKeycard('shift', true);
    updatePlaygroundMovementMotion();
    return;
  }
  if (movementKeyCodes.has(event.code)) {
    event.preventDefault();
    movementKeys.add(event.code);
    syncMovementKeycards();
    updatePlaygroundMovementMotion();
  }
});
window.addEventListener('keyup', (event) => {
  if (event.code === 'Space') setPlaygroundKeycard('jump', false);
  if (event.code === 'KeyQ' || event.code === 'KeyE') setPlaygroundKeycard(event.code === 'KeyQ' ? 'ascend' : 'descend', false);
  if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
    playgroundFlightSprint = false;
    setPlaygroundKeycard('shift', false);
  }
  movementKeys.delete(event.code);
  syncMovementKeycards();
  updatePlaygroundMovementMotion();
});
window.addEventListener('blur', () => {
  movementKeys.clear();
  playgroundFlightSprint = false;
  resetPlaygroundKeycards();
  setPlaygroundKeycard('flight', playgroundFlying);
  updatePlaygroundMovementMotion();
});
$('#animation-play').addEventListener('click', () => {
  if (currentAction && mixer) {
    animationPaused = !animationPaused;
    mixer.timeScale = animationPaused ? 0 : animationSpeed;
    setPlayButtonState(animationPaused ? 'play' : 'pause');
  }
  else playSelectedAnimation().catch(showError);
});
$('#animation-select').addEventListener('change', () => { playSelectedAnimation().catch(showError); });
$('#export-model-animation').addEventListener('click', () => { exportSelectedAnimation().catch(showError); });
$('#animation-previous').addEventListener('click', () => stepAnimation(-1));
$('#animation-next').addEventListener('click', () => stepAnimation(1));
$('#toggle-animation-duplicates').addEventListener('click', () => {
  const previous = $<HTMLSelectElement>('#animation-select').value;
  hideAnimationDuplicates = !hideAnimationDuplicates;
  renderAnimationOptions();
  if (previous !== $<HTMLSelectElement>('#animation-select').value) {
    playSelectedAnimation().catch(showError);
  }
});
$('#animation-speed').addEventListener('click', (event) => {
  const speeds = [1, 2, 0.5];
  animationSpeed = speeds[(speeds.indexOf(animationSpeed) + 1) % speeds.length];
  const button = event.currentTarget as HTMLButtonElement;
  button.textContent = `${animationSpeed}x`;
  button.setAttribute('aria-label', `播放速度：${animationSpeed} 倍，点击切换`);
  if (mixer && !animationPaused) mixer.timeScale = animationSpeed;
});
$<HTMLInputElement>('#animation-progress').addEventListener('input', (event) => { if (currentAction && currentClip) currentAction.time = Number((event.currentTarget as HTMLInputElement).value) * currentClip.duration; });

new ResizeObserver(resize).observe(stage);
function animate(): void {
  const delta = Math.min(clock.getDelta(), 0.1);
  updatePlaygroundRenderScaling();
  updatePlaygroundFpsOutput();
  equipmentGfxTime += delta;
  if (currentAction && !animationPaused) skillGfxElapsed += delta * animationSpeed;
  equipmentGfxUpdates.forEach((update) => update(equipmentGfxTime));
  characterParticleUpdates.forEach((update) => update(equipmentGfxTime));
  if (waterUpdate) {
    waterTime += delta;
    waterUpdate(waterTime);
  }
  sceneWindUpdate?.(waterTime);
  scenePreviewNpcMixers.forEach((npcMixer) => npcMixer.update(delta));
  for (const label of scenePreviewNpcNameLabels) {
    label.updateWorldMatrix(true, false);
    const maxDistance = Number(label.userData.maxDistance) || 90;
    label.visible = camera.position.distanceToSquared(label.getWorldPosition(scenePreviewNpcLabelPosition)) <= maxDistance * maxDistance;
  }
  if (playgroundActive && playgroundAnimations) {
    const forward = Number(movementPressed('KeyW')) - Number(movementPressed('KeyS'));
    const sideways = Number(movementPressed('KeyD')) - Number(movementPressed('KeyA'));
    const moving = forward !== 0 || sideways !== 0;
    const running = usePlaygroundRun();
    const flightSpeedMultiplier = !playgroundFlightSprint
      ? playgroundFlightMultiplier : playgroundFlightSprintMultiplier;
    const runSpeed = playgroundWalkSpeed * playgroundRunMultiplier;
    const horizontalSpeed = playgroundFlying ? playgroundWalkSpeed * flightSpeedMultiplier : running ? runSpeed : playgroundWalkSpeed;
    if (moving) {
      camera.getWorldDirection(cameraForward).setY(0).normalize();
      cameraRight.crossVectors(cameraForward, worldUp).normalize();
      movementDirection.copy(cameraForward).multiplyScalar(forward).addScaledVector(cameraRight, sideways).normalize();
      const targetYaw = Math.atan2(-movementDirection.x, -movementDirection.z);
      const yawDifference = Math.atan2(Math.sin(targetYaw - modelRoot.rotation.y), Math.cos(targetYaw - modelRoot.rotation.y));
      const turnStep = yawDifference * (1 - Math.exp(-playgroundTurnResponse * delta));
      modelRoot.rotation.y += THREE.MathUtils.clamp(turnStep, -playgroundTurnSpeed * delta, playgroundTurnSpeed * delta);
      targetVelocity.copy(movementDirection).multiplyScalar(horizontalSpeed);
    } else {
      targetVelocity.set(0, 0, 0);
    }
    const response = moving ? playgroundAcceleration : playgroundDeceleration;
    movementVelocity.lerp(targetVelocity, 1 - Math.exp(-response * delta));
    if (!moving && movementVelocity.lengthSq() < 0.01) movementVelocity.set(0, 0, 0);
    const previousPosition = modelRoot.position.clone();
    movementStep.copy(movementVelocity).multiplyScalar(delta);
    modelRoot.position.add(movementStep);
    if (playgroundFlying) {
      if (sceneBackgroundLoaded && sceneTerrainHeight
        && sceneTerrainHeight(modelRoot.position.x, modelRoot.position.z) === undefined) {
        modelRoot.position.x = previousPosition.x;
        modelRoot.position.z = previousPosition.z;
      }
      const vertical = Number(movementKeys.has('KeyQ')) - Number(movementKeys.has('KeyE'));
      const ground = sceneBackgroundLoaded && sceneTerrainHeight
        ? sceneTerrainHeight(modelRoot.position.x, modelRoot.position.z)
        : undefined;
      const minimumY = ground === undefined ? playgroundFlightGroundY : ground + playgroundGroundOffset;
      modelRoot.position.y = Math.max(minimumY, modelRoot.position.y
        + vertical * playgroundWalkSpeed * flightSpeedMultiplier * delta);
    } else {
      clampPlaygroundPosition(previousPosition);
    }
    movementStep.copy(modelRoot.position).sub(previousPosition);
    movePlaygroundView(movementStep);
    if (!playgroundFlying) requestScenePreviewObjectsNear(modelRoot.position.x, modelRoot.position.z);
    if (scenePreviewPlayground) loadScenePreviewNpcsAt(modelRoot.position.x, modelRoot.position.z);
    updateSceneCoordinateHud();
    updatePlaygroundMovementMotion();
  }
  mixer?.update(delta);
  if (playgroundActive && playgroundOneShot && currentAction && currentClip
    && currentAction.time >= currentClip.duration - 0.001) {
    playgroundOneShot = null;
    updatePlaygroundMovementMotion();
  }
  if (mixer) {
    fadingOutActions = fadingOutActions.filter(({ action, until }) => {
      if (mixer!.time < until) return true;
      action.stop();
      return false;
    });
    if (!animationPaused && sequenceClips.length > 1 && currentAction && currentClip) {
      const nextIndex = (sequenceIndex + 1) % sequenceClips.length;
      const duration = transitionDuration(currentClip, sequenceClips[nextIndex].clip);
      if (currentAction.time >= currentClip.duration - duration) startSequenceClip(nextIndex);
    }
  }
  if (currentAction && currentClip) {
    $<HTMLInputElement>('#animation-progress').value = String(currentClip.duration > 0 ? currentAction.time / currentClip.duration : 0);
    setText('#animation-time', `${currentAction.time.toFixed(2)} / ${currentClip.duration.toFixed(2)}`);
  }
  if (viewTransition) {
    viewTransition.elapsed = Math.min(viewTransition.elapsed + delta, playgroundCameraTransitionSeconds);
    const progress = viewTransition.elapsed / playgroundCameraTransitionSeconds;
    const eased = 1 - (1 - progress) ** 3;
    camera.position.lerpVectors(viewTransition.fromPosition, viewTransition.toPosition, eased);
    controls.target.lerpVectors(viewTransition.fromTarget, viewTransition.toTarget, eased);
    if (progress >= 1) viewTransition = null;
  }
  if (playgroundActive && !viewTransition && playgroundZoomTargetDistance !== null) {
    const currentDistance = camera.position.distanceTo(controls.target);
    const response = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 1 - Math.exp(-playgroundZoomResponse * delta);
    const allowedDistance = sceneSafeCameraDistance(playgroundZoomTargetDistance);
    const nextDistance = THREE.MathUtils.lerp(currentDistance, allowedDistance, response);
    if (currentDistance > 0 && Math.abs(nextDistance - currentDistance) > 0.000001) {
      camera.position.sub(controls.target).multiplyScalar(nextDistance / currentDistance).add(controls.target);
    }
  }
  keepPlaygroundCameraAboveTerrain();
  if (playgroundActive && sceneBackgroundLoaded) {
    sceneTerrainLodUpdate?.(modelRoot.position.x, modelRoot.position.z);
    if (scenePreviewPlayground) sceneTerrainTextureDetailUpdate?.(modelRoot.position.x, modelRoot.position.z, true);
    for (const group of sceneObjectLodGroups) updateSceneObjectVisibility(group, modelRoot.position.x, modelRoot.position.z);
  }
  if (sceneBackgroundLoaded && playgroundActive && modelRoot.position.distanceToSquared(sceneShadowAnchor) > 4) {
    positionSceneSun(modelRoot.position);
  }
  const sceneSky = sceneAtmosphere?.sky;
  if (sceneBackgroundLoaded && sceneSky?.userData.followCamera && sceneSky.parent) {
    sceneSky.position.copy(sceneSky.parent.worldToLocal(camera.getWorldPosition(sceneSkyCameraWorld)));
    sceneSky.position.y += Number(sceneSky.userData.biasY) || 0;
  }
  controls.update();
  updateSceneCoordinateHud();
  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}

async function prepareScenePreviewCharacter(params: URLSearchParams, readyMessage: string): Promise<void> {
  setLoadState('正在准备 zj_houzi_014…');
  const modelResponse = await fetch('/model-catalog.json');
  if (!modelResponse.ok) throw new Error(`模型目录读取失败 (${modelResponse.status})`);
  catalog = await modelResponse.json() as ModelCatalog;
  const requestedCharacter = params.get('character')?.trim();
  const hero = catalog.models.find((entry) => entry.id === requestedCharacter && entry.id.startsWith('zj_') && entry.supported)
    ?? catalog.models.find((entry) => entry.id === 'zj_houzi_014' && entry.supported)
    ?? catalog.models.find((entry) => entry.id.startsWith('zj_') && entry.supported);
  if (!hero) throw new Error('默认角色 zj_houzi_014 不可载入');
  scenePreviewPlayground = true;
  $<HTMLSelectElement>('#scene-character-select').value = hero.id;
  renderSceneCharacterChoices();
  await loadEntry(hero);
  modelRoot.position.copy(sceneSpawn);
  modelRoot.visible = false;
  setText('#model-name', selectedCustomScene?.name ?? selectedSceneName);
  sceneEnvironmentRoot!.visible = true;
  sceneBackgroundLoaded = true;
  setSceneAppearance(true);
  scene.background = new THREE.Color(0xd9e8e7);
  keyLight.castShadow = false;
  camera.position.copy(scenePreviewCameraPosition);
  controls.target.copy(scenePreviewCameraTarget);
  camera.far = scenePreviewCameraFar;
  controls.maxDistance = scenePreviewMaxDistance;
  camera.updateProjectionMatrix();
  controls.update();
  $('.workspace').classList.add('scene-playground-ready');
  $<HTMLButtonElement>('#toggle-playground').hidden = false;
  updatePlaygroundButton();
  setLoadState(readyMessage);
}

async function init(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  if (params.has('object') && !params.has('model') && !params.has('scene')) {
    $('.workspace').classList.add('object-preview-mode', 'object-catalog-mode');
    setLoadState('正在读取物品目录…');
    const response = await fetch('/object-catalog.json');
    if (!response.ok) throw new Error(`物品目录读取失败 (${response.status})`);
    objectCatalog = ((await response.json()) as { objects: ObjectCatalogEntry[] }).objects;
    selectedObjectId = params.get('object')?.trim() || objectCatalog[0]?.id || '';
    const selected = objectCatalog.find((entry) => entry.id === selectedObjectId);
    if (!selected) throw new Error(`物品目录不存在：${selectedObjectId}`);
    selectedObjectFile = params.get('file')?.trim() || selected.files[0];
    if (!selected.files.includes(selectedObjectFile)) throw new Error(`物品文件不存在：${selectedObjectFile}`);
    if (!params.get('object')) history.replaceState(null, '', `?object=${encodeURIComponent(selectedObjectId)}`);
    try {
      const saved = JSON.parse(sessionStorage.getItem('object-list-scroll') || 'null') as { object: string; query: string } | null;
      if (saved?.object === selectedObjectId) $<HTMLInputElement>('#object-search').value = saved.query || '';
    } catch { /* Ignore stale scroll state. */ }
    renderObjectCatalog();
    setText('#model-name', selectedObjectId);
    setLoadState(`正在载入 ${selectedObjectId}…`);
    let preview: Awaited<ReturnType<typeof loadSpecialObjectPreview>> | undefined;
    let lastError: unknown;
    // Some object folders begin with navigation-only CTY/ORT files. When no
    // specific file was requested, keep looking for the first visible model.
    for (const file of params.has('file') ? [selectedObjectFile] : selected.files) {
      try {
        preview = await loadSpecialObjectPreview(file);
        selectedObjectFile = file;
        break;
      } catch (error) {
        lastError = error;
      }
    }
    if (!preview) throw lastError ?? new Error(`物品没有可显示的网格：${selectedObjectId}`);
    modelRoot.add(preview.group);
    modelRoot.updateMatrixWorld(true);
    resize();
    fitCamera();
    setLoadState(`${preview.parts} 个部件${preview.missing ? ` · ${preview.missing} 个未载入` : ''}`);
    return;
  }
  const sceneParam = params.get('scene')?.trim();
  if (params.has('scene') && !params.has('model')) {
    $('.workspace').classList.add('scene-preview-mode', 'scene-catalog-mode');
    $<HTMLElement>('#scene-sidebar').hidden = false;
    await loadCustomScenes();
    const response = await fetch('/scene-catalog.json');
    if (!response.ok) throw new Error(`场景目录读取失败 (${response.status})`);
    sceneCatalog = ((await response.json()) as { scenes: SceneCatalogEntry[] }).scenes;
    selectedSceneName = sceneParam || sceneCatalog.find((entry) => entry.available)?.name || '';
    setText('#scene-sidebar-name', selectedSceneName);
    selectedCustomScene = selectedSceneName.startsWith('custom:')
      ? getCustomScene(selectedSceneName.slice('custom:'.length)) ?? null : null;
    if (!sceneParam && selectedSceneName) history.replaceState(null, '', `?scene=${encodeURIComponent(selectedSceneName)}`);
    try {
      const saved = JSON.parse(sessionStorage.getItem('scene-list-scroll') || 'null') as { scene: string; query: string } | null;
      if (saved?.scene === selectedSceneName) $<HTMLInputElement>('#scene-search').value = saved.query || '';
    } catch { /* Ignore stale scroll state. */ }
    renderSceneCatalog();
    if (selectedSceneName.startsWith('custom:')) {
      if (!selectedCustomScene) throw new Error('自定义场景不存在，可能已从当前浏览器中清除');
      const saved = selectedCustomScene;
      $<HTMLAnchorElement>('#edit-custom-scene').href = `/map-editor.html?id=${encodeURIComponent(saved.id)}`;
      $<HTMLElement>('#scene-custom-actions').hidden = false;
      setText('#scene-sidebar-name', saved.name);
      setText('#scene-sidebar-meta', `自定义场景 · ${saved.placements.length} 个自建物件`);
      setText('#model-name', saved.name);
      setLoadState(`正在读取 ${saved.name}…`);
      selectedPlaygroundMap = 'empty';
      const loaded = await loadCustomScenePreview(saved, renderer.capabilities.getMaxAnisotropy());
      scene.add(loaded.group);
      sceneEnvironmentRoot = loaded.group;
      sceneNativeObjectRoot = loaded.nativeBase?.root ?? null;
      sceneTerrainHeight = loaded.heightAt;
      sceneTerrainLodUpdate = loaded.nativeBase?.terrain.updateLod ?? null;
      sceneTerrainTextureDetailUpdate = loaded.nativeBase?.terrain.updateTextureDetail ?? null;
      sceneObjectLodGroups = [];
      sceneColliders = loaded.colliders;
      sceneSurfaces = loaded.surfaces;
      sceneCollisionMirrored = Boolean(loaded.nativeBase);
      scenePreviewObjectTiles = loaded.nativeBase?.terrain.tiles ?? [];
      scenePreviewObjectCenterX = loaded.nativeBase?.terrain.centerX ?? 0;
      scenePreviewObjectCenterZ = loaded.nativeBase?.terrain.centerZ ?? 0;
      sceneAtmosphere = null;
      sceneSpawn.set(0, 0, 0);
      if (loaded.nativeBase && saved.baseScene) {
        const terrain = loaded.nativeBase.terrain;
        sceneAtmosphere = await loadSceneAtmosphere(saved.baseScene).catch(() => null);
        if (sceneAtmosphere) loaded.nativeBase.root.add(sceneAtmosphere.sky);
        const spawn = await loadSceneSpawn(saved.baseScene, terrain.tiles, terrain.centerX, terrain.centerZ, terrain.heightAt);
        sceneSpawn.copy(spawn.position);
      } else for (let radius = 0; radius <= 20; radius += 4) {
        const candidate = radius === 0 ? [{ x: 0, z: 0 }] : [
          { x: radius, z: 0 }, { x: -radius, z: 0 }, { x: 0, z: radius }, { x: 0, z: -radius },
        ];
        const open = candidate.find(({ x, z }) => loaded.heightAt(x, z) !== undefined
          && !loaded.colliders.some((collider) => collider.blocksMovement && collider.minY < 3
            && collider.maxY > 0 && x >= collider.minX - 1 && x <= collider.maxX + 1
            && z >= collider.minZ - 1 && z <= collider.maxZ + 1));
        if (open) { sceneSpawn.set(open.x, 0, open.z); break; }
      }
      scenePreviewCenter.copy(loaded.nativeBase?.terrain.center ?? new THREE.Vector3());
      scenePreviewNpcsEnabled = false;
      $<HTMLElement>('.scene-sidebar-npc-section').hidden = true;
      sceneBackgroundLoaded = true;
      setSceneAppearance(true);
      scene.background = new THREE.Color(0xd9e8e7);
      keyLight.castShadow = false;
      const bounds = new THREE.Box3().setFromObject(loaded.nativeBase?.terrain.group ?? loaded.group);
      const size = bounds.getSize(new THREE.Vector3());
      const viewCenter = bounds.getCenter(new THREE.Vector3());
      const span = Math.max(size.x, size.z, saved.plotSize);
      const distance = span * 1.5;
      controls.target.copy(viewCenter);
      camera.position.copy(viewCenter).add(new THREE.Vector3(distance * .65, distance * .7, distance * .85));
      camera.far = Math.max(5000, distance * 5);
      controls.maxDistance = Math.max(2200, distance * 3);
      camera.updateProjectionMatrix();
      controls.update();
      scenePreviewCameraPosition.copy(camera.position);
      scenePreviewCameraTarget.copy(controls.target);
      scenePreviewCameraFar = camera.far;
      scenePreviewMaxDistance = controls.maxDistance;
      await prepareScenePreviewCharacter(params,
        `${saved.placements.length} 个自建物件已加载${loaded.nativeBase ? ` · ${loaded.nativeBase.terrain.tileCount} 地块` : ''}${loaded.missing.length ? ` · ${loaded.missing.length} 个资源缺失（红框标记）` : ''}${loaded.missingGroundTextures.length ? ` · 地面贴图加载失败：${[...new Set(loaded.missingGroundTextures)].join('、')}` : ''}`);
      return;
    }
    const selected = sceneCatalog.find((entry) => entry.name === selectedSceneName);
    if (!selected) throw new Error(`场景目录不存在：${selectedSceneName}`);
    setText('#scene-sidebar-meta', `${selected.tiles} 地块 · ${selected.heightTiles} 高度 · ${selected.textureTiles} 贴图`);
    $<HTMLAnchorElement>('#create-scene-from-base').href = `/map-editor.html?base=${encodeURIComponent(selectedSceneName)}`;
    $<HTMLAnchorElement>('#create-scene-from-base').hidden = false;
    setText('#model-name', selectedSceneName);
    if (!selected.available) throw new Error(`场景 ${selectedSceneName} 缺少可用的地面数据`);
    setLoadState(`正在读取 ${selectedSceneName} 地面…`);
    selectedPlaygroundMap = 'fb_xiaosangcun';
    sceneObjectLodGroups = [];
    const environment = new THREE.Group();
    environment.scale.x = -1;
    const terrain = await loadSceneTerrain(selectedSceneName, {
      groundOnly: true,
      distanceLod: true,
      onProgress: (done, total) => setLoadState(`正在读取 ${selectedSceneName} 地块 ${done} / ${total}`),
    });
    environment.add(terrain.group);
    sceneAtmosphere = await loadSceneAtmosphere(selectedSceneName).catch(() => null);
    if (sceneAtmosphere) environment.add(sceneAtmosphere.sky);
    scene.add(environment);
    sceneEnvironmentRoot = environment;
    sceneNativeObjectRoot = environment;
    sceneTerrainHeight = (x, z) => terrain.heightAt(-x, z);
    sceneTerrainLodUpdate = terrain.updateLod;
    sceneTerrainTextureDetailUpdate = terrain.updateTextureDetail;
    const npcAliases = params.getAll('npc').flatMap((value) => value.split(','))
      .map((alias) => alias.trim()).filter(Boolean);
    const spawn = await loadSceneSpawn(selectedSceneName, terrain.tiles, terrain.centerX, terrain.centerZ, terrain.heightAt);
    sceneSpawn.copy(spawn.position);
    sceneCollisionMirrored = true;
    scenePreviewObjectTiles = terrain.tiles;
    scenePreviewObjectCenterX = terrain.centerX;
    scenePreviewObjectCenterZ = terrain.centerZ;
    scenePreviewCenter.copy(terrain.center);
    scenePreviewNpcRoot = new THREE.Group();
    scenePreviewNpcRoot.name = `${selectedSceneName} NPCs`;
    environment.add(scenePreviewNpcRoot);
    scenePreviewNpcLabelRoot = new THREE.Group();
    scenePreviewNpcLabelRoot.name = `${selectedSceneName} NPC names`;
    scene.add(scenePreviewNpcLabelRoot);
    scenePreviewNpcAliases = npcAliases.length ? npcAliases : ['all'];
    scenePreviewLoadedNpcTiles.clear();
    scenePreviewPendingNpcTiles.clear();
    scenePreviewLastNpcTile = '';
    scenePreviewNpcCount = 0;
    scenePreviewNpcsEnabled = npcAliases.length > 0;
    $<HTMLInputElement>('#scene-load-npcs').checked = scenePreviewNpcsEnabled;
    $<HTMLInputElement>('#scene-load-npcs').disabled = false;
    sceneBackgroundLoaded = true;
    setSceneAppearance(true);
    scene.background = new THREE.Color(0xd9e8e7);
    keyLight.castShadow = false;
    const bounds = new THREE.Box3().setFromObject(terrain.group);
    const size = bounds.getSize(new THREE.Vector3());
    const viewCenter = bounds.getCenter(new THREE.Vector3());
    const span = Math.max(size.x, size.z, 256);
    const distance = span * 1.5;
    controls.target.copy(viewCenter);
    camera.position.copy(viewCenter).add(new THREE.Vector3(distance * .65, distance * .7, distance * .85));
    camera.far = Math.max(5000, distance * 5);
    controls.maxDistance = Math.max(2200, distance * 3);
    camera.updateProjectionMatrix();
    controls.update();
    scenePreviewCameraPosition.copy(camera.position);
    scenePreviewCameraTarget.copy(controls.target);
    scenePreviewCameraFar = camera.far;
    scenePreviewMaxDistance = controls.maxDistance;
    await prepareScenePreviewCharacter(params,
      `${terrain.tileCount} / ${terrain.tiles.length} 地块已加载${terrain.missingTiles.length ? ` · ${terrain.missingTiles.length} 块缺少可用地面` : ''}`);
    return;
  }
  if (sceneParam) {
    if (sceneParam !== 'fb_xiaosangcun') throw new Error(`尚未接入场景：${sceneParam}`);
    selectedPlaygroundMap = 'fb_xiaosangcun';
    $('.workspace').classList.add('scene-preview-mode');
    const hasModel = Boolean(params.get('model')?.trim());
    $('.workspace').classList.toggle('scene-playground-ready', hasModel);
    $<HTMLButtonElement>('#toggle-playground').hidden = !hasModel;
    setText('#model-name', sceneParam);
    setLoadState('正在读取小桑村地形');
    await loadXiaosangScene();
    activateSceneMap('fb_xiaosangcun');
    if (!hasModel) {
      sceneBackgroundLoaded = true;
      sceneEnvironmentRoot!.visible = true;
      setSceneAppearance(true);
      controls.target.copy(scenePreviewCenter);
      camera.position.set(420, 340, 560);
      controls.update();
      return;
    }
  }
  const response = await fetch('/model-catalog.json');
  if (!response.ok) throw new Error(`模型目录读取失败 (${response.status})`);
  catalog = await response.json() as ModelCatalog;
  renderCatalog();
  const modelParam = params.get('model')?.trim();
  requestedWeaponName = params.get('weapon')?.trim() || '';
  requestedFabaoName = params.get('fabao')?.trim() || '';
  const customizeParam = params.get('customize')?.trim() || '00';
  const cctParam = params.get('cct')?.trim();
  const requestedAnimations = params.getAll('animation').flatMap((value) => value.split(',')).map((name) => name.trim()).filter(Boolean);
  const hasPartsParam = params.has('parts') || params.has('part');
  const requestedParts = hasPartsParam
    ? [...params.getAll('parts'), ...params.getAll('part')].flatMap((value) => value.split(',')).map((name) => name.trim()).filter(Boolean)
    : undefined;
  if (hasPartsParam && !requestedParts?.length) throw new Error('URL 的 parts 参数为空；请指定至少一个部件名称');
  if (params.has('animation') && !requestedAnimations.length) throw new Error('URL 的 animation 参数为空；请指定动作代码');
  if (!/^(?:00|0[1-9]|[1-9]\d+)$/.test(customizeParam)) throw new Error('URL 的 customize 参数应为 00、01、02 等数字编号');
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
  await loadEntry(initial, requestedParts, selectedConfig, requestedAnimations, customizeParam);
}

resize();
animate();
init().catch(showError);
