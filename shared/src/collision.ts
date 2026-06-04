import { PLAYER_RADIUS, PLAYER_HEIGHT } from './constants.js';
import { Vec3, MapData } from './packets.js';
import {
  HITBOX_RADIUS, HITBOX_TOP_Y, HITBOX_BOT_Y,
  HITBOX_HEAD_ZONE_BOT, HITBOX_LEGS_ZONE_TOP,
} from './constants.js';

export interface AABB {
  minX: number; maxX: number;
  minY: number; maxY: number;
  minZ: number; maxZ: number;
}

export function loadBoxes(mapData: MapData): AABB[] {
  const boxes: AABB[] = [];
  for (const obj of mapData.objects) {
    if (obj.type === 'box' && obj.position && obj.size) {
      const [px, py, pz] = obj.position;
      const [sx, sy, sz] = obj.size;

      // If it is a ramp shape, split it into walkable sub-steps!
      const isRamp = obj.shape === 'ramp';
      if (isRamp) {
        // Ramps use a much higher step density (step height <= 0.05m) to feel completely smooth and eliminate camera jitter.
        const numSteps = Math.max(20, Math.ceil(sy / 0.05));
        const stepH = sy / numSteps;
        const rot = obj.rotationY || 0;

        for (let i = 0; i < numSteps; i++) {
          const h = stepH * (i + 1);
          const minY = py - sy / 2;
          const maxY = minY + h;

          let minX = px - sx / 2;
          let maxX = px + sx / 2;
          let minZ = pz - sz / 2;
          let maxZ = pz + sz / 2;

          const frac = i / numSteps;
          if (rot === 0) {
            // Rises South to North (+Z)
            minZ = pz - sz / 2 + frac * sz;
          } else if (rot === 180) {
            // Rises North to South (-Z)
            maxZ = pz + sz / 2 - frac * sz;
          } else if (rot === 90) {
            // Rises West to East (+X)
            minX = px - sx / 2 + frac * sx;
          } else if (rot === 270) {
            // Rises East to West (-X)
            maxX = px + sx / 2 - frac * sx;
          }

          boxes.push({ minX, maxX, minY, maxY, minZ, maxZ });
        }
      } else {
        // Standard solid collision box
        boxes.push({
          minX: px - sx / 2, maxX: px + sx / 2,
          minY: py - sy / 2, maxY: py + sy / 2,
          minZ: pz - sz / 2, maxZ: pz + sz / 2,
        });
      }
    }
  }
  return boxes;
}

export function resolveCollisions(pos: Vec3, boxes: AABB[], height: number = PLAYER_HEIGHT): void {
  const r = PLAYER_RADIUS;
  // Player vertical range: feet = pos.y - height, head = pos.y
  const feetY = pos.y - height;
  const headY = pos.y;

  // Broadphase filter: only check boxes that overlap the player's bounding box
  const minX = pos.x - r;
  const maxX = pos.x + r;
  const minZ = pos.z - r;
  const maxZ = pos.z + r;

  const nearBoxes: AABB[] = [];
  for (const box of boxes) {
    if (
      maxX <= box.minX || minX >= box.maxX ||
      headY <= box.minY || feetY >= box.maxY ||
      maxZ <= box.minZ || minZ >= box.maxZ
    ) {
      continue;
    }
    nearBoxes.push(box);
  }

  /** Step-assist threshold: if a box's top is no more than this above
   *  the player's feet, skip horizontal pushout and let the landing
   *  snap (in physics.ts) lift them up. Without this, low platforms
   *  with their bottom below ground level would behave like walls. */
  const STEP_ASSIST = 0.5;

  // Multiple passes - in tight corners pushing out of one box can poke into
  // another. 3 passes is enough for typical map geometry.
  for (let pass = 0; pass < 3; pass++) {
    let anyResolved = false;
    for (const box of nearBoxes) {
      // Check Y overlap: player [feetY, headY] vs box [minY, maxY]
      if (feetY >= box.maxY || headY <= box.minY) continue;
      // Step-assist: if box top is within STEP_ASSIST above feet, treat
      // it as a step we can walk onto (no horizontal pushout — snap will
      // pull us up next physics tick). Tall walls (top way above feet)
      // still pushout normally.
      if (box.maxY - feetY > 0 && box.maxY - feetY <= STEP_ASSIST) continue;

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
  // Single vertical capsule centered on server position. No offset, no rotation.
  void yaw;
  const hit = rayVsVerticalCapsule(
    origin, direction,
    posX, posZ,
    posY + HITBOX_BOT_Y,
    posY + HITBOX_TOP_Y,
    HITBOX_RADIUS, maxDist,
  );
  if (hit === null) return null;

  // Determine body part by the Y of the hit point relative to server pos.y.
  const hitY = origin.y + direction.y * hit.dist;
  const relY = hitY - posY;
  let bodyPart: BodyPart;
  if (relY > HITBOX_HEAD_ZONE_BOT) bodyPart = 'head';
  else if (relY > HITBOX_LEGS_ZONE_TOP) bodyPart = 'torso';
  else bodyPart = 'legs';
  return { dist: hit.dist, bodyPart };
}
