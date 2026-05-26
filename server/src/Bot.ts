import {
  PacketType, PlayerInputPacket, ShootPacket, Vec3,
  raycastWalls, AABB, MAX_HP,
} from 'shared';
import { Player } from './Room.js';

const BOT_NAMES = [
  'Phantom', 'Reaper', 'Wraith', 'Specter', 'Ghost',
  'Vandal', 'Nomad', 'Vortex', 'Cipher', 'Riot',
  'Echo', 'Shadow', 'Vector', 'Saber', 'Pyro',
];

export type BotMode = 'patrol' | 'chase' | 'attack';

export interface BotState {
  mode: BotMode;
  target: Player | null;
  lastSeenTargetPos: Vec3 | null;
  lastSeenTargetTime: number;
  firstSeenTargetTime: number;
  patrolDir: { x: number; z: number };
  patrolUntil: number;
  shootCooldown: number;
  jumpCooldown: number;
}

export const BOT_FOV_DOT = Math.cos(Math.PI / 3); // 60° half-angle = 120° fov
export const BOT_VIEW_RANGE = 30;
export const BOT_REACTION_TIME_MS = 350;

export function newBotState(): BotState {
  return {
    mode: 'patrol',
    target: null,
    lastSeenTargetPos: null,
    lastSeenTargetTime: 0,
    firstSeenTargetTime: 0,
    patrolDir: { x: 0, z: 1 },
    patrolUntil: 0,
    shootCooldown: 0,
    jumpCooldown: 0,
  };
}

export function pickBotName(used: Set<string>): string {
  const available = BOT_NAMES.filter(n => !used.has(n));
  if (available.length > 0) return available[Math.floor(Math.random() * available.length)] + '_bot';
  return `Bot_${Math.floor(Math.random() * 999)}`;
}

/** Check if shooter has line-of-sight to target. */
export function canSee(
  shooter: Player,
  target: Player,
  boxes: AABB[]
): boolean {
  if (target.hp <= 0) return false;
  const dx = target.position.x - shooter.position.x;
  const dy = target.position.y - shooter.position.y;
  const dz = target.position.z - shooter.position.z;
  const distSq = dx * dx + dy * dy + dz * dz;
  if (distSq > BOT_VIEW_RANGE * BOT_VIEW_RANGE) return false;
  const dist = Math.sqrt(distSq);
  if (dist < 0.1) return false;

  // FOV check
  const sin = Math.sin(shooter.rotationY);
  const cos = Math.cos(shooter.rotationY);
  // Forward vector from shooter rotation: (sin(rotY), 0, cos(rotY))
  const dot = (dx * sin + dz * cos) / dist;
  if (dot < BOT_FOV_DOT) return false;

  // Line of sight via wall raycast
  const dir: Vec3 = { x: dx / dist, y: dy / dist, z: dz / dist };
  const wallDist = raycastWalls(shooter.position, dir, dist, boxes);
  return wallDist >= dist;
}

/** Update bot AI - generate input + maybe shoot. */
export function updateBot(
  bot: Player,
  state: BotState,
  allPlayers: IterableIterator<Player>,
  boxes: AABB[],
  dt: number,
  onShoot: (bot: Player, dir: Vec3) => void
): PlayerInputPacket {
  const now = Date.now();
  state.shootCooldown = Math.max(0, state.shootCooldown - dt);
  state.jumpCooldown = Math.max(0, state.jumpCooldown - dt);

  // Find best visible enemy
  let bestTarget: Player | null = null;
  let bestDist = Infinity;
  for (const p of allPlayers) {
    if (p.id === bot.id || p.team === bot.team || p.hp <= 0) continue;
    if (!canSee(bot, p, boxes)) continue;
    const dx = p.position.x - bot.position.x;
    const dz = p.position.z - bot.position.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d < bestDist) { bestDist = d; bestTarget = p; }
  }

  if (bestTarget) {
    // Track first time we saw THIS target (resets if we lost them >1.5s)
    if (state.target?.id !== bestTarget.id || now - state.lastSeenTargetTime > 1500) {
      state.firstSeenTargetTime = now;
    }
    state.target = bestTarget;
    state.lastSeenTargetPos = { x: bestTarget.position.x, y: bestTarget.position.y, z: bestTarget.position.z };
    state.lastSeenTargetTime = now;
    state.mode = 'attack';
  } else if (state.target && now - state.lastSeenTargetTime < 3000) {
    state.mode = 'chase';
    // target out of sight or memory still valid
  } else {
    state.target = null;
    state.lastSeenTargetPos = null;
    state.mode = 'patrol';
  }

  // Decide aim point and movement
  let aimX = bot.position.x, aimZ = bot.position.z + 1;
  let moveX = 0, moveZ = 0;
  let wantShoot = false;

  if (state.mode === 'attack' && state.target) {
    // Aim error scales with distance: ±0.4m close, up to ±2m far
    const t = state.target;
    const dx = t.position.x - bot.position.x;
    const dz = t.position.z - bot.position.z;
    const dist = Math.sqrt(dx * dx + dz * dz);
    const spread = 0.4 + Math.min(1.6, dist * 0.05);
    aimX = t.position.x + (Math.random() - 0.5) * spread;
    aimZ = t.position.z + (Math.random() - 0.5) * spread;

    if (dist > 8) {
      moveX = dx / dist;
      moveZ = dz / dist;
    } else if (dist < 4) {
      moveX = -dx / dist;
      moveZ = -dz / dist;
    } else {
      moveX = -dz / dist * (Math.sin(now / 800) > 0 ? 1 : -1);
      moveZ = dx / dist * (Math.sin(now / 800) > 0 ? 1 : -1);
    }

    // Reaction time: don't shoot immediately on sight
    const reactedFor = now - state.firstSeenTargetTime;
    if (reactedFor > BOT_REACTION_TIME_MS && state.shootCooldown <= 0) {
      // Only shoot if roughly facing target (within ~10 degrees)
      const aimDx = aimX - bot.position.x;
      const aimDz = aimZ - bot.position.z;
      const aimLen = Math.sqrt(aimDx * aimDx + aimDz * aimDz);
      const sin = Math.sin(bot.rotationY);
      const cos = Math.cos(bot.rotationY);
      const facingDot = (aimDx * sin + aimDz * cos) / Math.max(0.01, aimLen);
      if (facingDot > 0.95) {
        wantShoot = true;
        // Burst fire rather than continuous - more human-like
        state.shootCooldown = 0.18 + Math.random() * 0.15; // ~200-350 RPM
      }
    }
  } else if (state.mode === 'chase' && state.lastSeenTargetPos) {
    aimX = state.lastSeenTargetPos.x;
    aimZ = state.lastSeenTargetPos.z;
    const dx = aimX - bot.position.x;
    const dz = aimZ - bot.position.z;
    const dist = Math.sqrt(dx * dx + dz * dz);
    if (dist > 1) {
      moveX = dx / dist;
      moveZ = dz / dist;
    }
  } else {
    // Patrol: pick new direction every 2-4s
    if (now > state.patrolUntil) {
      const ang = Math.random() * Math.PI * 2;
      state.patrolDir = { x: Math.sin(ang), z: Math.cos(ang) };
      state.patrolUntil = now + 2000 + Math.random() * 2000;
    }
    moveX = state.patrolDir.x;
    moveZ = state.patrolDir.z;
    aimX = bot.position.x + state.patrolDir.x * 5;
    aimZ = bot.position.z + state.patrolDir.z * 5;
  }

  // Compute desired rotation toward aim
  const ax = aimX - bot.position.x;
  const az = aimZ - bot.position.z;
  const desiredRotY = Math.atan2(ax, az);

  // Smoothly turn toward desired (slower than humans)
  let dr = desiredRotY - bot.rotationY;
  while (dr > Math.PI) dr -= Math.PI * 2;
  while (dr < -Math.PI) dr += Math.PI * 2;
  const turnSpeed = 3.5; // rad/sec ~ 200°/sec, was 6
  const newRotY = bot.rotationY + Math.max(-turnSpeed * dt, Math.min(turnSpeed * dt, dr));

  // Build input packet (relative to current rotation)
  // Convert world (moveX, moveZ) to camera-local forward/back/left/right
  const cs = Math.cos(newRotY);
  const sn = Math.sin(newRotY);
  // camera forward = (sn, 0, cs); right = (cs, 0, -sn)
  const localFwd = moveX * sn + moveZ * cs;
  const localRight = moveX * cs - moveZ * sn;

  const input: PlayerInputPacket = {
    type: PacketType.PlayerInput,
    seq: 0,
    forward: localFwd > 0.1,
    backward: localFwd < -0.1,
    left: localRight < -0.1,
    right: localRight > 0.1,
    jump: state.jumpCooldown <= 0 && Math.random() < 0.005,
    sprint: false, // bots don't sprint - too easy to evade
    crouch: false,
    rotationY: newRotY,
  };
  if (input.jump) state.jumpCooldown = 0.5;

  // Shoot if want
  if (wantShoot && state.target) {
    const t = state.target;
    // Bigger spread on actual shot direction (in addition to aim error already in rotation)
    const distToTarget = Math.sqrt(
      (t.position.x - bot.position.x) ** 2 +
      (t.position.z - bot.position.z) ** 2
    );
    const shotSpread = 0.25 + Math.min(0.8, distToTarget * 0.025);
    const dx = (t.position.x + (Math.random() - 0.5) * shotSpread) - bot.position.x;
    const dy = (t.position.y - 0.5) - bot.position.y; // aim slightly low (chest, not head)
    const dz = (t.position.z + (Math.random() - 0.5) * shotSpread) - bot.position.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist > 0.1) {
      onShoot(bot, { x: dx / dist, y: dy / dist, z: dz / dist });
    }
  }

  return input;
}
