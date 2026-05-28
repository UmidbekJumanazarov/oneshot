import { PLAYER_RADIUS, PLAYER_HEIGHT } from './constants.js';
import { Vec3 } from './packets.js';
import {
  HITBOX_HEAD_RADIUS, HITBOX_HEAD_TOP_Y, HITBOX_HEAD_BOT_Y,
  HITBOX_TORSO_RADIUS, HITBOX_TORSO_TOP_Y, HITBOX_TORSO_BOT_Y,
  HITBOX_LEGS_RADIUS, HITBOX_LEGS_TOP_Y, HITBOX_LEGS_BOT_Y,
  HITBOX_OFFSET_X_LOCAL, HITBOX_OFFSET_Z_LOCAL,
} from './constants.js';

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

  // Multiple passes - in tight corners pushing out of one box can poke into
  // another. 3 passes is enough for typical map geometry.
  for (let pass = 0; pass < 3; pass++) {
    let anyResolved = false;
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
        anyResolved = true;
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
        anyResolved = true;
      }
    }
    if (!anyResolved) break;
  }
}

// Returns distance to nearest wall hit, or Infinity if no hit
export function raycastWalls(origin: Vec3, direction: Vec3, maxDist: number, boxes: AABB[]): number {
  let nearest = maxDist;

  for (const box of boxes) {
    let tmin = -Infinity;
    let tmax = Infinity;

    // X slab
    if (direction.x !== 0) {
      const t1 = (box.minX - origin.x) / direction.x;
      const t2 = (box.maxX - origin.x) / direction.x;
      tmin = Math.max(tmin, Math.min(t1, t2));
      tmax = Math.min(tmax, Math.max(t1, t2));
    } else if (origin.x < box.minX || origin.x > box.maxX) {
      continue;
    }

    // Y slab
    if (direction.y !== 0) {
      const t1 = (box.minY - origin.y) / direction.y;
      const t2 = (box.maxY - origin.y) / direction.y;
      tmin = Math.max(tmin, Math.min(t1, t2));
      tmax = Math.min(tmax, Math.max(t1, t2));
    } else if (origin.y < box.minY || origin.y > box.maxY) {
      continue;
    }

    // Z slab
    if (direction.z !== 0) {
      const t1 = (box.minZ - origin.z) / direction.z;
      const t2 = (box.maxZ - origin.z) / direction.z;
      tmin = Math.max(tmin, Math.min(t1, t2));
      tmax = Math.min(tmax, Math.max(t1, t2));
    } else if (origin.z < box.minZ || origin.z > box.maxZ) {
      continue;
    }

    if (tmin <= tmax && tmax > 0 && tmin < nearest) {
      const hitDist = tmin > 0 ? tmin : 0;
      if (hitDist < nearest) nearest = hitDist;
    }
  }

  return nearest;
}


/**
 * Ray vs vertical (Y-axis) capsule.
 * Returns { dist } if ray hits within maxDist, else null.
 * Capsule = cylinder from y=feetY to y=headTopY with radius r at (cx, cz).
 */
export function rayVsVerticalCapsule(
  origin: Vec3,
  direction: Vec3,
  cx: number,
  cz: number,
  feetY: number,
  headTopY: number,
  r: number,
  maxDist: number
): { dist: number } | null {
  // 2D ray-circle intersection in XZ plane
  const ox = origin.x - cx;
  const oz = origin.z - cz;
  const dx = direction.x;
  const dz = direction.z;
  const a = dx * dx + dz * dz;
  if (a < 1e-9) {
    // Ray is purely vertical: hit only if XZ position inside circle
    if (ox * ox + oz * oz > r * r) return null;
    // Check Y range
    const yDir = direction.y;
    if (Math.abs(yDir) < 1e-9) return null;
    const tFeet = (feetY - origin.y) / yDir;
    const tHead = (headTopY - origin.y) / yDir;
    const tEnter = Math.min(tFeet, tHead);
    if (tEnter < 0 || tEnter > maxDist) return null;
    return { dist: tEnter };
  }
  const b = 2 * (ox * dx + oz * dz);
  const c = ox * ox + oz * oz - r * r;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  const t1 = (-b - sq) / (2 * a);
  const t2 = (-b + sq) / (2 * a);
  // Use nearest positive t
  let t = t1 > 0 ? t1 : t2;
  if (t < 0 || t > maxDist) return null;
  // Check Y at hit point is within capsule
  const hitY = origin.y + direction.y * t;
  if (hitY < feetY || hitY > headTopY) return null;
  return { dist: t };
}


/**
 * Ray vs sphere intersection. Returns nearest positive t (distance) or null.
 */
export function rayVsSphere(
  origin: Vec3, direction: Vec3,
  cx: number, cy: number, cz: number,
  r: number,
  maxDist: number,
): { dist: number } | null {
  const ox = origin.x - cx;
  const oy = origin.y - cy;
  const oz = origin.z - cz;
  const a = direction.x * direction.x + direction.y * direction.y + direction.z * direction.z;
  const b = 2 * (ox * direction.x + oy * direction.y + oz * direction.z);
  const c = ox * ox + oy * oy + oz * oz - r * r;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  const t1 = (-b - sq) / (2 * a);
  const t2 = (-b + sq) / (2 * a);
  const t = t1 > 0 ? t1 : t2;
  if (t < 0 || t > maxDist) return null;
  return { dist: t };
}

export type BodyPart = 'head' | 'torso' | 'legs';

/**
 * Multi-segment player hit detection: head sphere + torso capsule + legs capsule.
 * Returns the nearest hit and which body part was struck, or null on a miss.
 *
 * `posY` is the TOP of the player (matches server's player.position.y convention).
 */
export function rayVsPlayerHitbox(
  origin: Vec3, direction: Vec3,
  posX: number, posY: number, posZ: number,
  maxDist: number,
  yaw: number = 0,
): { dist: number; bodyPart: BodyPart } | null {
  // Apply player-local offset (rotated by yaw) so hitboxes line up with the
  // visual model regardless of which way the player is facing.
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const cx = posX + HITBOX_OFFSET_X_LOCAL * cosY + HITBOX_OFFSET_Z_LOCAL * sinY;
  const cz = posZ - HITBOX_OFFSET_X_LOCAL * sinY + HITBOX_OFFSET_Z_LOCAL * cosY;

  let bestDist = Infinity;
  let bestPart: BodyPart | null = null;

  // Head: vertical capsule
  const headHit = rayVsVerticalCapsule(
    origin, direction,
    cx, cz,
    posY + HITBOX_HEAD_BOT_Y,
    posY + HITBOX_HEAD_TOP_Y,
    HITBOX_HEAD_RADIUS, maxDist,
  );
  if (headHit !== null && headHit.dist < bestDist) {
    bestDist = headHit.dist;
    bestPart = 'head';
  }

  // Torso: vertical capsule
  const torsoHit = rayVsVerticalCapsule(
    origin, direction,
    cx, cz,
    posY + HITBOX_TORSO_BOT_Y,
    posY + HITBOX_TORSO_TOP_Y,
    HITBOX_TORSO_RADIUS, maxDist,
  );
  if (torsoHit !== null && torsoHit.dist < bestDist) {
    bestDist = torsoHit.dist;
    bestPart = 'torso';
  }

  // Legs: vertical capsule
  const legsHit = rayVsVerticalCapsule(
    origin, direction,
    cx, cz,
    posY + HITBOX_LEGS_BOT_Y,
    posY + HITBOX_LEGS_TOP_Y,
    HITBOX_LEGS_RADIUS, maxDist,
  );
  if (legsHit !== null && legsHit.dist < bestDist) {
    bestDist = legsHit.dist;
    bestPart = 'legs';
  }

  if (bestPart === null) return null;
  return { dist: bestDist, bodyPart: bestPart };
}
