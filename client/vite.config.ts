import { defineConfig, type Plugin } from 'vite';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';

/**
 * Dev-only plugin: serves /editor.html, /weapon-editor.html, /weapon-editor-3p.html
 * from /dev-tools/ directory. These tools are NOT shipped to production.
 */
function devToolsPlugin(): Plugin {
  const devTools = ['editor.html', 'weapon-editor.html', 'weapon-editor-3p.html'];
  return {
    name: 'dev-tools',
    apply: 'serve',  // only in dev mode (vite dev server), not in build
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split('?')[0]?.replace(/^\//, '') || '';
        if (devTools.includes(url)) {
          const path = join(server.config.root, 'dev-tools', url);
          if (existsSync(path)) {
            res.setHeader('Content-Type', 'text/html');
            res.end(readFileSync(path, 'utf-8'));
            return;
          }
        }
        next();
      });
    },
  };
}

export default defineConfig({
  server: { port: 3000, host: '0.0.0.0' },
  optimizeDeps: {
    include: ['@babylonjs/loaders/glTF'],
  },
  plugins: [devToolsPlugin()],
});
