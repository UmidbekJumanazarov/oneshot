import { Vec3 } from './packets.js';
import { AABB, resolveCollisions } from './collision.js';
import {
  PLAYER_SPEED, PLAYER_SPRINT_SPEED, PLAYER_CROUCH_SPEED,
  PLAYER_JUMP_FORCE, GRAVITY, PLAYER_HEIGHT, PLAYER_CROUCH_HEIGHT,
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
  grounded: boolean;
  rotationY: number;
}

/**
 * Simulate one step of player movement.
 * Used identically on server and client (prediction).
 * Mutates `state.position`, `state.velocityY`, `state.grounded`.
 */
export function simulateMovement(
  state: MovementState,
  input: MovementInput,
  dt: number,
  boxes: AABB[]
): void {
  const speed = input.crouch
    ? PLAYER_CROUCH_SPEED
    : input.sprint
      ? PLAYER_SPRINT_SPEED
      : PLAYER_SPEED;

  const currentHeight = input.crouch ? PLAYER_CROUCH_HEIGHT : PLAYER_HEIGHT;

  const sin = Math.sin(state.rotationY);
  const cos = Math.cos(state.rotationY);

  let dx = 0, dz = 0;
  if (input.forward) { dx += sin; dz += cos; }
  if (input.backward) { dx -= sin; dz -= cos; }
  if (input.left) { dx -= cos; dz += sin; }
  if (input.right) { dx += cos; dz -= sin; }
  const len = Math.sqrt(dx * dx + dz * dz);
  if (len > 0) { dx /= len; dz /= len; }

  state.position.x += dx * speed * dt;
  state.position.z += dz * speed * dt;

  // Jump
  if (input.jump && state.grounded) {
    state.velocityY = PLAYER_JUMP_FORCE;
    state.grounded = false;
  }
  state.velocityY += GRAVITY * dt;
  state.position.y += state.velocityY * dt;

  // Find highest box top under player
  const feetY = state.position.y - currentHeight;
  let groundY = 0;
  const r = 0.4;
  for (const box of boxes) {
    if (state.position.x + r < box.minX || state.position.x - r > box.maxX) continue;
    if (state.position.z + r < box.minZ || state.position.z - r > box.maxZ) continue;
    if (box.maxY > groundY && box.maxY <= feetY + 0.1) {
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
  }

  resolveCollisions(state.position, boxes);
}

/** Validate that an input packet is safe (no NaN, all bools). */
export function validateInput(packet: any): MovementInput | null {
  if (!packet || typeof packet !== 'object') return null;
  const out: MovementInput = {
    forward: !!packet.forward,
    backward: !!packet.backward,
    left: !!packet.left,
    right: !!packet.right,
    jump: !!packet.jump,
    sprint: !!packet.sprint,
    crouch: !!packet.crouch,
  };
  return out;
}
