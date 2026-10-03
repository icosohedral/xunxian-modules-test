import { defineConfig } from 'vite';
import type { ViteDevServer } from 'vite';
import { createReadStream, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { readAnimationNotes } from './scripts/read-animation-notes.mjs';

const projectRoot = process.cwd();
const assetsRoot = path.resolve('assets');
const catalogPath = path.join(projectRoot, 'public', 'model-catalog.json');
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

export default defineConfig({
  publicDir: 'public',
  server: {
    port: 5173,
    watch: { ignored: ['**/assets/**'] },
  },
  plugins: [modelAssetsPlugin(), liveAnimationNotesPlugin()],
});
