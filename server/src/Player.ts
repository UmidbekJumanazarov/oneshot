import uWS from 'uWebSockets.js';
import { Vec3, MAX_HP, MAX_ARMOR, WEAPONS, getTeamWeapon } from 'shared';
import { type Player, type PlayerData, SPAWN_PROTECTION_MS } from './types.js';

/** Creates a fresh Player struct with default values. */
export function createPlayer(opts: {
  id: string;
  username: string;
  team: number;
  spawn: Vec3;
  ws: uWS.WebSocket<PlayerData> | null;
  isBot: boolean;
}): Player {
  const now = Date.now();
  return {
    id: opts.id,
    ws: opts.ws,
    isBot: opts.isBot,
    position: opts.spawn,
    rotationY: 0,
    hp: MAX_HP,
    armor: MAX_ARMOR,
    team: opts.team,
    kills: 0, deaths: 0,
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
    ammo: WEAPONS[getTeamWeapon(opts.team)].magazineSize,
    reloadingUntil: 0,
  };
}
