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
// Movement collision capsule (used for physics - keep slightly wider than visual silhouette)
export const PLAYER_RADIUS = 0.22;

// ─── Multi-segment hit detection geometry (used by server for ray-cast hits) ───
// pos.y is the TOP of the player (head crown). All offsets are downward from there.
//
//   Head:  sphere centred 0.22m below pos.y, radius 0.20m   (covers face & hair)
//   Torso: vertical capsule 1.05m -> 0.40m below pos.y, radius 0.22m (chest / belly)
//   Legs:  vertical capsule 1.80m -> 1.05m below pos.y, radius 0.20m

// Head: vertical capsule (narrower than torso, taller than a sphere)
export const HITBOX_HEAD_RADIUS = 0.20;
export const HITBOX_HEAD_TOP_Y = 0.08;   // crown / hair
export const HITBOX_HEAD_BOT_Y = -0.52;  // chin
export const HITBOX_HEAD_OFFSET_Y = -0.22; // legacy (sphere center) - unused

// Per-axis fine-tune offset of all hitboxes in player-local space.
// X = right (positive), Z = forward (positive).
// Used to nudge the hit volumes so they line up with the visual model
// (which has slightly off-center pivot).
export const HITBOX_OFFSET_X_LOCAL = 0.04;  // tuned via F5/F6 runtime adjust
export const HITBOX_OFFSET_Z_LOCAL = -0.08; // tuned via F7/F8 runtime adjust

export const HITBOX_TORSO_RADIUS = 0.26;
export const HITBOX_TORSO_TOP_Y = -0.40; // top of torso below pos.y
export const HITBOX_TORSO_BOT_Y = -1.05; // bottom of torso

export const HITBOX_LEGS_RADIUS = 0.22;
export const HITBOX_LEGS_TOP_Y = -1.05; // top of legs (= bottom of torso)
export const HITBOX_LEGS_BOT_Y = -1.80; // feet
export const MAX_HP = 100;
export const MAX_ARMOR = 100;
export const ARMOR_ABSORB = 0.5; // armor absorbs 50% of damage
export const ROUND_KILLS_TO_WIN = 30;
export const ROUND_DURATION_MS = 10 * 60 * 1000; // 10 minutes default
export const ROUND_END_DELAY_MS = 8000;
