import {
  PacketType, PlayerInputPacket, Vec3,
  raycastWalls, AABB, PLAYER_HEIGHT,
} from 'shared';
import type { Player } from './types.js';

// Uzbek bot names. Mix of common male first names + a handful of
// historical / cultural references — chosen for variety and pleasant
// short forms (each ≤10 chars to fit in scoreboard cells).
const BOT_NAMES = [
  // Classic male first names
  'Akmal', 'Bekzod', 'Dilshod', 'Doniyor', 'Eldor',
  'Farrux', 'Jasur', 'Javlon', 'Kamron', 'Mirzo',
  'Nodir', 'Otabek', 'Rustam', 'Sardor', 'Sherzod',
  'Shoxruh', 'Sirojiddin', 'Temur', 'Ulugbek', 'Zafar',
  // Cultural / heroic references
  'Alpomish', 'Manas', 'Botir', 'Yigit', 'Sokol',
];

// Bot personality profiles — HARD difficulty.
// Reaction times are tight (200-350ms), aim is snappy (3.0-4.0 rad/s),
// per-tick aim noise minimal (bullet spread still scales with distance,
// so they miss appropriately at range without missing point-blank).
const BOT_PROFILES = [
  // Aggressive rusher: fast pace, slightly noisier aim
  { aimSpeed: 3.5, aimNoise: 0.025, reaction: 250, fireRange: 20, senseRange: 28, fireRate: 0.18 },
  // Tracker: tightest aim, instant engagement, lethal at all ranges
  { aimSpeed: 4.0, aimNoise: 0.018, reaction: 200, fireRange: 24, senseRange: 30, fireRate: 0.16 },
  // Balanced: between rusher and tracker
  { aimSpeed: 3.2, aimNoise: 0.022, reaction: 250, fireRange: 22, senseRange: 29, fireRate: 0.20 },
  // Marksman: longer range, slightly slower turn — still deadly at distance
  { aimSpeed: 2.8, aimNoise: 0.020, reaction: 300, fireRange: 30, senseRange: 34, fireRate: 0.26 },
];

const STATE_PATROL = 'patrol';
const STATE_CHASE = 'chase';
const STATE_ATTACK = 'attack';
const STATE_INVESTIGATE = 'investigate';

const LOSE_TARGET_MS = 1500;       // shorter — switch to investigate sooner
const INVESTIGATE_MS = 4000;       // search for ~4s at last seen pos
const INVESTIGATE_REACH = 1.5;     // close enough to "last seen" point
const PATROL_REACH = 1.5;
const PATROL_REPLAN_MS = 5000;
const AIM_TOLERANCE = 0.10; // rad — must be within ~5.7° to fire

export type BotMode = 'patrol' | 'chase' | 'attack' | 'investigate';

export interface BotState {
  profileIdx: number;
  mode: BotMode;
  targetId: string | null;
  lastSeenAt: number;
  engagedAt: number;
  patrolTarget: Vec3 | null;
  patrolPlannedAt: number;
  patrolOffset: number;
  // Last known enemy position — bot investigates here when LOS is broken
  lastSeenPos: Vec3 | null;
  investigateUntil: number;
  aimYaw: number;
  shootCooldown: number;
  /** performance.now()-style ms when this bot last fired. Used to tell
   *  if we're in 'sustained fire' mode (looser tolerance for chained shots). */
  lastFiredAt: number;
  jumpCooldown: number;
  // Wall avoidance + stuck detection
  lastPosition: Vec3;
  stuckTime: number;
  avoidanceBias: number; // -1 turn left, +1 turn right, 0 none. Decays over time.
  avoidanceUntil: number;
  // Combat reactions
  lastHpSeen: number;       // for damage detection
  dodgeUntil: number;        // strafe override duration
  dodgeDirection: number;    // -1 left, +1 right
  crouchUntil: number;       // duration to hold crouch
}

let botIndex = 0;

export function newBotState(): BotState {
  const profileIdx = botIndex++ % BOT_PROFILES.length;
  return {
    profileIdx,
    mode: STATE_PATROL,
    targetId: null,
    lastSeenAt: 0,
    engagedAt: 0,
    patrolTarget: null,
    patrolPlannedAt: 0,
    patrolOffset: Math.random() * 5000,
    lastSeenPos: null,
    investigateUntil: 0,
    aimYaw: Math.random() * Math.PI * 2,
    shootCooldown: 0,
    lastFiredAt: 0,
    jumpCooldown: 0,
    lastPosition: { x: 0, y: 0, z: 0 },
    stuckTime: 0,
    avoidanceBias: 0,
    avoidanceUntil: 0,
    lastHpSeen: 100,
    dodgeUntil: 0,
    dodgeDirection: 0,
    crouchUntil: 0,
  };
}

export function pickBotName(used: Set<string>): string {
  const available = BOT_NAMES.filter(n => !used.has(n));
  if (available.length > 0) return available[Math.floor(Math.random() * available.length)] + '_bot';
  return `Bot_${Math.floor(Math.random() * 999)}`;
}

/** Smoothly turn an angle toward target, capped at maxStep. Wraps around ±π. */
function stepAngle(cur: number, target: number, maxStep: number): number {
  let d = target - cur;
  d = ((d + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return cur + Math.sign(d) * Math.min(Math.abs(d), maxStep);
}

function angDist(a: number, b: number): number {
  let d = a - b;
  d = ((d + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return Math.abs(d);
}

function noise(rad: number): number {
  return (Math.random() - 0.5) * 2 * rad;
}

function dist3D(a: Vec3, b: Vec3): number {
  return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2);
}

/** Check line of sight (no FOV check - use chooseTarget for sense range only). */
function hasLOS(from: Vec3, to: Vec3, boxes: AABB[]): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
  if (len < 0.1) return false;
  const dir: Vec3 = { x: dx / len, y: dy / len, z: dz / len };
  const wallDist = raycastWalls(from, dir, len, boxes);
  return wallDist >= len - 0.5;
}

function pickPatrolPoint(arenaHalf: number, from: Vec3, boxes: AABB[]): Vec3 {
  const half = arenaHalf - 2;
  // Try up to 8 random points; prefer one with line-of-sight from current pos
  // (so bot doesn't pick a target inside a wall).
  let best: Vec3 | null = null;
  for (let i = 0; i < 8; i++) {
    const cand: Vec3 = {
      x: (Math.random() * 2 - 1) * half,
      y: PLAYER_HEIGHT,
      z: (Math.random() * 2 - 1) * half,
    };
    if (hasLOS(from, cand, boxes)) return cand;
    if (!best) best = cand;
  }
  return best!;
}

function chooseTarget(bot: Player, allPlayers: IterableIterator<Player>, senseRange: number, boxes: AABB[]): Player | null {
  let best: Player | null = null;
  let bestDist = senseRange;
  for (const p of allPlayers) {
    if (p.id === bot.id) continue;
    if (p.hp <= 0) continue;
    if (p.team === bot.team) continue;
    const d = dist3D(bot.position, p.position);
    if (d < bestDist && hasLOS(bot.position, p.position, boxes)) {
      bestDist = d;
      best = p;
    }
  }
  return best;
}

/**
 * Update bot AI - state machine PATROL → CHASE → ATTACK.
 * Bots send moveZ=+1 (forward) and the rotationY drives where forward goes,
 * matching how a human would press W and turn the camera.
 */
export function updateBot(
  bot: Player,
  state: BotState,
  allPlayers: IterableIterator<Player>,
  boxes: AABB[],
  arenaHalf: number,
  dt: number,
  onShoot: (bot: Player, dir: Vec3) => void
): PlayerInputPacket {
  const profile = BOT_PROFILES[state.profileIdx];
  const now = Date.now();
  state.shootCooldown = Math.max(0, state.shootCooldown - dt);
  state.jumpCooldown = Math.max(0, state.jumpCooldown - dt);

  // Pick target (re-evaluate every tick from list of all players)
  // chooseTarget needs an iterator that can be consumed once
  const allPlayersArr: Player[] = [];
  for (const p of allPlayers) allPlayersArr.push(p);
  const target = chooseTarget(bot, allPlayersArr.values(), profile.senseRange, boxes);
  const sees = !!target;

  // State transitions
  if (target && sees) {
    const d = dist3D(bot.position, target.position);
    state.mode = d <= profile.fireRange ? STATE_ATTACK : STATE_CHASE;
    state.lastSeenAt = now;
    if (state.targetId !== target.id) state.engagedAt = now;
    state.targetId = target.id;
    // Remember target position (snapshot) — used if we lose LOS later
    state.lastSeenPos = { x: target.position.x, y: target.position.y, z: target.position.z };
  } else if (state.mode !== STATE_PATROL && state.mode !== STATE_INVESTIGATE
             && now - state.lastSeenAt > LOSE_TARGET_MS) {
    // Just lost the enemy — go check their last known position before
    // giving up (CS 1.6 style "investigate" behaviour). Bot walks to where
    // it last saw the target and looks around for INVESTIGATE_MS.
    if (state.lastSeenPos) {
      state.mode = STATE_INVESTIGATE;
      state.investigateUntil = now + INVESTIGATE_MS;
    } else {
      state.mode = STATE_PATROL;
      state.targetId = null;
    }
  } else if (state.mode === STATE_INVESTIGATE && now > state.investigateUntil) {
    // Investigation timed out — back to patrol
    state.mode = STATE_PATROL;
    state.targetId = null;
    state.lastSeenPos = null;
    state.patrolTarget = null;
  }

  // Compute aim target yaw
  let targetYaw = state.aimYaw;
  let moveForward = false;
  let moveStrafe = 0; // -1 left, +1 right
  let canShoot = false;

  if ((state.mode === STATE_ATTACK || state.mode === STATE_CHASE) && target) {
    const dx = target.position.x - bot.position.x;
    const dz = target.position.z - bot.position.z;
    const d = Math.sqrt(dx * dx + dz * dz);

    // World yaw to face target with aim noise
    targetYaw = Math.atan2(dx, dz) + noise(profile.aimNoise);

    if (state.mode === STATE_CHASE) {
      moveForward = true;
    } else {
      // ATTACK mode
      const ready = (now - state.engagedAt) >= profile.reaction;
      const aimErr = angDist(state.aimYaw, Math.atan2(dx, dz));

      // CS 1.6 style: at close range, FIRE FIRST, ask questions later.
      // - Tighter aim → relaxed tolerance for sustained fire (once we've
      //   started shooting, keep shooting through small aim drift).
      // - Tolerance scales with distance: very close = 0.20 rad (loose),
      //   medium = AIM_TOLERANCE, far = AIM_TOLERANCE * 0.7 (must be on point).
      const sustainedFire = now - state.lastFiredAt < 1500;  // fired in last 1.5s
      let tolerance = AIM_TOLERANCE;
      if (d < 6) tolerance = 0.20;             // brrr at point blank
      else if (d > profile.fireRange * 0.7) tolerance = AIM_TOLERANCE * 0.7;
      if (sustainedFire) tolerance *= 1.6;      // chain shots tolerantly
      canShoot = ready && aimErr < tolerance && state.shootCooldown <= 0;

      // Strafing pattern. At point-blank, less strafing — stand and shoot.
      const strafePeriod = 600 + (state.patrolOffset % 400);
      const strafeIntensity = d < 5 ? 0.5 : 1.0;  // less strafe up close
      moveStrafe = Math.sin((now + state.patrolOffset) / strafePeriod) * strafeIntensity > 0 ? 1 : -1;

      // Movement: AGGRESSIVE — close in, don't back off. Stand and shoot at
      // point-blank. Only the marksman (profile 3) keeps slight distance.
      const isMarksman = state.profileIdx === 3;
      if (d > profile.fireRange * 0.85) {
        // Out of effective range — close in
        moveForward = true;
        (state as any)._backOff = false;
      } else if (isMarksman && d < 6) {
        // Marksman backs off when target gets too close — needs space
        moveForward = false;
        (state as any)._backOff = true;
      } else {
        // All other profiles: stand ground at any range. Brrrrr.
        moveForward = false;
        (state as any)._backOff = false;
      }

      // Crouch occasionally for varied combat (sniper profile crouches more)
      const crouchChance = isMarksman ? 0.012 : 0.004;
      if (state.crouchUntil < now && Math.random() < crouchChance) {
        state.crouchUntil = now + 800 + Math.random() * 1500;
      }
    }
  } else if (state.mode === STATE_INVESTIGATE && state.lastSeenPos) {
    // INVESTIGATE — go to last known enemy position. If reached, look around.
    const lsp = state.lastSeenPos;
    const dx = lsp.x - bot.position.x;
    const dz = lsp.z - bot.position.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d > INVESTIGATE_REACH) {
      // Still en route — head there
      targetYaw = Math.atan2(dx, dz);
      moveForward = true;
    } else {
      // Arrived — slowly sweep aim left/right looking for the enemy.
      // Use a sin-based scan that completes ~one full back-and-forth per second.
      const scanPhase = ((now - (state.investigateUntil - INVESTIGATE_MS)) / 1000) * Math.PI;
      targetYaw = state.aimYaw + Math.sin(scanPhase) * 0.4;  // ±0.4 rad scan
      moveForward = false;
    }
  } else {
    // PATROL
    const replanMs = PATROL_REPLAN_MS + (state.patrolOffset % 3000);
    if (
      !state.patrolTarget ||
      now - state.patrolPlannedAt > replanMs ||
      dist3D(bot.position, state.patrolTarget) < PATROL_REACH
    ) {
      state.patrolTarget = pickPatrolPoint(arenaHalf, bot.position, boxes);
      state.patrolPlannedAt = now;
    }
    const dx = state.patrolTarget.x - bot.position.x;
    const dz = state.patrolTarget.z - bot.position.z;
    targetYaw = Math.atan2(dx, dz);
    moveForward = true;
  }

  // ─── Wall feelers (forward arc + sides) ──────────────────────────────
  // Cast 7 rays: forward, ±30°, ±60°, ±90° (sides). Forward arc detects
  // walls in the path of travel; side rays prevent strafing INTO walls
  // (which used to be a common stuck cause in attack mode).
  const FEEL_DIST = 3.0;
  const SIDE_DIST = 1.6;  // sides only need short range
  const eye = { x: bot.position.x, y: bot.position.y - 0.4, z: bot.position.z };
  function feeler(angleOffset: number, maxDist = FEEL_DIST): number {
    const a = state.aimYaw + angleOffset;
    const dir: Vec3 = { x: Math.sin(a), y: 0, z: Math.cos(a) };
    return raycastWalls(eye, dir, maxDist, boxes);
  }
  const fwdHit   = feeler(0);
  const l30Hit   = feeler(-0.52);
  const r30Hit   = feeler(0.52);
  const l60Hit   = feeler(-1.05);
  const r60Hit   = feeler(1.05);
  const l90Hit   = feeler(-Math.PI / 2, SIDE_DIST);
  const r90Hit   = feeler(Math.PI / 2, SIDE_DIST);

  // Strafe correction: don't try to move sideways into a wall. Used in
  // attack mode where moveStrafe is set non-zero.
  if (moveStrafe < 0 && l90Hit < SIDE_DIST * 0.7) moveStrafe = 1;
  else if (moveStrafe > 0 && r90Hit < SIDE_DIST * 0.7) moveStrafe = -1;

  if (fwdHit < FEEL_DIST * 0.85) {
    // Forward blocked - steer toward clearest direction
    const scores = [
      { angle: -1.05, d: l60Hit },
      { angle: -0.52, d: l30Hit },
      { angle:  0.52, d: r30Hit },
      { angle:  1.05, d: r60Hit },
    ];
    const best = scores.reduce((a, b) => a.d > b.d ? a : b);
    // Override targetYaw to steer away from wall
    targetYaw = state.aimYaw + best.angle;
    // Also mark avoidance so stuck detection doesn't fight us
    state.avoidanceUntil = now + 600;
    state.avoidanceBias = best.angle < 0 ? -1 : 1;
    // CRITICAL: if wall is right in front (< 1.2m), STOP pressing forward
    // until we've turned. Otherwise we keep ramming the wall while the
    // turn slowly unwinds. Use strafe in the turn direction to slide along.
    if (fwdHit < 1.2) {
      moveForward = false;
      moveStrafe = state.avoidanceBias;
    }
  } else if (state.avoidanceUntil > now) {
    // Continuing avoidance from previous frame
    targetYaw = state.aimYaw + state.avoidanceBias * 0.4;
  }

  // Smoothly turn current aim toward target
  // Smoothly turn current aim toward target.
  // Aim speed boosted at close range — represents reflex-snap when enemy
  // is right in your face. Linear scale: full speed at 6m+, 1.8x at 0m.
  let effAimSpeed = profile.aimSpeed;
  if (state.mode === STATE_ATTACK && target) {
    const dx2 = target.position.x - bot.position.x;
    const dz2 = target.position.z - bot.position.z;
    const closeDist = Math.sqrt(dx2 * dx2 + dz2 * dz2);
    if (closeDist < 6) {
      effAimSpeed *= 1 + (1 - closeDist / 6) * 0.8;  // up to 1.8x at 0m
    }
  }
  const turnStep = effAimSpeed * dt;
  state.aimYaw = stepAngle(state.aimYaw, targetYaw, turnStep);

  // ─── Stuck detection ───────────────────────────────────────────────────
  const dxStuck = bot.position.x - state.lastPosition.x;
  const dzStuck = bot.position.z - state.lastPosition.z;
  const movedXZ = Math.sqrt(dxStuck * dxStuck + dzStuck * dzStuck);
  // Only count as "stuck" if bot is TRYING to move but isn't.
  // (Idle bot standing still shouldn't trigger panic recovery.)
  const tryingToMove = moveForward || moveStrafe !== 0 || (state as any)._backOff;
  if (tryingToMove && movedXZ < 0.05 * dt * 60) {
    state.stuckTime += dt;
  } else {
    state.stuckTime = Math.max(0, state.stuckTime - dt * 2);  // decay faster when moving
  }
  state.lastPosition = { x: bot.position.x, y: bot.position.y, z: bot.position.z };

  let forceJump = false;
  let panicMode = false;
  if (state.stuckTime > 0.4) {
    // Tier 1: jump + bias avoidance away
    forceJump = true;
    if (state.avoidanceUntil < now) {
      state.avoidanceBias = Math.random() < 0.5 ? -1 : 1;
      state.avoidanceUntil = now + 1000;
    }
  }
  if (state.stuckTime > 1.0) {
    // Tier 2: panic — clear patrol target so a new one is picked.
    // NOTE: we do NOT teleport state.aimYaw — the smooth turn via stepAngle
    // below produces a CHEATER-LIKE flick if we suddenly jump it. Instead
    // we set the avoidance bias hard so the feelers steer us out, and drop
    // ATTACK→CHASE so aim updates from a new patrol point smoothly.
    panicMode = true;
    state.patrolTarget = null;
    state.avoidanceUntil = now + 1500;
    state.avoidanceBias = (Math.random() < 0.5 ? -1 : 1) * (0.7 + Math.random() * 0.3);
    if (state.mode === STATE_ATTACK) state.mode = STATE_CHASE;
  }
  if (state.stuckTime > 2.5) {
    // Tier 3: hardest reset — clear target + new patrol. Still no instant
    // aim teleport. The smooth stepAngle on next frame will turn naturally
    // toward the new patrol point at profile.aimSpeed pace.
    state.patrolTarget = null;
    state.mode = STATE_PATROL;
    state.targetId = null;
    state.stuckTime = 0;
  }

  const newRotY = state.aimYaw;

  // Damage reaction: if HP dropped this tick, briefly dodge perpendicular
  if (bot.hp < state.lastHpSeen && bot.hp > 0) {
    state.dodgeUntil = now + 400;
    state.dodgeDirection = Math.random() < 0.5 ? -1 : 1;
  }
  state.lastHpSeen = bot.hp;
  if (state.dodgeUntil > now) {
    moveStrafe = state.dodgeDirection;
  }

  const isBackOff = (state as any)._backOff === true;
  const isCrouching = state.crouchUntil > now;

  // Build input
  const input: PlayerInputPacket = {
    type: PacketType.PlayerInput,
    seq: 0,
    forward: moveForward && !isBackOff,
    backward: isBackOff,
    left: moveStrafe < 0,
    right: moveStrafe > 0,
    // Jump cooldown ALWAYS gates — even forceJump. Without this, a bot
    // stuck against a wall would keep jumping every single tick.
    jump: state.jumpCooldown <= 0 && (
      forceJump ||
      (state.mode === STATE_PATROL && Math.random() < 0.001)
    ),
    sprint: panicMode || state.mode === STATE_CHASE,
    crouch: isCrouching,
    rotationY: newRotY,
  };
  if (input.jump) {
    // Force-jumps (stuck recovery) need a long cooldown so we don't
    // spam-jump in place against a wall. Random patrol jumps stay short.
    state.jumpCooldown = forceJump ? 1.5 : 0.7;
  }

  // Fire
  if (canShoot && target) {
    const dx = target.position.x - bot.position.x;
    const dy = (target.position.y - 0.5) - bot.position.y; // chest height
    const dz = target.position.z - bot.position.z;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len > 0.1) {
      // Apply real bullet spread so bots actually MISS sometimes.
      // Previously the shot went perfectly to the chest (aimbot) — aimNoise
      // only affected the visual turn, not the bullet. Now spread scales with
      // profile inaccuracy AND distance (harder to hit far targets).
      let dirX = dx / len, dirY = dy / len, dirZ = dz / len;
      const spread = profile.aimNoise * (1 + len / 25); // wider at range
      // Perturb the direction by random angles within +/- spread on yaw & pitch
      const yawJit = noise(spread);
      const pitchJit = noise(spread);
      // Rotate around Y (yaw) then tilt (pitch) — cheap small-angle approx
      const cosY = Math.cos(yawJit), sinY = Math.sin(yawJit);
      const nx = dirX * cosY - dirZ * sinY;
      const nz = dirX * sinY + dirZ * cosY;
      dirX = nx; dirZ = nz;
      dirY += pitchJit;
      // Renormalize
      const nl = Math.sqrt(dirX * dirX + dirY * dirY + dirZ * dirZ) || 1;
      onShoot(bot, { x: dirX / nl, y: dirY / nl, z: dirZ / nl });
      state.shootCooldown = profile.fireRate + Math.random() * 0.05;
      state.lastFiredAt = now;
    }
  }

  return input;
}
