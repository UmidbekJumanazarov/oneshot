import { PLAYER_RADIUS, PLAYER_HEIGHT } from './constants.js';
import { Vec3 } from './packets.js';

export interface AABB {
  minX: number; maxX: number;
  minY: number; maxY: number;
  minZ: number; maxZ: number;
}

export function loadBoxes(mapData: { objects: { type: string; position?: number[]; size?: number[] }[] }): AABB[] {
  const boxes: AABB[] = [];
  for (const obj of mapData.objects) {
    if (obj.type === 'box' && obj.position && obj.size) {
      const [px, py, pz] = obj.position;
      const [sx, sy, sz] = obj.size;
      boxes.push({
        minX: px - sx / 2, maxX: px + sx / 2,
        minY: py - sy / 2, maxY: py + sy / 2,
        minZ: pz - sz / 2, maxZ: pz + sz / 2,
      });
    }
  }
  return boxes;
}

export function resolveCollisions(pos: Vec3, boxes: AABB[]): void {
  const r = PLAYER_RADIUS;
  // Player vertical range: feet = pos.y - PLAYER_HEIGHT, head = pos.y
  const feetY = pos.y - PLAYER_HEIGHT;
  const headY = pos.y;

  for (const box of boxes) {
    // Check Y overlap: player [feetY, headY] vs box [minY, maxY]
    if (feetY >= box.maxY || headY <= box.minY) continue;

    // Closest point on box XZ to player
    const cx = Math.max(box.minX, Math.min(pos.x, box.maxX));
    const cz = Math.max(box.minZ, Math.min(pos.z, box.maxZ));

    const dx = pos.x - cx;
    const dz = pos.z - cz;
    const distSq = dx * dx + dz * dz;

    if (distSq < r * r && distSq > 0) {
      const dist = Math.sqrt(distSq);
      const overlap = r - dist;
      pos.x += (dx / dist) * overlap;
      pos.z += (dz / dist) * overlap;
    } else if (distSq === 0) {
      // Player center inside box — push out shortest axis
      const pushX1 = box.maxX - pos.x + r;
      const pushX2 = pos.x - box.minX + r;
      const pushZ1 = box.maxZ - pos.z + r;
      const pushZ2 = pos.z - box.minZ + r;
      const minPush = Math.min(pushX1, pushX2, pushZ1, pushZ2);
      if (minPush === pushX1) pos.x = box.maxX + r;
      else if (minPush === pushX2) pos.x = box.minX - r;
      else if (minPush === pushZ1) pos.z = box.maxZ + r;
      else pos.z = box.minZ - r;
    }
  }

  // Map bounds
  const bound = 20 - r;
  pos.x = Math.max(-bound, Math.min(bound, pos.x));
  pos.z = Math.max(-bound, Math.min(bound, pos.z));
}
