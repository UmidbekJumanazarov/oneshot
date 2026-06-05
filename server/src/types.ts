import uWS from 'uWebSockets.js';
import { Vec3, MovementInput } from 'shared';

/** Per-WebSocket user data attached to uWS connections. */
export interface PlayerData {
  id?: string;
  roomId?: string;
  /** Remote address recorded in upgrade(); used to decrement the
   *  per-IP connection counter on close. */
  ip?: string;
  token?: string;
  /** Set to true when the client sends PacketType.LeaveRoom (intentional exit).
   *  The close handler checks this to skip the 30s reconnect window. */
  intentionalLeave?: boolean;
  /** Set when server sends ReconnectOffer. Cleared on ReconnectAccept / LeaveRoom. */
  pendingReconnectPlayerId?: string;
  pendingReconnectRoomId?: string;
}

/** All player state (humans + bots) tracked on the server. */
export interface Player {
  id: string;
  ws: uWS.WebSocket<PlayerData> | null;
  isBot: boolean;
  position: Vec3;
  rotationY: number;
  hp: number;
  armor: number;
  team: number;
  kills: number;
  deaths: number;
  username: string;
  velocityY: number;
  grounded: boolean;
  lastSeq: number;
  lastPingTime: number;
  lastShootTime: number;
  packetCount: number;
  packetResetTime: number;
  spawnProtectedUntil: number;
  lastDamageTime: number;
  currentStreak: number;
  lastKillTime: number;
  multiKillCount: number;
  input: MovementInput;
  skin: string;
  avatar?: string;
  // Anti-cheat tracking
  shotsFired: number;
  shotsHit: number;
  headshotsHit: number;
  lastRotationY: number;
  lastRotationAt: number;
  aimSnapCount: number;
  lastCheatLogAt: number;
  cheatFlagCount: number;
  // Ammo (server-side)
  ammo: number;
  reloadingUntil: number;
  // Token for authentication & reconnection matching
  token?: string;
  reconnectTimeout?: any;
  wins: number;
  losses: number;
  sessionCoins: number;
  // Bot AI state reference
  botState?: any;
  // Country code for flag rendering
  country?: string;
  // Damage contributors for assists tracking (shooterId -> damageAmount)
  damageContributors?: Record<string, number>;
  // Assists count
  assists: number;
  // Last time a GameState was sent (used for adaptive tick rate)
  stateThrottleMs?: number;
}

export function isPlayerAuthorized(player: Player): boolean {
  if (!player.token) return false;
  if (player.token.startsWith('guest_')) return false;
  return true;
}

/** Health / mega pickup runtime state. */
export interface PickupRuntime {
  id: string;
  type: 'health' | 'mega';
  pos: Vec3;
  active: boolean;
  respawnAt: number;
}

/** Snapshot of all player positions for lag compensation. */
export interface PositionSnapshot {
  time: number;
  positions: Map<string, Vec3>;
}

export const PICKUP_DEFAULTS = {
  health: { amount: 35, respawnMs: 15000, radius: 1.5 },
  mega: { amount: 100, respawnMs: 30000, radius: 1.5 },
};
export const MAX_HP_MEGA = 150;
export const SPAWN_PROTECTION_MS = 2000;

export function round2(n: number): number { return Math.round(n * 100) / 100; }
export function round3(n: number): number { return Math.round(n * 1000) / 1000; }
