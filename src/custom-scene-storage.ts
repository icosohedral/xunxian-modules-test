export type CustomScenePlacement = {
  id: string;
  asset: string;
  parentId: string | null;
  position: [number, number, number];
  rotationY: number;
  scale: number;
};

export type GroundPaintStroke = { radius: number; points: [number, number][] };
export type GroundPaintLayer = { texture: string; tileSize: number; strokes: GroundPaintStroke[] };
export type NativeSceneObjectEdit = {
  id: string;
  position: [number, number, number];
  rotationY: number;
  scale: number;
  hidden: boolean;
};

export type CustomScene = {
  version: 1;
  id: string;
  name: string;
  plotSize: number;
  baseScene?: string;
  nativeObjectEdits?: NativeSceneObjectEdit[];
  groundTextureTileSize?: number;
  groundLayers?: GroundPaintLayer[];
  updatedAt: string;
  placements: CustomScenePlacement[];
};

const storageKey = 'xunxian-custom-scenes-v1';
const migratedKey = 'xunxian-custom-scenes-migrated-v1';
const apiPath = '/api/custom-scenes';

function isPlacement(value: unknown): value is CustomScenePlacement {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<CustomScenePlacement>;
  return typeof item.id === 'string' && typeof item.asset === 'string'
    && (item.parentId === null || typeof item.parentId === 'string')
    && Array.isArray(item.position) && item.position.length === 3
    && item.position.every((coordinate) => typeof coordinate === 'number' && Number.isFinite(coordinate))
    && typeof item.rotationY === 'number' && Number.isFinite(item.rotationY)
    && typeof item.scale === 'number' && Number.isFinite(item.scale) && item.scale > 0;
}

function isGroundPaintLayer(value: unknown): value is GroundPaintLayer {
  if (!value || typeof value !== 'object') return false;
  const layer = value as Partial<GroundPaintLayer>;
  return typeof layer.texture === 'string' && /^terr\/[\w.-]+\.dds$/i.test(layer.texture)
    && typeof layer.tileSize === 'number' && [4, 8, 16, 32, 64].includes(layer.tileSize)
    && Array.isArray(layer.strokes) && layer.strokes.length <= 10000
    && layer.strokes.every((stroke) => stroke && typeof stroke.radius === 'number' && Number.isFinite(stroke.radius)
      && stroke.radius >= 1 && stroke.radius <= 64 && Array.isArray(stroke.points) && stroke.points.length <= 10000
      && stroke.points.every((point) => Array.isArray(point) && point.length === 2
        && point.every((coordinate) => typeof coordinate === 'number' && Number.isFinite(coordinate))));
}

function isNativeObjectEdit(value: unknown): value is NativeSceneObjectEdit {
  if (!value || typeof value !== 'object') return false;
  const edit = value as Partial<NativeSceneObjectEdit>;
  return typeof edit.id === 'string' && /^(?:sites2|ornaments2|citys2):-?\d+,-?\d+:\d+$/.test(edit.id)
    && Array.isArray(edit.position) && edit.position.length === 3
    && edit.position.every((coordinate) => typeof coordinate === 'number' && Number.isFinite(coordinate))
    && typeof edit.rotationY === 'number' && Number.isFinite(edit.rotationY)
    && typeof edit.scale === 'number' && Number.isFinite(edit.scale) && edit.scale > 0 && edit.scale <= 20
    && typeof edit.hidden === 'boolean';
}

function isCustomScene(value: unknown): value is CustomScene {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<CustomScene>;
  return item.version === 1 && typeof item.id === 'string' && typeof item.name === 'string'
    && typeof item.plotSize === 'number' && [128, 256, 512, 1024].includes(item.plotSize)
    && (item.baseScene === undefined || (typeof item.baseScene === 'string' && /^[\w-]{1,80}$/.test(item.baseScene)))
    && (item.nativeObjectEdits === undefined || (Boolean(item.baseScene) && Array.isArray(item.nativeObjectEdits)
      && item.nativeObjectEdits.length <= 10000 && item.nativeObjectEdits.every(isNativeObjectEdit)))
    && (item.groundTextureTileSize === undefined || [4, 8, 16, 32, 64].includes(item.groundTextureTileSize))
    && (item.groundLayers === undefined || (Array.isArray(item.groundLayers) && item.groundLayers.length <= 64 && item.groundLayers.every(isGroundPaintLayer)))
    && typeof item.updatedAt === 'string' && Array.isArray(item.placements)
    && item.placements.every(isPlacement);
}

function browserScenes(): CustomScene[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(isCustomScene).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) : [];
  } catch {
    return [];
  }
}

function migratedSceneIds(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(migratedKey) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

let scenes = browserScenes();
let loadPromise: Promise<CustomScene[]> | null = null;

async function writeProjectScene(scene: CustomScene): Promise<void> {
  const response = await fetch(apiPath, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(scene),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(result.error || `场景写入项目失败 (${response.status})`);
  }
}

export async function loadCustomScenes(): Promise<CustomScene[]> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    const response = await fetch(apiPath, { cache: 'no-store' });
    if (!response.ok) throw new Error(`项目场景读取失败 (${response.status})`);
    const parsed: unknown = await response.json();
    if (!Array.isArray(parsed) || !parsed.every(isCustomScene)) throw new Error('项目场景文件格式无效');
    const projectScenes = parsed as CustomScene[];
    const projectIds = new Set(projectScenes.map((scene) => scene.id));
    const migratedIds = migratedSceneIds();
    for (const legacy of browserScenes()) {
      if (projectIds.has(legacy.id)) {
        migratedIds.add(legacy.id);
        continue;
      }
      if (migratedIds.has(legacy.id)) continue;
      await writeProjectScene(legacy);
      projectScenes.push(legacy);
      projectIds.add(legacy.id);
      migratedIds.add(legacy.id);
    }
    try { localStorage.setItem(migratedKey, JSON.stringify([...migratedIds])); }
    catch { /* The project file remains the source of truth. */ }
    scenes = projectScenes.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return scenes;
  })().catch((error) => {
    loadPromise = null;
    throw error;
  });
  return loadPromise;
}

export function listCustomScenes(): CustomScene[] { return scenes; }

export function getCustomScene(id: string): CustomScene | undefined {
  return scenes.find((scene) => scene.id === id);
}

export function nextCustomSceneName(): string {
  const names = new Set(listCustomScenes().map((scene) => scene.name));
  for (let number = 1; ; number++) {
    const name = `自定义场景 ${number}`;
    if (!names.has(name)) return name;
  }
}

export function customSceneName(value: string): string {
  const name = value.trim().replace(/\s+/g, ' ').slice(0, 40);
  if (!name) return nextCustomSceneName();
  return name.startsWith('自定义') ? name : `自定义 · ${name}`;
}

export async function saveCustomScene(scene: CustomScene): Promise<void> {
  if (!isCustomScene(scene)) throw new Error('场景数据格式无效');
  await writeProjectScene(scene);
  scenes = [scene, ...scenes.filter((entry) => entry.id !== scene.id)]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function deleteCustomScene(id: string): Promise<void> {
  const response = await fetch(`${apiPath}?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!response.ok) {
    const result = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(result.error || `场景删除失败 (${response.status})`);
  }
  scenes = scenes.filter((scene) => scene.id !== id);
  try {
    const migratedIds = migratedSceneIds();
    migratedIds.add(id);
    localStorage.setItem(migratedKey, JSON.stringify([...migratedIds]));
  } catch { /* The project scene has already been deleted. */ }
  try { localStorage.setItem(storageKey, JSON.stringify(browserScenes().filter((scene) => scene.id !== id))); }
  catch { /* The migration marker prevents a legacy copy from being restored. */ }
}
