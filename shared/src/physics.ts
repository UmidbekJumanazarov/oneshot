import { Vec3 } from './packets.js';
import { AABB, resolveCollisions } from './collision.js';
import {
  PLAYER_SPEED, PLAYER_SPRINT_SPEED, PLAYER_CROUCH_SPEED,
  PLAYER_JUMP_FORCE, GRAVITY, PLAYER_HEIGHT, PLAYER_CROUCH_HEIGHT,
  GROUND_ACCEL, GROUND_FRICTION, AIR_ACCEL, AIR_WISHSPEED,
} from './constants.js';

export interface MovementInput {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  jump: boolean;
  sprint: boolean;
  crouch: boolean;
}

export interface MovementState {
  position: Vec3;
  velocityY: number;
  /** Horizontal velocity X — for accel/friction smoothing. */
  velocityX?: number;
  /** Horizontal velocity Z — for accel/friction smoothing. */
  velocityZ?: number;
  grounded: boolean;
  rotationY: number;
  /** Whether the player was crouched on the previous tick. Used to detect
   *  crouch state transitions and adjust position.y so feet stay on the
   *  ground (without this, position.y is head-position so toggling crouch
   *  appears to teleport the player up/down by 60cm). */
  crouchActive?: boolean;
}

/**
 * Source/Quake-style velocity simulation:
 *  - On ground: friction slows velocity, then accel adds toward wishVel.
 *  - In air: weaker accel, no friction (preserves momentum).
 */
export function simulateMovement(
  state: MovementState,
  input: MovementInput,
  dt: number,
  boxes: AABB[]
): void {
  // Initialize horizontal velocity if missing (first frame)
  if (state.velocityX === undefined) state.velocityX = 0;
  if (state.velocityZ === undefined) state.velocityZ = 0;

  const maxSpeed = input.crouch
    ? PLAYER_CROUCH_SPEED
    : input.sprint
      ? PLAYER_SPRINT_SPEED
      : PLAYER_SPEED;

  const currentHeight = input.crouch ? PLAYER_CROUCH_HEIGHT : PLAYER_HEIGHT;

  // Crouch toggle: position.y is the HEAD position. When player switches
  // between crouch and stand, height changes but pos.y stays — that would
  // teleport the feet by (PLAYER_HEIGHT - CROUCH_HEIGHT) = 0.6m. Adjust
  // pos.y by the height delta so the FEET remain at the same world Y.
  const wasCrouched = !!state.crouchActive;
  const isCrouched = !!input.crouch;
  if (wasCrouched !== isCrouched) {
    const heightDelta = PLAYER_HEIGHT - PLAYER_CROUCH_HEIGHT;
    state.position.y += isCrouched ? -heightDelta : heightDelta;
  }
  state.crouchActive = isCrouched;

  const sin = Math.sin(state.rotationY);
  const cos = Math.cos(state.rotationY);

  // World-space wish direction (normalized)
  let wishX = 0, wishZ = 0;
  if (input.forward) { wishX += sin; wishZ += cos; }
  if (input.backward) { wishX -= sin; wishZ -= cos; }
  if (input.left) { wishX -= cos; wishZ += sin; }
  if (input.right) { wishX += cos; wishZ -= sin; }
  const wishLen = Math.sqrt(wishX * wishX + wishZ * wishZ);
  if (wishLen > 0) { wishX /= wishLen; wishZ /= wishLen; }

  // ─── JUMP FIRST (Quake-style bhop) ───
  // Process jump BEFORE applying ground friction. This way, when player holds
  // jump and lands, friction is skipped on the same tick - they keep momentum
  // for chained bunny hops without "sticky" deceleration on landing.
  if (input.jump && state.grounded) {
    state.velocityY = PLAYER_JUMP_FORCE;
    state.grounded = false; // becomes airborne immediately, friction below skipped
  }

  // Ground friction (only when grounded - now skipped if just jumped)
  if (state.grounded) {
    const speed = Math.sqrt(state.velocityX * state.velocityX + state.velocityZ * state.velocityZ);
    if (speed > 0.01) {
      // friction reduces speed by FRICTION * speed * dt, with floor at 0
      const drop = speed * GROUND_FRICTION * dt;
      const newSpeed = Math.max(0, speed - drop);
      const factor = newSpeed / speed;
      state.velocityX *= factor;
      state.velocityZ *= factor;
    } else {
      state.velocityX = 0;
      state.velocityZ = 0;
    }
  }

  // Accelerate toward wishVel
  if (wishLen > 0) {
    const accel = state.grounded ? GROUND_ACCEL : AIR_ACCEL;
    // In air, cap wishSpeed to a small value (Quake/CS bhop physics).
    // Means forward-only input can't accelerate in air, but mouse strafe
    // still adds speed via the dot-product trick.
    const wishSpeed = state.grounded ? maxSpeed : AIR_WISHSPEED;
    // Quake-style: only accelerate if current speed in wishDir < wishSpeed
    const currentSpeedInWishDir = state.velocityX * wishX + state.velocityZ * wishZ;
    const addSpeed = wishSpeed - currentSpeedInWishDir;
    if (addSpeed > 0) {
      const accelSpeed = Math.min(accel * wishSpeed * dt, addSpeed);
      state.velocityX += wishX * accelSpeed;
      state.velocityZ += wishZ * accelSpeed;
    }
  }

  // Apply horizontal velocity in substeps - prevents tunnelling through thin
  // walls when speed * dt > PLAYER_RADIUS (e.g. during bhop).
  const horizDelta = Math.sqrt(
    (state.velocityX * dt) ** 2 + (state.velocityZ * dt) ** 2
  );
  const MAX_STEP = 0.20; // step at most 20cm per substep (was 15cm - too many substeps)
  const subs = Math.max(1, Math.ceil(horizDelta / MAX_STEP));
  const stepDt = dt / subs;
  for (let s = 0; s < subs; s++) {
    state.position.x += state.velocityX * stepDt;
    state.position.z += state.velocityZ * stepDt;
  }
  // Single resolve pass after all substeps (multi-pass inside resolveCollisions handles corners)
  resolveCollisions(state.position, boxes, currentHeight);

  // Soft cap on horizontal speed to prevent infinite bhop air-strafe gain.
  // Allows up to 1.5x sprint speed for skilled bhop, then clamps.
  const MAX_BHOP_SPEED = PLAYER_SPRINT_SPEED * 1.5;
  const horizSpeed = Math.sqrt(state.velocityX * state.velocityX + state.velocityZ * state.velocityZ);
  if (horizSpeed > MAX_BHOP_SPEED) {
    const f = MAX_BHOP_SPEED / horizSpeed;
    state.velocityX *= f;
    state.velocityZ *= f;
  }

  // Vertical: gravity + integrate
  state.velocityY += GRAVITY * dt;
  state.position.y += state.velocityY * dt;

  // CRITICAL: check landing on box tops BEFORE the horizontal collision pass.
  // If we run resolveCollisions first, a player descending onto a box would
  // be pushed off horizontally (their feet have dipped 1-5 cm below box top
  // due to gravity that frame, so resolveCollisions sees vertical overlap
  // and slides them off). Snapping vertically first gives them a clean
  // landing — and any box where feet are ABOVE its top is then skipped by
  // resolveCollisions (correct).
  {
    const feetY = state.position.y - currentHeight;
    let groundY = 0;
    // Landing footprint slightly wider than horizontal collision radius
    // (PLAYER_RADIUS = 0.22). Anything where the player CENTER is even
    // partially over a box should count as 'on top'. Without this, edge
    // landings often missed the snap and the bot/player slid off.
    const r = 0.21; // Landing footprint (slightly less than PLAYER_RADIUS = 0.22 to prevent side-climbing).
    for (const box of boxes) {
      if (state.position.x + r < box.minX || state.position.x - r > box.maxX) continue;
      if (state.position.z + r < box.minZ || state.position.z - r > box.maxZ) continue;
      // Snap window:
      //   feet up to 0.7m BELOW box top → still snap (fast falls)
      //   feet up to 0.3m ABOVE box top → still snap (jumping ON TO box)
      // Together this means: jump up to a 2m box → during descent feet
      // dip into the snap window → grounded. Step assist for low boxes
      // is also generous: 0.7m means feet 70cm under top still considered
      // landing-eligible.
      if (box.maxY > groundY && box.maxY - feetY <= 0.7 && box.maxY - feetY >= -0.3) {
        groundY = box.maxY;
      }
    }
    const minHeadY = groundY + currentHeight;
    if (state.position.y <= minHeadY) {
      state.position.y = minHeadY;
      if (state.velocityY < 0) {
        state.velocityY = 0;
        state.grounded = true;
      }
    } else {
      state.grounded = false;
    }
  }

  // Resolve horizontal collisions after vertical step (prevents clipping
  // when falling into a wall corner). Now that we've already snapped to box
  // tops, any remaining vertical overlap is genuine wall contact.
  resolveCollisions(state.position, boxes, currentHeight);
}

/** Validate that an input packet is safe (no NaN, all bools). */
export function validateInput(packet: any): MovementInput | null {
  if (!packet || typeof packet !== 'object') return null;
  return {
    forward: !!packet.forward,
    backward: !!packet.backward,
    left: !!packet.left,
    right: !!packet.right,
    jump: !!packet.jump,
    sprint: !!packet.sprint,
    crouch: !!packet.crouch,
  };
}
