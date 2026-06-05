import { defineConfig, type Plugin } from 'vite';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import obfuscator from 'rollup-plugin-obfuscator';

const shouldObfuscate = process.env.VITE_OBFUSCATE === '1' || process.env.OBFUSCATE === '1';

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

/**
 * Production-only plugin: obfuscate the most reverse-engineering-sensitive
 * modules (network protocol, anti-cheat-relevant shooting/movement logic).
 * Not applied to the whole bundle — would tank fps. Selective scope keeps
 * Babylon.js + game rendering untouched, only protects the modules that
 * communicate with the server or implement critical client-side gates.
 *
 * Targets reverse-engineering time budget from ~15 min (just minified) to
 * ~4–8 hours (string array, control flow flattening, dead code).
 */
function obfuscatePlugin(): Plugin {
  return obfuscator({
    include: [
      // Critical: anything that talks to server / does client-side checks
      '**/network.ts',
      '**/shooting.ts',
      '**/players.ts',
      '**/input.ts',
      '**/spectator.ts',
      // Plus shared physics constants — same logic on client (mirrored from server)
      '**/shared/src/physics.ts',
      '**/shared/src/collision.ts',
      '**/shared/src/weapons.ts',
    ],
    apply: 'build',  // production only
    options: {
      // Middle preset — usable runtime cost, decent obfuscation
      compact: true,
      controlFlowFlattening: true,
      controlFlowFlatteningThreshold: 0.5,   // 50% of flows flattened
      deadCodeInjection: true,
      deadCodeInjectionThreshold: 0.3,        // 30% dead code
      stringArray: true,
      stringArrayEncoding: ['rc4'],
      stringArrayThreshold: 0.7,
      // Don't enable: debugProtection (anti-debug breaks legit users + bypassed easily)
      // Don't enable: selfDefending (causes random crashes on some engines)
      identifierNamesGenerator: 'hexadecimal',
      renameGlobals: false,                    // breaks Babylon material refs
      transformObjectKeys: false,              // breaks JSON message handling
      unicodeEscapeSequence: false,            // bigger bundle, no real benefit
    },
  });
}

export default defineConfig({
  server: { port: 3000, host: '0.0.0.0' },
  optimizeDeps: {
    include: ['@babylonjs/loaders/glTF'],
  },
  plugins: [
    devToolsPlugin(),
    ...(shouldObfuscate ? [obfuscatePlugin()] : []),
  ],
  build: {
    // Aggressive minification: drop console + debugger statements, mangle props
    minify: 'esbuild',
    sourcemap: false,  // explicit — never ship source maps in prod
    target: 'es2020',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/@babylonjs/gui')) return 'babylon-gui';
          if (id.includes('node_modules/@babylonjs/loaders')) return 'babylon-loaders';
          if (id.includes('node_modules/@babylonjs/core')) return 'babylon-core';
          if (id.includes('node_modules/@msgpack')) return 'msgpack';
        },
      },
    },
  },
  esbuild: {
    drop: ['console', 'debugger'],
    legalComments: 'none',
  },
});
