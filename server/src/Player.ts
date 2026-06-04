import uWS from 'uWebSockets.js';
import { Vec3, MAX_HP, MAX_ARMOR, WEAPONS, getTeamWeapon, SPECTATOR_TEAM } from 'shared';
import { type Player, type PlayerData, SPAWN_PROTECTION_MS } from './types.js';

/** Creates a fresh Player struct with default values.
 *  team === -1 (SPECTATOR_TEAM) creates a spectator: no HP, no armor,
 *  positioned at the given spawn point, no respawn timer when "killed"
 *  (they aren't damageable in the first place). */
export function createPlayer(opts: {
  id: string;
  username: string;
  team: number;
  spawn: Vec3;
  ws: uWS.WebSocket<PlayerData> | null;
  isBot: boolean;
  avatar?: string;
}): Player {
  const now = Date.now();
  const isSpectator = opts.team === SPECTATOR_TEAM;
  return {
    id: opts.id,
    ws: opts.ws,
    isBot: opts.isBot,
    avatar: opts.avatar,
    position: opts.spawn,
    rotationY: 0,
    hp: isSpectator ? 0 : MAX_HP,
    armor: isSpectator ? 0 : MAX_ARMOR,
    team: opts.team,
    kills: 0, deaths: 0, assists: 0,
    wins: 0,
    losses: 0,
    sessionCoins: 0,
    username: opts.username,
    velocityY: 0,
    grounded: true,
    lastSeq: 0,
    lastPingTime: opts.isBot ? 0 : 50,
    lastShootTime: 0,
    packetCount: 0,
    packetResetTime: now,
    spawnProtectedUntil: now + SPAWN_PROTECTION_MS,
    lastDamageTime: 0,
    currentStreak: 0,
    lastKillTime: 0,
    multiKillCount: 0,
    input: { forward: false, backward: false, left: false, right: false, jump: false, sprint: false, crouch: false },
    skin: 'default',
    shotsFired: 0, shotsHit: 0, headshotsHit: 0,
    lastRotationY: 0, lastRotationAt: 0, aimSnapCount: 0, lastCheatLogAt: 0,
    cheatFlagCount: 0,
    ammo: isSpectator ? 0 : WEAPONS[getTeamWeapon(opts.team)].magazineSize,
    reloadingUntil: 0,
    country: 'uz',
  };
}
