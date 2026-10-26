import { defineConfig } from 'vite';
import type { ViteDevServer } from 'vite';
import { createReadStream, statSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { readAnimationNotes } from './scripts/read-animation-notes.mjs';
import { exportModel } from './scripts/export-model-glb.mjs';

const projectRoot = process.cwd();
const execFileAsync = promisify(execFile);
const assetsRoot = path.resolve('assets');
const customModelsRoot = path.join(projectRoot, 'public', 'custom-models');
const catalogPath = path.join(projectRoot, 'public', 'model-catalog.json');
const resourceLabelsPath = path.join(projectRoot, 'docs', 'resource-labels.json');
const customScenesPath = path.join(projectRoot, 'docs', 'custom-scenes.json');
const notesPaths = [path.join(projectRoot, 'docs', 'action-prefix-notes.json'), path.join(projectRoot, 'docs', 'spr_list.txt')];
const mimeTypes: Record<string, string> = {
  '.cct': 'application/octet-stream', '.cmf': 'application/octet-stream',
  '.pmf': 'application/octet-stream', '.psf': 'application/octet-stream',
  '.paf': 'application/octet-stream', '.dds': 'application/octet-stream',
};

function modelAssetsPlugin() {
  const middleware = (request: IncomingMessage, response: ServerResponse, next: () => void) => {
    const prefix = '/model-assets/';
    const url = request.url?.split('?', 1)[0] ?? '';
    if (!url.startsWith(prefix)) return next();
    const relative = decodeURIComponent(url.slice(prefix.length));
    const filename = path.resolve(assetsRoot, relative);
    if (!filename.startsWith(`${assetsRoot}${path.sep}`)) {
      response.statusCode = 403;
      return response.end();
    }
    try {
      const stat = statSync(filename);
      if (!stat.isFile()) return next();
      response.setHeader('Content-Type', mimeTypes[path.extname(filename).toLowerCase()] ?? 'application/octet-stream');
      response.setHeader('Content-Length', String(stat.size));
      response.setHeader('Cache-Control', 'public, max-age=3600');
      createReadStream(filename).pipe(response);
    } catch {
      next();
    }
  };
  return {
    name: 'local-model-assets',
    configureServer(server: { middlewares: { use(fn: typeof middleware): void } }) { server.middlewares.use(middleware); },
    configurePreviewServer(server: { middlewares: { use(fn: typeof middleware): void } }) { server.middlewares.use(middleware); },
  };
}

function liveAnimationNotesPlugin() {
  return {
    name: 'live-animation-notes',
    configureServer(server: ViteDevServer) {
      server.watcher.add(notesPaths);
      server.watcher.on('change', (file) => {
        if (notesPaths.includes(path.resolve(file))) server.ws.send({ type: 'full-reload' });
      });
      server.middlewares.use(async (request, response, next) => {
        if (request.url?.split('?', 1)[0] !== '/model-catalog.json') return next();
        try {
          const [source, notes] = await Promise.all([readFile(catalogPath, 'utf8'), readAnimationNotes(projectRoot)]);
          const catalog = { ...JSON.parse(source), ...notes };
          response.setHeader('Content-Type', 'application/json; charset=utf-8');
          response.setHeader('Cache-Control', 'no-store');
          response.end(JSON.stringify(catalog));
        } catch (error) {
          next(error);
        }
      });
    },
  };
}

function mapEditorNoHmrPlugin() {
  return {
    name: 'map-editor-no-hmr',
    apply: 'serve' as const,
    transformIndexHtml: {
      order: 'post' as const,
      handler(html: string, context: { path: string }) {
        if (context.path !== '/map-editor.html') return html;
        return html.replace(/\s*<script type="module" src="\/@vite\/client"><\/script>/, '');
      },
    },
  };
}

function blenderExportPlugin() {
  const middleware = async (request: IncomingMessage, response: ServerResponse, next: () => void) => {
    const route = request.url?.split('?', 1)[0];
    if (route !== '/api/export-model-blend' && route !== '/api/export-model-glb') return next();
    if (request.method !== 'POST') {
      response.statusCode = 405;
      response.setHeader('Allow', 'POST');
      response.end();
      return;
    }
    let temporaryDirectory: string | undefined;
    try {
      const chunks: Buffer[] = [];
      let length = 0;
      for await (const chunk of request) {
        length += chunk.length;
        if (length > 32768) throw new Error('导出请求过大');
        chunks.push(chunk);
      }
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const { model, cct, parts, animation, animationFiles } = payload;
      if (typeof model !== 'string' || !/^[\w-]+$/.test(model)
        || typeof cct !== 'string' || !/^[\w-]+(?:\.cct)?$/.test(cct)
        || !Array.isArray(parts) || !parts.length || parts.length > 256
        || parts.some((part) => typeof part !== 'string' || part.length > 128)
        || (route === '/api/export-model-blend' && (typeof animation !== 'string' || !/^[\w-]+$/.test(animation)
          || !Array.isArray(animationFiles) || !animationFiles.length || animationFiles.length > 6))) {
        throw new Error('模型、部件或动作参数无效');
      }
      const files = (route === '/api/export-model-blend' ? animationFiles : []).map((url: unknown) => {
        if (typeof url !== 'string') throw new Error('动画路径无效');
        const assetPrefix = '/model-assets/cha/';
        const customPrefix = `/custom-animations/${model}/`;
        let filename: string;
        let base: string;
        if (url.startsWith(assetPrefix)) {
          base = path.join(assetsRoot, 'cha');
          filename = path.resolve(base, decodeURIComponent(url.slice(assetPrefix.length)));
          if (!filename.toLowerCase().endsWith('.paf')) throw new Error('原资源动画必须是 PAF');
        } else if (url.startsWith(customPrefix)) {
          base = path.join(projectRoot, 'public', 'custom-animations', model);
          filename = path.resolve(base, decodeURIComponent(url.slice(customPrefix.length)));
          if (!/\.(paf|glb)$/i.test(filename)) throw new Error('自定义动画必须是 PAF 或 GLB');
        } else throw new Error('动画路径不在可导出目录内');
        if (!filename.startsWith(`${base}${path.sep}`)) throw new Error('动画路径越界');
        return filename;
      });
      temporaryDirectory = await mkdtemp(path.join(tmpdir(), 'xunxian-blender-export-'));
      const glbFile = await exportModel({ model, cct, parts, animation: route === '/api/export-model-blend' ? animation : undefined, animationFiles: files, output: temporaryDirectory });
      if (route === '/api/export-model-glb') {
        const bytes = await readFile(glbFile);
        response.statusCode = 200;
        response.setHeader('Content-Type', 'model/gltf-binary');
        response.setHeader('Content-Length', String(bytes.length));
        response.setHeader('Cache-Control', 'no-store');
        response.setHeader('Content-Disposition', `attachment; filename="${model}.glb"`);
        response.end(bytes);
        return;
      }
      const sourceFps = files.find((filename) => filename.toLowerCase().endsWith('.paf'));
      const fps = sourceFps ? (await readFile(sourceFps)).readUInt32LE(8) : 30;
      if (!Number.isInteger(fps) || fps < 1 || fps > 240) throw new Error(`动画帧率无效：${fps}`);
      const blender = process.env.BLENDER_BIN ?? (process.platform === 'darwin'
        ? '/Applications/Blender.app/Contents/MacOS/Blender' : 'blender');
      const blendFile = path.join(temporaryDirectory, `${model}__${animation}.blend`);
      const metadataFile = path.join(temporaryDirectory, 'animation-range.json');
      try {
        await execFileAsync(blender, [
          '-b', '--factory-startup', '-noaudio', '--python', path.join(projectRoot, 'scripts', 'prepare-blender-animation.py'),
          '--', glbFile, blendFile, String(fps), metadataFile,
        ], { timeout: 120_000, maxBuffer: 10 * 1024 * 1024 });
      } catch (error) {
        throw new Error(`Blender 工程生成失败：${error instanceof Error ? error.message : String(error)}`);
      }
      const metadata = JSON.parse(await readFile(metadataFile, 'utf8')) as { fps: number; start: number; end: number; frames: number };
      const bytes = await readFile(blendFile);
      response.statusCode = 200;
      response.setHeader('Content-Type', 'application/x-blender');
      response.setHeader('Content-Length', String(bytes.length));
      response.setHeader('Cache-Control', 'no-store');
      response.setHeader('X-Animation-Fps', String(metadata.fps));
      response.setHeader('X-Animation-Frame-Start', String(metadata.start));
      response.setHeader('X-Animation-Frame-End', String(metadata.end));
      response.setHeader('X-Animation-Frames', String(metadata.frames));
      response.setHeader('Content-Disposition', `attachment; filename="${model}__${animation}.blend"`);
      response.end(bytes);
    } catch (error) {
      response.statusCode = 400;
      response.setHeader('Content-Type', 'application/json; charset=utf-8');
      response.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
    } finally {
      if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true });
    }
  };
  return {
    name: 'blender-model-export',
    configureServer(server: { middlewares: { use(fn: typeof middleware): void } }) { server.middlewares.use(middleware); },
    configurePreviewServer(server: { middlewares: { use(fn: typeof middleware): void } }) { server.middlewares.use(middleware); },
  };
}

type SavedCustomModel = { id: string; name: string; url: string };

function customModelsPlugin() {
  const middleware = async (request: IncomingMessage, response: ServerResponse, next: () => void) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const fileMatch = url.pathname.match(/^\/api\/custom-model-file\/([\w-]+)\/([0-9a-f-]{36})\.glb$/);
    if (fileMatch) {
      if (request.method !== 'GET') { response.statusCode = 405; response.end(); return; }
      try {
        const filename = path.join(customModelsRoot, fileMatch[1], `${fileMatch[2]}.glb`);
        const stats = statSync(filename);
        response.setHeader('Content-Type', 'model/gltf-binary');
        response.setHeader('Content-Length', String(stats.size));
        response.setHeader('Cache-Control', 'no-store');
        createReadStream(filename).pipe(response);
      } catch {
        response.statusCode = 404;
        response.end('自定义模型不存在');
      }
      return;
    }
    if (url.pathname !== '/api/custom-models') return next();
    try {
      const model = url.searchParams.get('model') ?? '';
      if (!/^[\w-]+$/.test(model)) throw new Error('模型目录名无效');
      const directory = path.join(customModelsRoot, model);
      const manifestFile = path.join(directory, 'manifest.json');
      const saved = await readFile(manifestFile, 'utf8').then((text) => JSON.parse(text) as SavedCustomModel[]).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      const current = saved.map((item) => ({ ...item, url: `/api/custom-model-file/${model}/${item.id}.glb` }));
      if (request.method === 'GET') {
        response.setHeader('Content-Type', 'application/json; charset=utf-8');
        response.setHeader('Cache-Control', 'no-store');
        response.end(JSON.stringify(current));
        return;
      }
      if (request.method === 'PATCH' || request.method === 'DELETE') {
        const id = url.searchParams.get('id') ?? '';
        if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('自定义模型 ID 无效');
        const index = saved.findIndex((item) => item.id === id);
        if (index < 0) throw new Error('找不到自定义模型');
        if (request.method === 'PATCH') {
          const chunks: Buffer[] = [];
          let length = 0;
          for await (const chunk of request) {
            length += chunk.length;
            if (length > 4096) throw new Error('名称数据过长');
            chunks.push(chunk);
          }
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { name?: unknown };
          const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
          if (!name) throw new Error('模型名称不能为空');
          saved[index].name = name;
          await writeFile(manifestFile, JSON.stringify(saved, null, 2));
          response.setHeader('Content-Type', 'application/json; charset=utf-8');
          response.end(JSON.stringify({ ...saved[index], url: current[index].url }));
        } else {
          saved.splice(index, 1);
          await writeFile(manifestFile, JSON.stringify(saved, null, 2));
          await rm(path.join(directory, `${id}.glb`), { force: true });
          response.statusCode = 204;
          response.end();
        }
        return;
      }
      if (request.method !== 'POST') {
        response.statusCode = 405;
        response.setHeader('Allow', 'GET, POST, PATCH, DELETE');
        response.end();
        return;
      }
      const displayName = (url.searchParams.get('name') ?? '').replace(/\.glb$/i, '').trim().slice(0, 80);
      if (!displayName) throw new Error('自定义模型名称为空');
      const chunks: Buffer[] = [];
      let length = 0;
      for await (const chunk of request) {
        length += chunk.length;
        if (length > 100 * 1024 * 1024) throw new Error('GLB 不能超过 100 MB');
        chunks.push(chunk);
      }
      const bytes = Buffer.concat(chunks);
      if (bytes.length < 28 || bytes.toString('ascii', 0, 4) !== 'glTF'
        || bytes.readUInt32LE(4) !== 2 || bytes.readUInt32LE(8) !== bytes.length
        || bytes.readUInt32LE(16) !== 0x4e4f534a) throw new Error('文件不是有效的 GLB 2.0');
      const jsonLength = bytes.readUInt32LE(12);
      if (jsonLength > bytes.length - 20) throw new Error('GLB 内容不完整');
      const gltf = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8')) as {
        nodes?: { mesh?: number; skin?: number }[];
        skins?: unknown[];
        images?: { uri?: string }[];
      };
      if (!gltf.skins?.length || !gltf.nodes?.some((node) => node.mesh !== undefined && node.skin !== undefined)) {
        throw new Error('GLB 中没有带骨骼权重的模型');
      }
      if (gltf.images?.some((image) => image.uri && !image.uri.startsWith('data:'))) {
        throw new Error('贴图未嵌入 GLB，请在 Blender 导出时选择 glTF Binary');
      }
      const id = randomUUID();
      const item = { id, name: displayName, url: `/api/custom-model-file/${model}/${id}.glb` };
      await mkdir(directory, { recursive: true });
      await writeFile(path.join(directory, `${id}.glb`), bytes);
      await writeFile(manifestFile, JSON.stringify([...saved, item], null, 2));
      response.statusCode = 201;
      response.setHeader('Content-Type', 'application/json; charset=utf-8');
      response.end(JSON.stringify(item));
    } catch (error) {
      response.statusCode = 400;
      response.setHeader('Content-Type', 'application/json; charset=utf-8');
      response.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
    }
  };
  return {
    name: 'custom-models',
    configureServer(server: { middlewares: { use(fn: typeof middleware): void } }) { server.middlewares.use(middleware); },
    configurePreviewServer(server: { middlewares: { use(fn: typeof middleware): void } }) { server.middlewares.use(middleware); },
  };
}

function resourceLabelsPlugin() {
  let writeQueue = Promise.resolve();
  type ResourceCategory = 'ground' | 'tree' | 'building' | 'object' | 'other';
  type ResourceMeta = { label: string; category: ResourceCategory };
  const categories = new Set<ResourceCategory>(['ground', 'tree', 'building', 'object', 'other']);
  const readLabels = async (): Promise<Record<string, ResourceMeta>> => {
    const source = await readFile(resourceLabelsPath, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return '{}';
      throw error;
    });
    const parsed: unknown = JSON.parse(source);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('资源备注文件格式无效');
    const labels: Record<string, ResourceMeta> = {};
    for (const [rawId, value] of Object.entries(parsed)) {
      const id = rawId.replace(/:(?:building|object)$/, '');
      if (!/^[\w.-]+$/.test(id)) continue;
      const legacy = typeof value === 'string';
      const label = legacy ? value : value && typeof value === 'object' && 'label' in value && typeof value.label === 'string' ? value.label : '';
      const category = !legacy && value && typeof value === 'object' && 'category' in value
        && categories.has(value.category as ResourceCategory) ? value.category as ResourceCategory : 'other';
      if (!labels[id] || !rawId.includes(':')) labels[id] = { label, category };
    }
    return labels;
  };
  const middleware = async (request: IncomingMessage, response: ServerResponse, next: () => void) => {
    if (request.url?.split('?', 1)[0] !== '/api/resource-labels') return next();
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    try {
      if (request.method === 'GET') {
        response.end(JSON.stringify(await readLabels()));
        return;
      }
      if (request.method !== 'PATCH') {
        response.statusCode = 405;
        response.setHeader('Allow', 'GET, PATCH');
        response.end(JSON.stringify({ error: '请求方式无效' }));
        return;
      }
      const chunks: Buffer[] = [];
      let length = 0;
      for await (const chunk of request) {
        length += chunk.length;
        if (length > 4096) throw new Error('资源备注过长');
        chunks.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id?: unknown; label?: unknown; category?: unknown };
      if (typeof body.id !== 'string' || !/^[\w.-]+$/.test(body.id)
        || typeof body.label !== 'string' || body.label.trim().length > 80
        || !categories.has(body.category as ResourceCategory)) throw new Error('资源名称、备注或分类无效');
      const id = body.id;
      const label = body.label.trim().replace(/\s+/g, ' ');
      const category = body.category as ResourceCategory;
      const task = writeQueue.then(async () => {
        const labels = await readLabels();
        if (label || category !== 'other') labels[id] = { label, category };
        else delete labels[id];
        await mkdir(path.dirname(resourceLabelsPath), { recursive: true });
        const temporaryPath = `${resourceLabelsPath}.${process.pid}.tmp`;
        try {
          await writeFile(temporaryPath, `${JSON.stringify(labels, null, 2)}\n`);
          await rename(temporaryPath, resourceLabelsPath);
        } finally {
          await rm(temporaryPath, { force: true });
        }
      });
      writeQueue = task.catch(() => {});
      await task;
      response.end(JSON.stringify({ id, label, category }));
    } catch (error) {
      response.statusCode = 400;
      response.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
    }
  };
  return {
    name: 'resource-labels',
    configureServer(server: { middlewares: { use(fn: typeof middleware): void } }) { server.middlewares.use(middleware); },
    configurePreviewServer(server: { middlewares: { use(fn: typeof middleware): void } }) { server.middlewares.use(middleware); },
  };
}

type SavedScene = {
  version: 1;
  id: string;
  name: string;
  plotSize: number;
  baseScene?: string;
  nativeObjectEdits?: {
    id: string;
    position: [number, number, number];
    rotationY: number;
    scale: number;
    hidden: boolean;
  }[];
  groundTextureTileSize?: number;
  groundLayers?: {
    texture: string;
    tileSize: number;
    strokes: { radius: number; points: [number, number][] }[];
  }[];
  updatedAt: string;
  placements: {
    id: string;
    asset: string;
    parentId: string | null;
    position: [number, number, number];
    rotationY: number;
    scale: number;
  }[];
};

function isGroundPaintLayer(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const layer = value as Partial<NonNullable<SavedScene['groundLayers']>[number]>;
  return typeof layer.texture === 'string' && /^terr\/[\w.-]+\.dds$/i.test(layer.texture)
    && typeof layer.tileSize === 'number' && [4, 8, 16, 32, 64].includes(layer.tileSize)
    && Array.isArray(layer.strokes) && layer.strokes.length <= 10000
    && layer.strokes.every((stroke) => stroke && typeof stroke.radius === 'number' && Number.isFinite(stroke.radius)
      && stroke.radius >= 1 && stroke.radius <= 64 && Array.isArray(stroke.points) && stroke.points.length <= 10000
      && stroke.points.every((point) => Array.isArray(point) && point.length === 2
        && point.every((coordinate: unknown) => typeof coordinate === 'number' && Number.isFinite(coordinate))));
}

function isSavedScene(value: unknown): value is SavedScene {
  if (!value || typeof value !== 'object') return false;
  const scene = value as Partial<SavedScene>;
  return scene.version === 1 && typeof scene.id === 'string' && /^[\w-]{1,80}$/.test(scene.id)
    && typeof scene.name === 'string' && scene.name.length > 0 && scene.name.length <= 40
    && typeof scene.plotSize === 'number' && [128, 256, 512, 1024].includes(scene.plotSize)
    && (scene.baseScene === undefined || (typeof scene.baseScene === 'string' && /^[\w-]{1,80}$/.test(scene.baseScene)))
    && (scene.nativeObjectEdits === undefined || (Boolean(scene.baseScene) && Array.isArray(scene.nativeObjectEdits)
      && scene.nativeObjectEdits.length <= 10000 && scene.nativeObjectEdits.every((edit) => edit
        && typeof edit.id === 'string' && /^(?:sites2|ornaments2|citys2):-?\d+,-?\d+:\d+$/.test(edit.id)
        && Array.isArray(edit.position) && edit.position.length === 3
        && edit.position.every((coordinate: unknown) => typeof coordinate === 'number' && Number.isFinite(coordinate))
        && typeof edit.rotationY === 'number' && Number.isFinite(edit.rotationY)
        && typeof edit.scale === 'number' && Number.isFinite(edit.scale) && edit.scale > 0 && edit.scale <= 20
        && typeof edit.hidden === 'boolean')))
    && (scene.groundTextureTileSize === undefined || [4, 8, 16, 32, 64].includes(scene.groundTextureTileSize))
    && (scene.groundLayers === undefined || (Array.isArray(scene.groundLayers) && scene.groundLayers.length <= 64 && scene.groundLayers.every(isGroundPaintLayer)))
    && typeof scene.updatedAt === 'string' && !Number.isNaN(Date.parse(scene.updatedAt))
    && Array.isArray(scene.placements) && scene.placements.length <= 10000
    && scene.placements.every((item) => item && typeof item.id === 'string' && typeof item.asset === 'string'
      && (item.parentId === null || typeof item.parentId === 'string')
      && Array.isArray(item.position) && item.position.length === 3
      && item.position.every((coordinate: unknown) => typeof coordinate === 'number' && Number.isFinite(coordinate))
      && typeof item.rotationY === 'number' && Number.isFinite(item.rotationY)
      && typeof item.scale === 'number' && Number.isFinite(item.scale) && item.scale > 0);
}

function customScenesPlugin() {
  let writeQueue = Promise.resolve();
  const readScenes = async (): Promise<SavedScene[]> => {
    const source = await readFile(customScenesPath, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return '[]';
      throw error;
    });
    const parsed: unknown = JSON.parse(source);
    if (!Array.isArray(parsed) || !parsed.every(isSavedScene)) throw new Error('项目中的自定义场景文件格式无效');
    return parsed;
  };
  const writeScenes = async (scenes: SavedScene[]): Promise<void> => {
    await mkdir(path.dirname(customScenesPath), { recursive: true });
    const temporaryPath = `${customScenesPath}.${process.pid}.tmp`;
    try {
      await writeFile(temporaryPath, `${JSON.stringify(scenes, null, 2)}\n`);
      await rename(temporaryPath, customScenesPath);
    } finally {
      await rm(temporaryPath, { force: true });
    }
  };
  const middleware = async (request: IncomingMessage, response: ServerResponse, next: () => void) => {
    if (request.url?.split('?', 1)[0] !== '/api/custom-scenes') return next();
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    try {
      if (request.method === 'GET') {
        response.end(JSON.stringify(await readScenes()));
        return;
      }
      if (request.method === 'DELETE') {
        const id = new URL(request.url ?? '', 'http://localhost').searchParams.get('id');
        if (!id || !/^[\w-]{1,80}$/.test(id)) throw new Error('场景 ID 无效');
        const task = writeQueue.then(async () => {
          const scenes = await readScenes();
          const remaining = scenes.filter((scene) => scene.id !== id);
          if (remaining.length === scenes.length) return false;
          await writeScenes(remaining);
          return true;
        });
        writeQueue = task.then(() => undefined, () => undefined);
        if (!await task) {
          response.statusCode = 404;
          response.end(JSON.stringify({ error: '自定义场景不存在' }));
          return;
        }
        response.end(JSON.stringify({ id }));
        return;
      }
      if (request.method !== 'PUT') {
        response.statusCode = 405;
        response.setHeader('Allow', 'GET, PUT, DELETE');
        response.end(JSON.stringify({ error: '请求方式无效' }));
        return;
      }
      const chunks: Buffer[] = [];
      let length = 0;
      for await (const chunk of request) {
        length += chunk.length;
        if (length > 10 * 1024 * 1024) throw new Error('场景数据超过 10 MB');
        chunks.push(chunk);
      }
      const scene: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!isSavedScene(scene)) throw new Error('场景数据格式无效');
      const task = writeQueue.then(async () => {
        const scenes = await readScenes();
        const existing = scenes.findIndex((item) => item.id === scene.id);
        if (existing >= 0) scenes[existing] = scene;
        else scenes.push(scene);
        await writeScenes(scenes);
      });
      writeQueue = task.catch(() => {});
      await task;
      response.end(JSON.stringify(scene));
    } catch (error) {
      response.statusCode = 400;
      response.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
    }
  };
  return {
    name: 'custom-scenes',
    configureServer(server: { middlewares: { use(fn: typeof middleware): void } }) { server.middlewares.use(middleware); },
    configurePreviewServer(server: { middlewares: { use(fn: typeof middleware): void } }) { server.middlewares.use(middleware); },
  };
}

export default defineConfig({
  publicDir: 'public',
  build: {
    rollupOptions: {
      input: { main: path.join(projectRoot, 'index.html'), mapEditor: path.join(projectRoot, 'map-editor.html') },
    },
  },
  server: {
    port: 5173,
    watch: { ignored: ['**/assets/**'] },
  },
  plugins: [modelAssetsPlugin(), liveAnimationNotesPlugin(), mapEditorNoHmrPlugin(), blenderExportPlugin(), customModelsPlugin(), resourceLabelsPlugin(), customScenesPlugin()],
});
