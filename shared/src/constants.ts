const isServer = typeof process !== 'undefined' && process.env;
const envTickRate = isServer && (process.env as any).TICK_RATE ? parseInt((process.env as any).TICK_RATE) : undefined;
export const TICK_RATE = envTickRate && !isNaN(envTickRate) ? envTickRate : 15;

/** Special team id meaning "spectator" — observing the match without
 *  participating. Such players have no body, no collision, no HP, and
 *  are not counted in scores. They can switch to a real team via
 *  ChooseTeam packet (key M in-game). */
export const SPECTATOR_TEAM = -1;
export const TICK_MS = 1000 / TICK_RATE;
export const PLAYER_SPEED = 6.0;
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
// Movement collision capsule (used for physics - keep slightly wider than visual silhouette)
export const PLAYER_RADIUS = 0.22;

// ─── Multi-segment hit detection geometry (used by server for ray-cast hits) ───
// pos.y is the TOP of the player (head crown). All offsets are downward from there.
//
//   Head:  sphere centred 0.22m below pos.y, radius 0.20m   (covers face & hair)
//   Torso: vertical capsule 1.05m -> 0.40m below pos.y, radius 0.22m (chest / belly)
//   Legs:  vertical capsule 1.80m -> 1.05m below pos.y, radius 0.20m

// Single hit capsule: simple vertical cylinder around server position.
// Body parts determined by Y zone of the hit point.
export const HITBOX_RADIUS = 0.45;
export const HITBOX_TOP_Y = 0.15;          // capsule top relative to server pos.y
export const HITBOX_BOT_Y = -1.70;         // bottom (feet level)
export const HITBOX_HEAD_ZONE_BOT = -0.30; // above this = head (top 35cm)
export const HITBOX_LEGS_ZONE_TOP = -1.10; // below this = legs (bottom 75cm)
// Between -0.30 and -1.10 = torso

// Legacy constants kept for backwards compatibility (some imports still use them)
export const HITBOX_HEAD_RADIUS = HITBOX_RADIUS;
export const HITBOX_HEAD_TOP_Y = HITBOX_TOP_Y;
export const HITBOX_HEAD_BOT_Y = HITBOX_HEAD_ZONE_BOT;
export const HITBOX_HEAD_OFFSET_Y = -0.15;
export const HITBOX_TORSO_RADIUS = HITBOX_RADIUS;
export const HITBOX_TORSO_TOP_Y = HITBOX_HEAD_ZONE_BOT;
export const HITBOX_TORSO_BOT_Y = HITBOX_LEGS_ZONE_TOP;
export const HITBOX_LEGS_RADIUS = HITBOX_RADIUS;
export const HITBOX_LEGS_TOP_Y = HITBOX_LEGS_ZONE_TOP;
export const HITBOX_LEGS_BOT_Y = HITBOX_BOT_Y;
export const HITBOX_OFFSET_X_LOCAL = 0.0;
export const HITBOX_OFFSET_Z_LOCAL = 0.0;
export const MAX_HP = 100;
export const MAX_ARMOR = 100;
export const ARMOR_ABSORB = 0.5; // armor absorbs 50% of damage
export const ROUND_KILLS_TO_WIN = 30;
export const ROUND_DURATION_MS = 10 * 60 * 1000; // 10 minutes default
export const ROUND_END_DELAY_MS = 8000;

export const SKIN_PRICES: Record<string, number> = {
  default: 0,
  camo: 200,
  carbon: 300,
  gold: 1000,
  stealth: 400,
  urban: 150,
  desert: 150,
  forest: 150,
  digital: 250,
  neon: 500,
  frost: 600,
  magma: 700,
  chrome: 800,
  toxic: 500,
  crimson: 900,
  neon_strike: 500,
  neon_cyber: 600,
  neon_toxic: 550,
  neon_plasma: 650,
  neon_flash: 700,
};

export const COIN_REWARD_KILL = 10;
export const COIN_REWARD_HEADSHOT_BONUS = 5;
export const COIN_REWARD_WIN = 100;
export const COIN_REWARD_LOSS = 30;
