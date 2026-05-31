import { readdirSync, readFileSync } from 'fs';
import { MapData } from 'shared';

const MAPS_DIR = new URL('../../maps/', import.meta.url);

export const MAPS: string[] = readdirSync(MAPS_DIR)
  .filter(f => f.endsWith('.json'))
  .map(f => f.replace(/\.json$/, ''))
  .sort();

console.log(`[server] discovered maps: ${MAPS.join(', ')}`);

const MAP_DATA_CACHE = new Map<string, MapData>();
for (const m of MAPS) {
  MAP_DATA_CACHE.set(m, JSON.parse(
    readFileSync(new URL(`../../maps/${m}.json`, import.meta.url), 'utf-8')
  ) as MapData);
}

export function getMapData(mapName: string): MapData | undefined {
  return MAP_DATA_CACHE.get(mapName);
}
