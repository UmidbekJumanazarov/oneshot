import uWS from 'uWebSockets.js';
import { encode } from '@msgpack/msgpack';
import {
  PacketType, GameStatePacket, PlayerJoinedPacket,
  HitConfirmPacket, PlayerDiedPacket, PlayerSpawnedPacket,
  PlayerInputPacket, ShootPacket, MapData,
  Vec3, TICK_MS, MAX_HP, MAX_ARMOR, ARMOR_ABSORB, WEAPONS,
  ROUND_KILLS_TO_WIN, ROUND_DURATION_MS, ROUND_END_DELAY_MS,
  loadBoxes, raycastWalls, rayVsPlayerHitbox, AABB,
  PLAYER_HEIGHT, PLAYER_RADIUS,
  simulateMovement, validateInput, MovementInput,
} from 'shared';
import { readFileSync } from 'fs';
import { BotState, newBotState, pickBotName, updateBot } from './Bot.js';

export interface PlayerData { id?: string; roomId?: string; }

const MAPS = ['test_map', 'dustfield', 'bunker', 'fy_iceworld'];

// Pre-load all map data once at startup
const MAP_DATA_CACHE = new Map<string, MapData>();
for (const m of MAPS) {
  MAP_DATA_CACHE.set(m, JSON.parse(readFileSync(new URL(`../../maps/${m}.json`, import.meta.url), 'utf-8')) as MapData);
}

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
}

interface PickupRuntime {
  id: string;
  type: 'health' | 'mega';
  pos: Vec3;
  active: boolean;
  respawnAt: number;
}

interface PositionSnapshot {
  time: number;
  positions: Map<string, Vec3>;
}

const PICKUP_DEFAULTS = {
  health: { amount: 35, respawnMs: 15000, radius: 1.5 },
  mega: { amount: 100, respawnMs: 30000, radius: 1.5 },
};
const MAX_HP_MEGA = 150;
const SPAWN_PROTECTION_MS = 2000;

function round2(n: number): number { return Math.round(n * 100) / 100; }
function round3(n: number): number { return Math.round(n * 1000) / 1000; }

export class Room {
  public players = new Map<string, Player>();
  public mapName: string;
  public maxPlayers = 10;
  private mapData: MapData;
  private mapBoxes: AABB[];
  private pickups: PickupRuntime[] = [];
  private lastPickupChange = false;
  private positionHistory: PositionSnapshot[] = [];
  // Per-team LoS cache: key = `${team}_${enemyId}`, TTL 100ms
  private losCache = new Map<string, { visible: boolean; until: number }>();
  private firstBloodClaimed = false;
  private roundEndsAt: number = Date.now() + ROUND_DURATION_MS;
  private roundDurationMs: number = ROUND_DURATION_MS;
  private botStates = new Map<string, BotState>();
  private targetBotCount: number;
  private readonly MAX_HISTORY_MS = 600;
  private tickInterval: NodeJS.Timeout;
  private respawnTimers = new Set<NodeJS.Timeout>();
  private roundEndTimer: NodeJS.Timeout | null = null;
  private roundActive = true;
  private nextPlayerId = 1;
  private destroyed = false;

  constructor(public id: string, public name: string, mapName: string, botCount: number = 0, durationMs: number = ROUND_DURATION_MS) {
    this.mapName = mapName;
    this.targetBotCount = botCount;
    this.roundDurationMs = durationMs;
    this.roundEndsAt = Date.now() + durationMs;
    this.mapData = MAP_DATA_CACHE.get(mapName)!;
    this.mapBoxes = loadBoxes(this.mapData);
    this.loadPickups();
    this.tickInterval = setInterval(() => this.tick(), TICK_MS);
    // Bots are NOT spawned until a human joins (saves CPU on idle rooms)
  }

  destroy(): void {
    this.destroyed = true;
    clearInterval(this.tickInterval);
    if (this.roundEndTimer) clearTimeout(this.roundEndTimer);
    for (const t of this.respawnTimers) clearTimeout(t);
    this.respawnTimers.clear();
  }

  private addBot(): void {
    const usedNames = new Set<string>();
    for (const p of this.players.values()) usedNames.add(p.username.replace(/_bot$/, ''));
    const username = pickBotName(usedNames);
    const id = 'bot_' + this.nextPlayerId++;
    const team = this.assignTeam();
    const spawn = this.randomSpawn(team);
    const bot: Player = {
      id, ws: null, isBot: true, position: spawn, rotationY: 0, hp: MAX_HP, armor: MAX_ARMOR, team,
      kills: 0, deaths: 0, username,
      velocityY: 0, grounded: true, lastSeq: 0, lastPingTime: 0,
      lastShootTime: 0, packetCount: 0, packetResetTime: Date.now(),
      spawnProtectedUntil: Date.now() + SPAWN_PROTECTION_MS,
      lastDamageTime: 0,
      currentStreak: 0,
      lastKillTime: 0,
      multiKillCount: 0,
      input: { forward: false, backward: false, left: false, right: false, jump: false, sprint: false, crouch: false },
      shotsFired: 0, shotsHit: 0, headshotsHit: 0,
      lastRotationY: 0, lastRotationAt: 0, aimSnapCount: 0, lastCheatLogAt: 0,
      cheatFlagCount: 0,
      ammo: WEAPONS.rifle.magazineSize, reloadingUntil: 0,
    };
    this.players.set(id, bot);
    this.botStates.set(id, newBotState());

    const joinPacket: PlayerJoinedPacket = {
      type: PacketType.PlayerJoined,
      player: { id, position: spawn, rotationY: 0, hp: MAX_HP, team, anim: 'idle', kills: 0, deaths: 0, username },
      mapName: this.mapName,
    };
    for (const p of this.players.values()) {
      if (p.ws && p.id !== id) this.send(p.ws, joinPacket);
    }
    console.log(`[Room ${this.id}] Bot ${id} (${username}) joined team ${team}`);
  }

  private removeBot(): void {
    // Remove a bot from the LARGER team to maintain balance
    let blue = 0, red = 0;
    for (const p of this.players.values()) {
      if (p.team === 0) blue++; else red++;
    }
    const removeFromTeam = blue >= red ? 0 : 1;
    for (const p of this.players.values()) {
      if (p.isBot && p.team === removeFromTeam) {
        this.players.delete(p.id);
        this.botStates.delete(p.id);
        this.broadcast({ type: PacketType.PlayerLeft, id: p.id });
        return;
      }
    }
    // Fallback: remove any bot
    for (const p of this.players.values()) {
      if (p.isBot) {
        this.players.delete(p.id);
        this.botStates.delete(p.id);
        this.broadcast({ type: PacketType.PlayerLeft, id: p.id });
        return;
      }
    }
  }

  /** Adjust bot count to maintain target population. */
  private rebalanceBots(): void {
    const humans = Array.from(this.players.values()).filter(p => !p.isBot).length;
    const bots = this.players.size - humans;
    // No humans → no bots (rooms are silent until someone joins).
    // Else: total active = targetBotCount. Each human replaces one bot.
    const desiredBots = humans === 0
      ? 0
      : Math.max(0, Math.min(this.targetBotCount - humans, this.maxPlayers - humans));
    if (bots < desiredBots) {
      for (let i = 0; i < desiredBots - bots; i++) this.addBot();
    } else if (bots > desiredBots) {
      for (let i = 0; i < bots - desiredBots; i++) this.removeBot();
    }
  }

  private loadPickups(): void {
    this.pickups = (this.mapData.pickups || []).map(p => ({
      id: p.id,
      type: p.type,
      pos: { x: p.pos[0], y: p.pos[1], z: p.pos[2] },
      active: true,
      respawnAt: 0,
    }));
  }

  private getArenaHalf(): number {
    const ground = this.mapData.objects.find(o => o.type === 'ground');
    if (ground?.size && ground.size.length >= 2) {
      return Math.min(ground.size[0], ground.size[1]) / 2;
    }
    return 20;
  }

  randomSpawn(team: number = 0): Vec3 {
    const teamKey = team === 0 ? 'blue' : 'red';
    const spawns = this.mapData.spawnPoints[teamKey] || this.mapData.spawnPoints.blue || [[0, 1, 0]];
    const sp = spawns[Math.floor(Math.random() * spawns.length)];
    return { x: sp[0], y: sp[1], z: sp[2] };
  }

  assignTeam(): number {
    let blue = 0, red = 0;
    for (const p of this.players.values()) {
      if (p.team === 0) blue++; else red++;
    }
    return blue <= red ? 0 : 1;
  }

  send(ws: uWS.WebSocket<PlayerData>, data: object): void {
    try { ws.send(JSON.stringify(data), false); } catch {}
  }

  broadcast(data: object): void {
    const msg = JSON.stringify(data);
    for (const p of this.players.values()) {
      if (!p.ws) continue;
      try { p.ws.send(msg, false); } catch {}
    }
  }

  broadcastBinary(data: object): void {
    const buf = encode(data);
    for (const p of this.players.values()) {
      if (!p.ws) continue;
      try { p.ws.send(buf, true); } catch {}
    }
  }

  addPlayer(ws: uWS.WebSocket<PlayerData>, username: string): Player {
    const id = String(this.nextPlayerId++);
    ws.getUserData().id = id;
    ws.getUserData().roomId = this.id;

    const team = this.assignTeam();
    const spawn = this.randomSpawn(team);
    const player: Player = {
      id, ws, isBot: false, position: spawn, rotationY: 0, hp: MAX_HP, armor: MAX_ARMOR, team,
      kills: 0, deaths: 0, username,
      velocityY: 0, grounded: true, lastSeq: 0, lastPingTime: 50,
      lastShootTime: 0, packetCount: 0, packetResetTime: Date.now(),
      spawnProtectedUntil: Date.now() + SPAWN_PROTECTION_MS,
      lastDamageTime: 0,
      currentStreak: 0,
      lastKillTime: 0,
      multiKillCount: 0,
      input: { forward: false, backward: false, left: false, right: false, jump: false, sprint: false, crouch: false },
      shotsFired: 0, shotsHit: 0, headshotsHit: 0,
      lastRotationY: 0, lastRotationAt: 0, aimSnapCount: 0, lastCheatLogAt: 0,
      cheatFlagCount: 0,
      ammo: WEAPONS.rifle.magazineSize, reloadingUntil: 0,
    };
    this.players.set(id, player);

    const joinPacket: PlayerJoinedPacket = {
      type: PacketType.PlayerJoined,
      player: { id, position: spawn, rotationY: 0, hp: MAX_HP, team, anim: 'idle', kills: 0, deaths: 0, username },
      mapName: this.mapName,
    };
    this.send(ws, joinPacket);

    for (const p of this.players.values()) {
      if (p.id !== id && p.ws) this.send(p.ws, joinPacket);
    }
    console.log(`[Room ${this.id}] Player ${id} (${username}) joined (${this.players.size}/${this.maxPlayers})`);
    // If the room had no humans before, this player effectively starts a fresh match.
    // Reset round timer so they don't join a round about to end.
    const humansBefore = Array.from(this.players.values()).filter(p => !p.isBot && p.id !== id).length;
    if (humansBefore === 0) {
      this.roundEndsAt = Date.now() + this.roundDurationMs;
      this.roundActive = true;
      this.firstBloodClaimed = false;
      // Reset everyone's scores
      for (const p of this.players.values()) {
        p.kills = 0;
        p.deaths = 0;
      }
    }
    this.rebalanceBots();
    return player;
  }

  removePlayer(id: string): void {
    if (!this.players.has(id)) return;
    this.players.delete(id);
    this.botStates.delete(id);
    this.broadcast({ type: PacketType.PlayerLeft, id });
    console.log(`[Room ${this.id}] Player ${id} left (${this.players.size}/${this.maxPlayers})`);
    this.rebalanceBots();
  }

  handleInput(player: Player, packet: PlayerInputPacket): void {
    // Dead players can't move
    if (player.hp <= 0) {
      player.input = { forward: false, backward: false, left: false, right: false, jump: false, sprint: false, crouch: false };
      return;
    }
    const input = validateInput(packet);
    if (!input) return;
    player.input = input;
    if (typeof packet.rotationY === 'number' && isFinite(packet.rotationY)) {
      // Aim snap detection: humans can't rotate >15 rad/s reliably (~860°/sec)
      const now = Date.now();
      if (player.lastRotationAt > 0) {
        const dt = (now - player.lastRotationAt) / 1000;
        if (dt > 0 && dt < 0.5) {
          let dy = packet.rotationY - player.lastRotationY;
          // Normalize to shortest angular distance
          while (dy > Math.PI) dy -= Math.PI * 2;
          while (dy < -Math.PI) dy += Math.PI * 2;
          const angularSpeed = Math.abs(dy) / dt;
          if (angularSpeed > 25) {  // 25 rad/sec = ~1430°/s = inhuman
            player.aimSnapCount++;
            this.checkCheatStats(player);
          }
        }
      }
      player.lastRotationY = packet.rotationY;
      player.lastRotationAt = now;
      player.rotationY = packet.rotationY;
    }
    if (typeof packet.seq === 'number' && isFinite(packet.seq)) {
      player.lastSeq = packet.seq;
    }
  }

  handleReload(player: Player): void {
    if (player.hp <= 0) return;
    if (player.reloadingUntil > Date.now()) return;
    if (player.ammo >= WEAPONS.rifle.magazineSize) return;
    player.reloadingUntil = Date.now() + WEAPONS.rifle.reloadTimeMs;
  }

  handleShoot(shooter: Player, packet: ShootPacket): void {
    if (shooter.hp <= 0) return;
    const now = Date.now();
    // Reloading? Reject.
    if (shooter.reloadingUntil > now) return;
    // Out of ammo? Auto-reload trigger.
    if (shooter.ammo <= 0) {
      shooter.reloadingUntil = now + WEAPONS.rifle.reloadTimeMs;
      return;
    }
    const minInterval = 1000 / WEAPONS.rifle.fireRate - 10;
    if (now - shooter.lastShootTime < minInterval) return;
    shooter.lastShootTime = now;
    shooter.shotsFired++;
    shooter.ammo--;
    // Auto-reload when empty
    if (shooter.ammo <= 0) {
      shooter.reloadingUntil = now + WEAPONS.rifle.reloadTimeMs;
    }

    // Broadcast shot event so other players hear spatial audio
    this.broadcast({
      type: PacketType.ShotFired,
      shooterId: shooter.id,
      pos: { x: shooter.position.x, y: shooter.position.y, z: shooter.position.z },
    });

    const d = packet.direction;
    if (!d || !isFinite(d.x) || !isFinite(d.y) || !isFinite(d.z)) return;
    const dLen = Math.sqrt(d.x * d.x + d.y * d.y + d.z * d.z);
    if (dLen < 0.9 || dLen > 1.1) return;

    // YAW CONSISTENCY CHECK - prevent silent aim / aimbot.
    // The shoot direction must match the player's facing yaw within tolerance.
    // Pitch (vertical) is unconstrained - only horizontal alignment is checked.
    const dHorizLen = Math.sqrt(d.x * d.x + d.z * d.z);
    if (dHorizLen > 0.01) {
      const dxNorm = d.x / dHorizLen;
      const dzNorm = d.z / dHorizLen;
      const expectedX = Math.sin(shooter.rotationY);
      const expectedZ = Math.cos(shooter.rotationY);
      const dot = dxNorm * expectedX + dzNorm * expectedZ;
      // cos(15°) ≈ 0.966. Tolerance allows for slight network jitter / micro-movement.
      // For bots: skip check (bots have valid aim by construction)
      if (!shooter.isBot && dot < 0.866) {  // 30° tolerance (a bit lenient for human reflex)
        shooter.aimSnapCount++;
        this.checkCheatStats(shooter);
        return;  // reject shot
      }
    }

    const o = packet.origin;
    if (!o || !isFinite(o.x) || !isFinite(o.y) || !isFinite(o.z)) return;
    const validDir = { x: d.x / dLen, y: d.y / dLen, z: d.z / dLen };
    // Always use server-authoritative eye position (head top - 0.1m = eye level).
    // Client origin is unreliable due to interpolation lag and can differ from
    // server position by up to 0.5m, causing rays to miss or hit wrong targets.
    const validOrigin = {
      x: shooter.position.x,
      y: shooter.position.y - 0.1, // eye level
      z: shooter.position.z,
    };

    // Server-authoritative hit detection — ignore client's claimed target/bodyPart.
    // Find first player hit by ray, then determine body part by Y intersection.
    this.serverRaycastHit(shooter, validOrigin, validDir);
  }

  private getRewoundPosition(playerId: string, atTime: number): Vec3 | null {
    if (this.positionHistory.length === 0) return null;
    // Clamp to history bounds
    if (atTime <= this.positionHistory[0].time) {
      return this.positionHistory[0].positions.get(playerId) || null;
    }
    if (atTime >= this.positionHistory[this.positionHistory.length - 1].time) {
      return null; // current state - use live position
    }
    // Find two snapshots bracketing the target time
    for (let i = 0; i < this.positionHistory.length - 1; i++) {
      const s1 = this.positionHistory[i];
      const s2 = this.positionHistory[i + 1];
      if (atTime >= s1.time && atTime <= s2.time) {
        const p1 = s1.positions.get(playerId);
        const p2 = s2.positions.get(playerId);
        if (!p1 || !p2) return p1 || p2 || null;
        const t = (atTime - s1.time) / (s2.time - s1.time);
        return {
          x: p1.x + (p2.x - p1.x) * t,
          y: p1.y + (p2.y - p1.y) * t,
          z: p1.z + (p2.z - p1.z) * t,
        };
      }
    }
    return null;
  }

  private serverRaycastHit(shooter: Player, origin: Vec3, direction: Vec3): void {
    const weapon = WEAPONS.rifle;
    const maxRange = weapon.range;

    // Lag compensation: rewind by half RTT (network latency from server to
    // client). No interpolation buffer because client now snaps mesh directly.
    const halfRtt = shooter.lastPingTime / 2;
    const compensateMs = Math.min(halfRtt, 200);
    const rewindTime = Date.now() - compensateMs;

    const wallDist = raycastWalls(origin, direction, maxRange, this.mapBoxes);
    const effectiveRange = Math.min(maxRange, wallDist);

    let bestTarget: Player | null = null;
    let bestDist = Infinity;
    let bestBodyPart: 'head' | 'torso' | 'legs' = 'torso';
    let bestHitX = 0, bestHitY = 0, bestHitZ = 0;

    for (const target of this.players.values()) {
      if (target.id === shooter.id || target.hp <= 0) continue;
      if (target.team === shooter.team) continue;
      if (Date.now() < target.spawnProtectedUntil) continue;

      // Use rewound position if available (lag compensation)
      const rewoundPos = this.getRewoundPosition(target.id, rewindTime);
      const targetPos = rewoundPos || target.position;

      // Multi-segment hit detection: head sphere + torso capsule + legs capsule
      // (replaces the old single-capsule check which gave false positives
      //  outside the visible body silhouette).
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
      // CS-style multipliers - clear difference between zones:
      // head x4 (one-shot at 22 base = 88), torso x1 (22), legs x0.5 (11)
      const multiplier = bestBodyPart === 'head' ? 4.0 : bestBodyPart === 'torso' ? 1.0 : 0.5;
      this.applyDamage(shooter, bestTarget, multiplier, bestBodyPart, bestHitX, bestHitY, bestHitZ);
    }
  }

  private getAnim(p: Player): string {
    if (p.hp <= 0) return 'die';
    if (!p.grounded) return 'Jump';
    const { input } = p;
    const vx = (p as any).velocityX ?? 0;
    const vz = (p as any).velocityZ ?? 0;
    const speedSq = vx * vx + vz * vz;
    const moving = speedSq > 0.5;
    const shooting = Date.now() - p.lastShootTime < 300;

    if (input.crouch && moving) return 'crouch-walk';
    if (input.crouch) return 'crouch';
    if (!moving) {
      // Standing still
      return shooting ? 'holding-both-shoot' : 'holding-both';
    }

    // Moving - directional anim wins over shoot anim
    const sin = Math.sin(p.rotationY);
    const cos = Math.cos(p.rotationY);
    const speed = Math.sqrt(speedSq);
    const localFwd = (vx * sin + vz * cos) / speed;
    const localRight = (vx * cos - vz * sin) / speed;

    if (Math.abs(localFwd) >= Math.abs(localRight)) {
      return localFwd >= 0 ? 'run_forward' : 'run_backward';
    } else {
      return localRight >= 0 ? 'run_right' : 'run_left';
    }
  }

  private getTeamScores(): { blue: number; red: number } {
    let blue = 0, red = 0;
    for (const p of this.players.values()) {
      if (p.team === 0) blue += p.kills; else red += p.kills;
    }
    return { blue, red };
  }

  private checkRoundEnd(): void {
    if (!this.roundActive) return;
    const { blue, red } = this.getTeamScores();
    // Round ends when timer expires (not by kill count)
    if (Date.now() >= this.roundEndsAt) {
      this.roundActive = false;
      // Tie defaults to blue (0); change behavior if needed
      const winnerTeam = blue >= red ? 0 : 1;

      // Build top players sorted by kills then by least deaths
      const allPlayers = Array.from(this.players.values()).sort((a, b) => {
        if (b.kills !== a.kills) return b.kills - a.kills;
        return a.deaths - b.deaths;
      });
      const topPlayers = allPlayers.slice(0, 5).map(p => ({
        id: p.id, username: p.username, team: p.team, kills: p.kills, deaths: p.deaths,
      }));
      const mvpId = allPlayers[0]?.id;

      this.broadcast({
        type: PacketType.RoundEnd,
        winnerTeam,
        blueScore: blue,
        redScore: red,
        topPlayers,
        mvpId,
      });

      this.roundEndTimer = setTimeout(() => {
        this.roundEndTimer = null;
        if (this.destroyed || this.players.size === 0) return;

        // Stay on same map - just reset pickups
        this.loadPickups();

        const now = Date.now();
        for (const p of this.players.values()) {
          p.kills = 0;
          p.deaths = 0;
          p.hp = MAX_HP;
          p.armor = MAX_ARMOR;
          p.position = this.randomSpawn(p.team);
          p.spawnProtectedUntil = now + SPAWN_PROTECTION_MS;
          p.currentStreak = 0;
          p.multiKillCount = 0;
          p.lastKillTime = 0;
          p.ammo = WEAPONS.rifle.magazineSize;
          p.reloadingUntil = 0;
        }
        this.firstBloodClaimed = false;
        this.roundEndsAt = Date.now() + this.roundDurationMs;
        this.roundActive = true;
        this.broadcast({ type: PacketType.RoundStart, mapName: this.mapName });
      }, ROUND_END_DELAY_MS);
    }
  }

  private applyDamage(
    shooter: Player,
    target: Player,
    multiplier: number,
    bodyPart: 'head' | 'torso' | 'legs' = 'torso',
    hitX = target.position.x,
    hitY = target.position.y - 0.5,
    hitZ = target.position.z,
  ): void {
    const weapon = WEAPONS.rifle;
    const rawDmg = weapon.damage * multiplier;

    // CS-style armor: absorbs ARMOR_ABSORB% of damage if armor remains.
    // Armor itself takes (1 - ARMOR_ABSORB) of the damage as wear.
    let hpDmg = rawDmg;
    let armorDmg = 0;
    if (target.armor > 0) {
      hpDmg = rawDmg * (1 - ARMOR_ABSORB);
      armorDmg = Math.min(target.armor, rawDmg * (1 - ARMOR_ABSORB));
      target.armor = Math.max(0, target.armor - armorDmg);
    }
    const dmg = Math.round(hpDmg);
    target.hp = Math.max(0, target.hp - dmg);
    target.lastDamageTime = Date.now();
    shooter.shotsHit++;
    if (bodyPart === 'head') shooter.headshotsHit++;
    this.checkCheatStats(shooter);

    if (shooter.ws) this.send(shooter.ws, {
      type: PacketType.HitConfirm,
      targetId: target.id,
      damage: dmg,
      targetHp: target.hp,
      bodyPart,
      hitX, hitY, hitZ,
    } as HitConfirmPacket);
    if (target.ws) this.send(target.ws, { type: PacketType.Damaged, fromX: shooter.position.x, fromZ: shooter.position.z, damage: dmg });

    if (target.hp <= 0) {
      target.deaths++;
      shooter.kills++;
      target.currentStreak = 0;
      target.multiKillCount = 0;

      const now = Date.now();
      // Multi-kill detection: kills within 4s window
      if (now - shooter.lastKillTime < 4000) {
        shooter.multiKillCount++;
      } else {
        shooter.multiKillCount = 1;
      }
      shooter.lastKillTime = now;
      shooter.currentStreak++;

      this.broadcastStreaks(shooter, multiplier === 4.0);
      this.broadcast({ type: PacketType.PlayerDied, id: target.id, killerId: shooter.id } as PlayerDiedPacket);

      const targetId = target.id;
      const respawnTimer = setTimeout(() => {
        this.respawnTimers.delete(respawnTimer);
        if (this.destroyed) return;
        const t = this.players.get(targetId);
        if (!t) return;
        t.hp = MAX_HP;
        t.armor = MAX_ARMOR;
        t.position = this.randomSpawn(t.team);
        t.spawnProtectedUntil = Date.now() + SPAWN_PROTECTION_MS;
        t.ammo = WEAPONS.rifle.magazineSize;
        t.reloadingUntil = 0;
        this.broadcast({
          type: PacketType.PlayerSpawned,
          player: { id: t.id, position: t.position, rotationY: t.rotationY, hp: t.hp, team: t.team, anim: 'idle', kills: t.kills, deaths: t.deaths, username: t.username },
        } as PlayerSpawnedPacket);
      }, 3000);
      this.respawnTimers.add(respawnTimer);
    }
  }

  private broadcastStreaks(shooter: Player, isHeadshot: boolean): void {
    // First blood
    if (!this.firstBloodClaimed) {
      this.firstBloodClaimed = true;
      this.emitStreak(shooter, 'first_blood');
    }
    // Headshot
    if (isHeadshot) {
      this.emitStreak(shooter, 'headshot');
    }
    // Multi-kill (within 4s)
    if (shooter.multiKillCount === 2) this.emitStreak(shooter, 'double_kill');
    else if (shooter.multiKillCount === 3) this.emitStreak(shooter, 'triple_kill');
    else if (shooter.multiKillCount >= 4) this.emitStreak(shooter, 'multi_kill');
    // Streak (consecutive without dying)
    if (shooter.currentStreak === 5) this.emitStreak(shooter, 'killing_spree');
    else if (shooter.currentStreak === 8) this.emitStreak(shooter, 'unstoppable');
    else if (shooter.currentStreak >= 12 && shooter.currentStreak % 3 === 0) this.emitStreak(shooter, 'godlike');
  }

  private emitStreak(player: Player, kind: 'double_kill' | 'triple_kill' | 'multi_kill' | 'killing_spree' | 'unstoppable' | 'godlike' | 'headshot' | 'first_blood'): void {
    this.broadcast({
      type: PacketType.Streak,
      playerId: player.id,
      username: player.username,
      kind,
    });
  }

  /**
   * Anti-cheat heuristic check. Logs warnings, doesn't ban (humans get false positives).
   * Real action would be: kick after N flags, or shadow-ban (mark for review).
   */
  private checkCheatStats(player: Player): void {
    if (player.isBot) return;
    const now = Date.now();
    if (now - player.lastCheatLogAt < 30000) return;  // throttle: 1 log per 30s per player

    const accuracy = player.shotsFired > 0 ? player.shotsHit / player.shotsFired : 0;
    const hsRatio = player.shotsHit > 0 ? player.headshotsHit / player.shotsHit : 0;
    const flags: string[] = [];
    // Need a meaningful sample size first
    if (player.shotsFired >= 50) {
      if (accuracy > 0.85) flags.push(`accuracy=${(accuracy * 100).toFixed(0)}%`);
      if (hsRatio > 0.70 && player.headshotsHit >= 15) flags.push(`HS%=${(hsRatio * 100).toFixed(0)}%`);
    }
    if (player.aimSnapCount >= 10) flags.push(`aim_snaps=${player.aimSnapCount}`);
    if (flags.length > 0) {
      console.warn(`[ANTICHEAT] Room ${this.id} - Player ${player.id} (${player.username}): ${flags.join(', ')} (${player.shotsHit}/${player.shotsFired})`);
      player.lastCheatLogAt = now;
      player.cheatFlagCount++;
      // Auto-kick after 3 flags
      if (player.cheatFlagCount >= 3 && player.ws) {
        console.warn(`[ANTICHEAT] KICKING ${player.username} (${player.id}) - ${player.cheatFlagCount} flags`);
        try {
          player.ws.send(JSON.stringify({ type: 'kicked', reason: 'anti-cheat: suspicious behavior' }), false);
          player.ws.end(1000, 'kicked');
        } catch {}
      }
    }
  }

  private updatePickups(): void {
    const now = Date.now();
    for (const p of this.pickups) {
      if (!p.active && now >= p.respawnAt) p.active = true;
    }
    for (const player of this.players.values()) {
      if (player.hp <= 0) continue;
      for (const pickup of this.pickups) {
        if (!pickup.active) continue;
        const dx = player.position.x - pickup.pos.x;
        const dz = player.position.z - pickup.pos.z;
        const horiz = Math.sqrt(dx * dx + dz * dz);
        const def = PICKUP_DEFAULTS[pickup.type];
        if (horiz > def.radius + 0.5) continue;
        const feetY = player.position.y - 1.8;
        if (pickup.pos.y < feetY - 1 || pickup.pos.y > player.position.y + 1) continue;

        if (pickup.type === 'health') {
          if (player.hp >= MAX_HP) continue;
          player.hp = Math.min(MAX_HP, player.hp + def.amount);
        } else {
          if (player.hp >= MAX_HP_MEGA) continue;
          player.hp = Math.min(MAX_HP_MEGA, player.hp + def.amount);
        }
        pickup.active = false;
        pickup.respawnAt = now + def.respawnMs;
      }
    }
  }

  private tick(): void {
    if (this.destroyed) return;
    const dt = TICK_MS / 1000;
    const now = Date.now();
    const REGEN_DELAY_MS = 5000;
    const REGEN_PER_SEC = 8;

    // Complete reload if timer expired
    for (const player of this.players.values()) {
      if (player.reloadingUntil > 0 && now >= player.reloadingUntil) {
        player.ammo = WEAPONS.rifle.magazineSize;
        player.reloadingUntil = 0;
      }
    }

    // Update bot AI before movement
    for (const player of this.players.values()) {
      if (!player.isBot || player.hp <= 0) continue;
      const state = this.botStates.get(player.id);
      if (!state) continue;
      const aiInput = updateBot(
        player, state,
        this.players.values(),
        this.mapBoxes,
        this.getArenaHalf(),
        dt,
        (bot, dir) => {
          // Bot fires - reuse same code path as humans
          const origin: Vec3 = { x: bot.position.x, y: bot.position.y, z: bot.position.z };
          this.handleShoot(bot, {
            type: PacketType.Shoot,
            origin,
            direction: dir,
          } as ShootPacket);
        }
      );
      // Apply input fields (excluding the type/seq metadata)
      player.input = {
        forward: aiInput.forward,
        backward: aiInput.backward,
        left: aiInput.left,
        right: aiInput.right,
        jump: aiInput.jump,
        sprint: aiInput.sprint,
        crouch: aiInput.crouch,
      };
      player.rotationY = aiInput.rotationY;
    }

    for (const player of this.players.values()) {
      // Dead players don't move (zero input each tick - prevents stuck movement
      // for both humans (handled in handleInput) AND bots (whose AI is skipped when dead)
      if (player.hp <= 0) {
        player.input.forward = false;
        player.input.backward = false;
        player.input.left = false;
        player.input.right = false;
        player.input.jump = false;
        player.input.sprint = false;
        player.input.crouch = false;
      }
      simulateMovement(player, player.input, dt, this.mapBoxes);

      // Boundary clamp: if player escaped the map (fell through floor or
      // clipped past a wall), teleport back to a spawn point.
      const half = this.getArenaHalf();
      if (
        Math.abs(player.position.x) > half + 5 ||
        Math.abs(player.position.z) > half + 5 ||
        player.position.y < -10
      ) {
        const spawn = this.randomSpawn(player.team);
        player.position.x = spawn.x;
        player.position.y = spawn.y;
        player.position.z = spawn.z;
        player.velocityY = 0;
      }

      // HP regen out of combat
      if (player.hp > 0 && player.hp < MAX_HP && now - player.lastDamageTime > REGEN_DELAY_MS) {
        player.hp = Math.min(MAX_HP, player.hp + REGEN_PER_SEC * dt);
      }
    }

    // IMPORTANT: pickup logic BEFORE broadcast so HP changes propagate same tick
    this.updatePickups();
    this.checkRoundEnd();

    // Skip broadcast entirely if no players to receive it
    if (this.players.size === 0) {
      // Still snapshot for late-joiners? No - history is only useful with players.
      return;
    }

    const playersArr = new Array(this.players.size);
    let i = 0;
    for (const p of this.players.values()) {
      // Quantize floats to 2 decimal places - saves significant JSON bytes
      // (e.g. 1.7999999999 → 1.8, position 5.123456 → 5.12)
      playersArr[i++] = {
        id: p.id,
        position: { x: round2(p.position.x), y: round2(p.position.y), z: round2(p.position.z) },
        rotationY: round3(p.rotationY),
        hp: Math.round(p.hp),
        armor: Math.round(p.armor),
        team: p.team,
        anim: this.getAnim(p),
        kills: p.kills,
        deaths: p.deaths,
        username: p.username,
        ping: p.lastPingTime,
        seq: p.lastSeq,
        protected: now < p.spawnProtectedUntil,
      };
    }

    // Only include pickups in state if any are inactive (most of the time all are active)
    const inactivePickups = this.pickups.filter(p => !p.active);

    // Optimized interest management:
    // - Compute visibility PER TEAM (not per viewer): one teammate sees → whole team sees
    // - Cache raycast result for 100ms (player can't move >2m in that time)
    // - Send 1 encoded message per team (max 2 encodes/tick instead of 10)
    const ENEMY_RADIUS = 100;  // covers AK range (120m) and most maps
    const ENEMY_RADIUS_SQ = ENEMY_RADIUS * ENEMY_RADIUS;
    const NEAR_RADIUS_SQ = 900; // <30m always visible (skip LoS raycast - close-mid range)

    // Build list of human viewers per team
    const humansByTeam: Player[][] = [[], []];
    for (const p of this.players.values()) {
      if (!p.ws) continue;  // only humans get state
      humansByTeam[p.team]?.push(p);
    }

    // Compute per-team visible enemy set
    const visibleSets: Set<string>[] = [new Set(), new Set()];
    const teamHasViewers = [humansByTeam[0].length > 0, humansByTeam[1].length > 0];

    for (const enemy of this.players.values()) {
      // For both teams, decide if enemy is visible
      for (let team = 0; team < 2; team++) {
        if (!teamHasViewers[team]) continue;
        if (enemy.team === team) continue;  // not enemy
        // Try cache
        const cacheKey = `${team}_${enemy.id}`;
        const cached = this.losCache.get(cacheKey);
        if (cached && now < cached.until) {
          if (cached.visible) visibleSets[team].add(enemy.id);
          continue;
        }
        // Compute fresh: any teammate within range AND LoS = visible
        let visible = false;
        for (const teammate of humansByTeam[team]) {
          const dx = enemy.position.x - teammate.position.x;
          const dy = enemy.position.y - teammate.position.y;
          const dz = enemy.position.z - teammate.position.z;
          const distSq = dx * dx + dy * dy + dz * dz;
          if (distSq >= ENEMY_RADIUS_SQ) continue;
          if (distSq < NEAR_RADIUS_SQ) { visible = true; break; }
          // LoS raycast - check 3 body points (head, chest, legs)
          // If ANY is visible, mark visible. Reduces false-negatives when
          // enemy is partially behind cover.
          const origin = { x: teammate.position.x, y: teammate.position.y - 0.1, z: teammate.position.z };
          const targetXs = [enemy.position.x, enemy.position.x, enemy.position.x];
          const targetYs = [
            enemy.position.y - 0.2,  // head
            enemy.position.y - 0.9,  // chest
            enemy.position.y - 1.5,  // legs
          ];
          const targetZs = [enemy.position.z, enemy.position.z, enemy.position.z];
          let anyVisible = false;
          for (let i = 0; i < 3; i++) {
            const ddx = targetXs[i] - origin.x;
            const ddy = targetYs[i] - origin.y;
            const ddz = targetZs[i] - origin.z;
            const len = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz);
            if (len < 0.001) { anyVisible = true; break; }
            const dir = { x: ddx / len, y: ddy / len, z: ddz / len };
            const wallDist = raycastWalls(origin, dir, len, this.mapBoxes);
            // Treat hits very close to viewer (< 0.6m) as "own touching box",
            // not a real occluder. This prevents false-occlusion when teammate
            // stands next to a wall/crate.
            const effectiveWall = wallDist < 0.6 ? len : wallDist;
            if (effectiveWall >= len - 1.5) { anyVisible = true; break; }
          }
          if (anyVisible) { visible = true; break; }
        }
        this.losCache.set(cacheKey, { visible, until: now + 50 });
        if (visible) visibleSets[team].add(enemy.id);
      }
    }

    // Build per-team filtered array + encode once per team
    for (let team = 0; team < 2; team++) {
      if (!teamHasViewers[team]) continue;
      const filteredPlayers = playersArr.filter((ps: any) =>
        ps.team === team || visibleSets[team].has(ps.id)
      );
      const teamState: GameStatePacket = {
        type: PacketType.GameState,
        tick: now,
        players: filteredPlayers,
        roundEndsAt: this.roundEndsAt,
      };
      if (inactivePickups.length > 0 || this.lastPickupChange) {
        teamState.pickups = this.pickups.map(p => ({ id: p.id, active: p.active }));
      }
      const buf = encode(teamState);
      for (const viewer of humansByTeam[team]) {
        try { viewer.ws!.send(buf, true); } catch {}
      }
    }
    this.lastPickupChange = inactivePickups.length > 0;

    // Periodic cache cleanup (every ~5s)
    if (this.losCache.size > 100) {
      for (const [k, v] of this.losCache) {
        if (v.until < now) this.losCache.delete(k);
      }
    }

    // Save position snapshot for lag compensation
    const snapshot: PositionSnapshot = { time: now, positions: new Map() };
    for (const p of this.players.values()) {
      snapshot.positions.set(p.id, { x: p.position.x, y: p.position.y, z: p.position.z });
    }
    this.positionHistory.push(snapshot);
    // Keep only recent history
    while (this.positionHistory.length > 0 && now - this.positionHistory[0].time > this.MAX_HISTORY_MS) {
      this.positionHistory.shift();
    }
  }
}
