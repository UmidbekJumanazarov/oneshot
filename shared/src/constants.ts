export const TICK_RATE = 40;
export const TICK_MS = 1000 / TICK_RATE;
export const PLAYER_SPEED = 4.0;
export const PLAYER_SPRINT_SPEED = 6.5;
export const PLAYER_CROUCH_SPEED = 2.5;
export const PLAYER_SLIDE_SPEED = 9;
export const GROUND_ACCEL = 20;       // m/s² - reach max speed in ~0.2s
export const GROUND_FRICTION = 15;    // 1/s - decelerate when no input
export const AIR_ACCEL = 3;           // weaker control in air
// Max speed gained per tick from air-input. Quake/CS-style: small value
// means you can't accelerate by just pressing forward in air, but mouse
// air-strafing still adds speed (well-known bhop technique).
export const AIR_WISHSPEED = 1.0;
export const PLAYER_SLIDE_DURATION = 0.5; // seconds
export const PLAYER_JUMP_FORCE = 8;
export const GRAVITY = -20;
export const PLAYER_HEIGHT = 1.8;
export const PLAYER_CROUCH_HEIGHT = 1.2;
export const PLAYER_RADIUS = 0.28;
export const MAX_HP = 100;
export const MAX_ARMOR = 100;
export const ARMOR_ABSORB = 0.5; // armor absorbs 50% of damage
export const ROUND_KILLS_TO_WIN = 30;
export const ROUND_DURATION_MS = 10 * 60 * 1000; // 10 minutes default
export const ROUND_END_DELAY_MS = 8000;
