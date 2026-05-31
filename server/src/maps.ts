import { readdirSync, readFileSync } from 'fs';
import { MapData } from 'shared';

const MAPS_DIR = new URL('../maps/', import.meta.url);

export const MAPS: string[] = readdirSync(MAPS_DIR)
  .filter(f => f.endsWith('.json'))
  .map(f => f.replace(/\.json$/, ''))
  .sort();

console.log(`[server] discovered maps: ${MAPS.join(', ')}`);

const MAP_DATA_CACHE = new Map<string, MapData>();
for (const m of MAPS) {
  MAP_DATA_CACHE.set(m, JSON.parse(
    readFileSync(new URL(`../maps/${m}.json`, import.meta.url), 'utf-8')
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
