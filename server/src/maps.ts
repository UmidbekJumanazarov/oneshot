import { readdirSync, readFileSync, existsSync } from 'fs';
import { resolve, join } from 'path';
import { fileURLToPath } from 'url';
import { MapData } from 'shared';

// Resolve maps directory — works in all deployment modes:
//   dev  (tsx):         src/maps.ts  → process.cwd() = server/  → server/maps/
//   dev  (tsc dist/):   dist/maps.js → ../maps/ relative to this file
//   prod (esbuild):     server.js    → process.cwd() = /home/oneshot/ → /home/oneshot/maps/
//
// Priority:
//   1. MAPS_DIR env var (explicit override)
//   2. ./maps/ relative to process.cwd() (prod: node runs from deploy dir)
//   3. ../maps/ relative to this file    (dev tsc: dist/maps.js → server/maps/)
function resolveMapsDir(): string {
  if (process.env.MAPS_DIR) return process.env.MAPS_DIR;

  const cwdMaps = resolve(process.cwd(), 'maps');
  if (existsSync(cwdMaps)) return cwdMaps;

  // Fallback: relative to the compiled file location (dev / tsc build)
  try {
    const __filename = fileURLToPath(import.meta.url);
    const fileMaps = resolve(__filename, '../../maps');
    if (existsSync(fileMaps)) return fileMaps;
  } catch {}

  // Last resort: assume same directory as process.cwd()
  return cwdMaps;
}

const MAPS_DIR = resolveMapsDir();
console.log(`[server] maps directory: ${MAPS_DIR}`);

export const MAPS: string[] = readdirSync(MAPS_DIR)
  .filter(f => f.endsWith('.json') && !f.startsWith('.'))  // skip hidden/metadata files (e.g. ._ files, .DS_Store)
  .map(f => f.replace(/\.json$/, ''))
  .sort();

console.log(`[server] discovered maps: ${MAPS.join(', ')}`);

const MAP_DATA_CACHE = new Map<string, MapData>();
for (const m of MAPS) {
  MAP_DATA_CACHE.set(m, JSON.parse(
    readFileSync(join(MAPS_DIR, `${m}.json`), 'utf-8')
  ) as MapData);
}

export function getMapData(mapName: string): MapData | undefined {
  return MAP_DATA_CACHE.get(mapName);
}

/** Returns the full catalog of all known maps, keyed by map name.
 *  Used to send the maps_catalog packet to clients on connect so they
 *  can render top-down previews in the map picker. */
export function getMapsCatalog(): { [name: string]: MapData } {
  const out: { [name: string]: MapData } = {};
  for (const [name, data] of MAP_DATA_CACHE) out[name] = data;
  return out;
}
