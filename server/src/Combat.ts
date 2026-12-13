import {
  PacketType, ShootPacket, HitConfirmPacket, PlayerDiedPacket, PlayerSpawnedPacket,
  Vec3, MAX_HP, MAX_ARMOR, ARMOR_ABSORB, WEAPONS, getTeamWeapon,
  raycastWalls, rayVsPlayerHitbox, AABB,
  COIN_REWARD_KILL, COIN_REWARD_HEADSHOT_BONUS,
} from 'shared';
import { type Player, SPAWN_PROTECTION_MS } from './types.js';
import { Anticheat } from './Anticheat.js';
import { LagComp } from './LagComp.js';
import { alertBotsOfSound } from './Bot.js';

/** Context passed to combat functions (decouples from Room class). */
export interface CombatContext {
  id: string;  // room id (for logs)
  players: Map<string, Player>;
  mapBoxes: AABB[];
  lagComp: LagComp;
  destroyed: boolean;
  respawnTimers: Set<NodeJS.Timeout>;
  firstBloodClaimedRef: { value: boolean };
  randomSpawn: (team: number) => Vec3;
  send: (ws: any, data: object) => void;
  broadcast: (data: object) => void;
  broadcastMetadata: (player: Player) => void;
  onPlayerKilled?: (shooter: Player, target: Player) => void;
  /** False during the round-end intermission: no shots, no kills. */
  isCombatActive?: () => boolean;
}

const STREAK_KINDS = ['double_kill','triple_kill','multi_kill','killing_spree','unstoppable','godlike','headshot','first_blood'] as const;
type StreakKind = typeof STREAK_KINDS[number];

export function handleReload(player: Player, players: Map<string, Player>, broadcast: (d: object) => void): void {
  if (player.hp <= 0) return;
  if (player.reloadingUntil > Date.now()) return;
  if (player.ammo >= WEAPONS[getTeamWeapon(player.team)].magazineSize) return;
  player.reloadingUntil = Date.now() + WEAPONS[getTeamWeapon(player.team)].reloadTimeMs;
  broadcast({
    type: PacketType.ReloadStarted,
    playerId: player.id,
    pos: { x: player.position.x, y: player.position.y, z: player.position.z },
  });
  alertBotsOfSound(players.values(), player.id, player.position, 12);
}

export function handleShoot(ctx: CombatContext, shooter: Player, packet: ShootPacket): void {
  if (shooter.hp <= 0) return;
  // Spectators cannot fire (no HP, no body, just observing)
  if (shooter.team === -1) return;
  // Round over: freeze combat until the next RoundStart
  if (ctx.isCombatActive && !ctx.isCombatActive()) return;
  const now = Date.now();
  // Reload checks
  if (shooter.reloadingUntil > now) return;
  if (shooter.ammo <= 0) {
    shooter.reloadingUntil = now + WEAPONS[getTeamWeapon(shooter.team)].reloadTimeMs;
    ctx.broadcast({
      type: PacketType.ReloadStarted, playerId: shooter.id,
      pos: { x: shooter.position.x, y: shooter.position.y, z: shooter.position.z },
    });
    alertBotsOfSound(ctx.players.values(), shooter.id, shooter.position, 12);
    return;
  }
  const minInterval = 1000 / WEAPONS[getTeamWeapon(shooter.team)].fireRate - 10;
  if (now - shooter.lastShootTime < minInterval) return;
  shooter.lastShootTime = now;
  shooter.shotsFired++;
  // Firing ends your own spawn protection: before, a freshly spawned player
  // could shoot for 2 s while being impossible to hit.
  if (shooter.spawnProtectedUntil > now) shooter.spawnProtectedUntil = 0;
  shooter.ammo--;
  if (shooter.ammo <= 0) {
    shooter.reloadingUntil = now + WEAPONS[getTeamWeapon(shooter.team)].reloadTimeMs;
    ctx.broadcast({
      type: PacketType.ReloadStarted, playerId: shooter.id,
      pos: { x: shooter.position.x, y: shooter.position.y, z: shooter.position.z },
    });
    alertBotsOfSound(ctx.players.values(), shooter.id, shooter.position, 12);
  }

  ctx.broadcast({
    type: PacketType.ShotFired, shooterId: shooter.id,
    pos: { x: shooter.position.x, y: shooter.position.y, z: shooter.position.z },
  });
  alertBotsOfSound(ctx.players.values(), shooter.id, shooter.position, 35);

  // Validate direction
  const d = packet.direction;
  if (!d || !isFinite(d.x) || !isFinite(d.y) || !isFinite(d.z)) return;
  const dLen = Math.sqrt(d.x * d.x + d.y * d.y + d.z * d.z);
  if (dLen < 0.9 || dLen > 1.1) return;

  // Yaw consistency anti-cheat (humans only)
  if (!shooter.isBot && !Anticheat.isYawConsistent(shooter.rotationY, d.x, d.z)) {
    shooter.aimSnapCount++;
    Anticheat.checkStats(shooter, ctx.id);
    return;
  }

  const validDir = { x: d.x / dLen, y: d.y / dLen, z: d.z / dLen };
  const validOrigin = {
    x: shooter.position.x,
    y: shooter.position.y - 0.1,
    z: shooter.position.z,
  };
  serverRaycastHit(ctx, shooter, validOrigin, validDir);
}

function serverRaycastHit(ctx: CombatContext, shooter: Player, origin: Vec3, direction: Vec3): void {
  const weapon = WEAPONS[getTeamWeapon(shooter.team)];
  const maxRange = weapon.range;

  // Lag compensation: rewind target positions to match what the shooter saw on their screen.
  // The delay includes the full Round Trip Time (RTT) plus the client-side entity interpolation delay (~100ms).
  const clientInterpolationDelay = 100;
  const compensateMs = Math.min(shooter.lastPingTime + clientInterpolationDelay, 400);
  const rewindTime = Date.now() - compensateMs;

  const wallDist = raycastWalls(origin, direction, maxRange, ctx.mapBoxes);
  const effectiveRange = Math.min(maxRange, wallDist);

  let bestTarget: Player | null = null;
  let bestDist = Infinity;
  let bestBodyPart: 'head' | 'torso' | 'legs' = 'torso';
  let bestHitX = 0, bestHitY = 0, bestHitZ = 0;

  for (const target of ctx.players.values()) {
    if (target.id === shooter.id || target.hp <= 0) continue;
    if (target.team === -1) continue;  // spectators are not targetable
    if (target.team === shooter.team) continue;
    if (Date.now() < target.spawnProtectedUntil) continue;

    const rewoundPos = ctx.lagComp.rewind(target.id, rewindTime);
    const targetPos = rewoundPos || target.position;

    const hit = rayVsPlayerHitbox(
      origin, direction,
      targetPos.x, targetPos.y, targetPos.z,
      effectiveRange,
      target.rotationY,
    );
    if (hit !== null && hit.dist < bestDist) {
      bestDist = hit.dist;
      bestTarget = target;
      bestBodyPart = hit.bodyPart;
      bestHitX = origin.x + direction.x * hit.dist;
      bestHitY = origin.y + direction.y * hit.dist;
      bestHitZ = origin.z + direction.z * hit.dist;
    }
  }

  if (bestTarget) {
    const multiplier = bestBodyPart === 'head' ? 4.0 : bestBodyPart === 'torso' ? 1.0 : 0.5;
    applyDamage(ctx, shooter, bestTarget, multiplier, bestBodyPart, bestHitX, bestHitY, bestHitZ);
  }
}

function applyDamage(
  ctx: CombatContext,
  shooter: Player,
  target: Player,
  multiplier: number,
  bodyPart: 'head' | 'torso' | 'legs' = 'torso',
  hitX = target.position.x,
  hitY = target.position.y - 0.5,
  hitZ = target.position.z,
): void {
  const weapon = WEAPONS[getTeamWeapon(shooter.team)];
  const rawDmg = weapon.damage * multiplier;

  // Armor soaks ARMOR_ABSORB of the hit, but never more than it has left
  // (previously 1 point of armor still halved a full headshot).
  let hpDmg = rawDmg;
  if (target.armor > 0) {
    const absorbed = Math.min(target.armor, rawDmg * ARMOR_ABSORB);
    hpDmg = rawDmg - absorbed;
    target.armor = Math.max(0, target.armor - absorbed);
  }
  const dmg = Math.round(hpDmg);
  target.hp = Math.max(0, target.hp - dmg);
  target.lastDamageTime = Date.now();

  // Track damage contributors for assists
  if (shooter.team !== target.team) {
    target.damageContributors = target.damageContributors || {};
    target.damageContributors[shooter.id] = (target.damageContributors[shooter.id] || 0) + dmg;
  }

  shooter.shotsHit++;
  if (bodyPart === 'head') {
    shooter.headshotsHit++;
  }
  Anticheat.checkStats(shooter, ctx.id);

  if (shooter.ws) ctx.send(shooter.ws, {
    type: PacketType.HitConfirm, targetId: target.id,
    damage: dmg, targetHp: target.hp, bodyPart, hitX, hitY, hitZ,
  } as HitConfirmPacket);
  if (target.ws) ctx.send(target.ws, { type: PacketType.Damaged, fromX: shooter.position.x, fromZ: shooter.position.z, damage: dmg });

  if (target.hp <= 0) {
    // Find assist contributor (dealt >= 40 dmg, excluding the killer)
    let assistId: string | undefined = undefined;
    let maxAssistDmg = 0;
    if (target.damageContributors) {
      for (const [contributorId, damage] of Object.entries(target.damageContributors)) {
        if (contributorId === shooter.id) continue;
        const contributor = ctx.players.get(contributorId);
        if (!contributor || contributor.team === target.team) continue;
        if (damage >= 40 && damage > maxAssistDmg) {
          maxAssistDmg = damage;
          assistId = contributorId;
        }
      }
    }
    target.damageContributors = {};

    target.deaths++;
    ctx.broadcastMetadata(target);
    shooter.kills++;
    ctx.broadcastMetadata(shooter);
    ctx.onPlayerKilled?.(shooter, target);
    if (assistId) {
      const assistant = ctx.players.get(assistId);
      if (assistant) {
        assistant.assists = (assistant.assists || 0) + 1;
        ctx.broadcastMetadata(assistant);
      }
    }

    if (!shooter.isBot) {
      const isHeadshot = multiplier === 4.0;
      const coins = COIN_REWARD_KILL + (isHeadshot ? COIN_REWARD_HEADSHOT_BONUS : 0);
      shooter.sessionCoins += coins;
    }
    target.currentStreak = 0;
    target.multiKillCount = 0;

    const now = Date.now();
    if (now - shooter.lastKillTime < 4000) shooter.multiKillCount++;
    else shooter.multiKillCount = 1;
    shooter.lastKillTime = now;
    shooter.currentStreak++;

    broadcastStreaks(ctx, shooter, multiplier === 4.0);
    ctx.broadcast({
      type: PacketType.PlayerDied,
      id: target.id,
      killerId: shooter.id,
      isHeadshot: multiplier === 4.0,
      assistId: assistId
    } as PlayerDiedPacket);

    const targetId = target.id;
    const respawnTimer = setTimeout(() => {
      ctx.respawnTimers.delete(respawnTimer);
      if (ctx.destroyed) return;
      const t = ctx.players.get(targetId);
      if (!t) return;
      // Already revived by a RoundStart (or moved to spectators) meanwhile:
      // don't teleport them a second time mid-round.
      if (t.hp > 0 || t.team === -1) return;
      t.hp = MAX_HP;
      t.armor = MAX_ARMOR;
      t.position = ctx.randomSpawn(t.team);
      t.velocityY = 0;
      (t as any).velocityX = 0;
      (t as any).velocityZ = 0;
      t.spawnProtectedUntil = Date.now() + SPAWN_PROTECTION_MS;
      t.ammo = WEAPONS[getTeamWeapon(t.team)].magazineSize;
      t.reloadingUntil = 0;
      ctx.broadcast({
        type: PacketType.PlayerSpawned,
        player: { id: t.id, position: t.position, rotationY: t.rotationY, hp: t.hp, team: t.team, anim: 'idle', kills: t.kills, deaths: t.deaths, username: t.username, isBot: t.isBot },
      } as PlayerSpawnedPacket);
    }, 3000);
    ctx.respawnTimers.add(respawnTimer);
  }
}

function broadcastStreaks(ctx: CombatContext, shooter: Player, isHeadshot: boolean): void {
  if (!ctx.firstBloodClaimedRef.value) {
    ctx.firstBloodClaimedRef.value = true;
    emitStreak(ctx, shooter, 'first_blood');
  }
  if (isHeadshot) emitStreak(ctx, shooter, 'headshot');
  if (shooter.multiKillCount === 2) emitStreak(ctx, shooter, 'double_kill');
  else if (shooter.multiKillCount === 3) emitStreak(ctx, shooter, 'triple_kill');
  else if (shooter.multiKillCount >= 4) emitStreak(ctx, shooter, 'multi_kill');
  if (shooter.currentStreak === 5) emitStreak(ctx, shooter, 'killing_spree');
  else if (shooter.currentStreak === 8) emitStreak(ctx, shooter, 'unstoppable');
  else if (shooter.currentStreak >= 12 && shooter.currentStreak % 3 === 0) emitStreak(ctx, shooter, 'godlike');
}

function emitStreak(ctx: CombatContext, player: Player, kind: StreakKind): void {
  ctx.broadcast({
    type: PacketType.Streak,
    playerId: player.id,
    username: player.username,
    kind,
  });
}
