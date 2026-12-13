import uWS from 'uWebSockets.js';
import { encode } from '@msgpack/msgpack';
import {
  PacketType, GameStatePacket, PlayerJoinedPacket,
  PlayerInputPacket, ShootPacket, MapData,
  Vec3, TICK_MS, MAX_HP, MAX_ARMOR, WEAPONS, getTeamWeapon,
  ROUND_DURATION_MS, SPECTATOR_TEAM,
  loadBoxes, AABB, PlayerMetadataPacket,
  simulateMovement, validateInput,
  packPlayerState, CompactPlayerState,
} from 'shared';
import { type Player, type PlayerData, SPAWN_PROTECTION_MS, round2, round3, isPlayerAuthorized } from './types.js';
import { getMapData } from './maps.js';
import { createPlayer } from './Player.js';
import { Anticheat } from './Anticheat.js';
import { LagComp } from './LagComp.js';
import { PickupManager } from './PickupManager.js';
import { BotManager } from './BotManager.js';
import { RoundManager } from './RoundManager.js';
import { CombatContext, handleShoot, handleReload } from './Combat.js';
import { savePlayerStats } from './db.js';

// Re-export for server's main.ts to use
export { MAPS } from './maps.js';
export { getMapsCatalog } from './maps.js';
export type { PlayerData };

const MAX_INPUT_QUEUE = 10;

export class Room {
  public players = new Map<string, Player>();
  public mapName: string;
  public maxPlayers = 10;
  public blueScore = 0;
  public redScore = 0;

  public mapData: MapData;
  private mapBoxes: AABB[];
  private arenaHalf: number = 20;
  private tickInterval: NodeJS.Timeout;
  private respawnTimers = new Set<NodeJS.Timeout>();
  private destroyed = false;
  private nextPlayerIdRef = { value: 1 };
  private lastBroadcastPickup = false;

  // Subsystems
  private lagComp = new LagComp();
  private pickups = new PickupManager();
  private bots: BotManager;
  private rounds: RoundManager;
  private combatCtx: CombatContext;

  constructor(
    public id: string,
    public name: string,
    mapName: string,
    botCount: number = 0,
    durationMs: number = ROUND_DURATION_MS,
    /** When false, HP does not regenerate over time (classic CS feel).
     *  Default true. */
    public hpRegen: boolean = true,
  ) {
    this.mapName = mapName;
    this.mapData = getMapData(mapName)!;
    this.mapBoxes = loadBoxes(this.mapData);
    this.pickups.load(this.mapData);
    
    const ground = this.mapData.objects.find(o => o.type === 'ground');
    if (ground?.size && ground.size.length >= 2) {
      this.arenaHalf = Math.min(ground.size[0], ground.size[1]) / 2;
    }

    this.bots = new BotManager(
      this.id, this.players, botCount, this.maxPlayers, this.nextPlayerIdRef,
      () => this.mapName, this.mapBoxes, () => this.getArenaHalf(),
      () => this.assignTeam(), (team) => this.randomSpawn(team),
      (ws, d) => this.send(ws, d), (d) => this.broadcast(d),
      (bot, dir) => handleShoot(this.combatCtx, bot, {
        type: PacketType.Shoot,
        origin: { x: bot.position.x, y: bot.position.y, z: bot.position.z },
        direction: dir,
      } as ShootPacket),
    );

    this.rounds = new RoundManager(
      this.players, durationMs, () => this.mapName,
      (team) => this.randomSpawn(team),
      (d) => this.broadcast(d),
      () => this.destroyed,
      () => this.pickups.load(this.mapData),
      () => ({ blue: this.blueScore, red: this.redScore }),
      () => { this.blueScore = 0; this.redScore = 0; }
    );

    this.combatCtx = {
      id: this.id, players: this.players, mapBoxes: this.mapBoxes,
      lagComp: this.lagComp, destroyed: false, respawnTimers: this.respawnTimers,
      firstBloodClaimedRef: this.rounds.firstBloodClaimedRef,
      randomSpawn: (t) => this.randomSpawn(t),
      send: (ws, d) => this.send(ws, d), broadcast: (d) => this.broadcast(d),
      broadcastMetadata: (p) => this.broadcastMetadata(p),
      onPlayerKilled: (shooter, target) => {
        if (shooter.team === 0) this.blueScore++;
        else if (shooter.team === 1) this.redScore++;
      },
      isCombatActive: () => this.rounds.active,
    };

    this.tickInterval = setInterval(() => this.tick(), TICK_MS);
  }

  destroy(): void {
    this.destroyed = true;
    this.combatCtx.destroyed = true;
    clearInterval(this.tickInterval);
    this.rounds.destroy();
    for (const t of this.respawnTimers) clearTimeout(t);
    this.respawnTimers.clear();
    
    // Clear any pending player reconnect timeouts to prevent memory leaks and redundant DB calls
    for (const player of this.players.values()) {
      if (player.reconnectTimeout) {
        clearTimeout(player.reconnectTimeout);
        player.reconnectTimeout = undefined;
      }
    }
  }

  // ── Spawn & team helpers ──────────────────────────────────────────

  private getArenaHalf(): number {
    return this.arenaHalf;
  }

  randomSpawn(team: number = 0): Vec3 {
    const teamKey = team === 0 ? 'blue' : 'red';
    const spawns = this.mapData.spawnPoints[teamKey] || this.mapData.spawnPoints.blue || [[0, 1, 0]];
    
    let bestSp = spawns[Math.floor(Math.random() * spawns.length)];
    let bestDist = -1;

    for (let attempts = 0; attempts < 4; attempts++) {
      const candidate = spawns[Math.floor(Math.random() * spawns.length)];
      let closestPlayerDistSq = Infinity;
      
      for (const p of this.players.values()) {
        if (p.hp <= 0 || p.team === -1) continue;
        const dx = p.position.x - candidate[0];
        const dz = p.position.z - candidate[2];
        const distSq = dx * dx + dz * dz;
        if (distSq < closestPlayerDistSq) {
          closestPlayerDistSq = distSq;
        }
      }
      
      if (closestPlayerDistSq > bestDist) {
        bestDist = closestPlayerDistSq;
        bestSp = candidate;
      }
      if (closestPlayerDistSq > 4.0) break;
    }

    const ox = (Math.random() - 0.5) * 0.5;
    const oz = (Math.random() - 0.5) * 0.5;
    return { x: bestSp[0] + ox, y: bestSp[1], z: bestSp[2] + oz };
  }

  /** Spectator spawn: high above the map center, looking around freely. */
  spectatorSpawn(): Vec3 {
    return { x: 0, y: 12, z: 0 };
  }

  assignTeam(): number {
    let blue = 0, red = 0;
    for (const p of this.players.values()) {
      if (p.team === 0) blue++; else if (p.team === 1) red++;
    }
    return blue <= red ? 0 : 1;
  }

  /**
   * Player wants to switch team (or enter spectator). Validates balance,
   * applies team change, respawns, and broadcasts updated state.
   * Returns true if accepted.
   */
  chooseTeam(playerId: string, requestedTeam: number): boolean {
    const player = this.players.get(playerId);
    if (!player || player.isBot) return false;
    if (requestedTeam !== -1 && requestedTeam !== 0 && requestedTeam !== 1) return false;
    if (player.team === requestedTeam) return true;  // already on this team

    // Anti-flood: minimum 500ms between team switches
    const lastSwitchAt = (player as any).lastTeamSwitchAt || 0;
    if (Date.now() - lastSwitchAt < 500) {
      console.log(`[Room ${this.id}] chooseTeam rejected (cooldown): ${player.username} → ${requestedTeam}`);
      return false;
    }
    (player as any).lastTeamSwitchAt = Date.now();

    if (requestedTeam !== SPECTATOR_TEAM) {
      // Capacity check: can't pick a team that's at max human slots.
      // Bots will be auto-rebalanced after, so we ignore them in the count.
      let humanBlue = 0, humanRed = 0;
      for (const p of this.players.values()) {
        if (p.id === playerId || p.isBot) continue;
        if (p.team === 0) humanBlue++; else if (p.team === 1) humanRed++;
      }
      const maxPerTeam = Math.ceil(this.maxPlayers / 2);
      const targetHumanCount = requestedTeam === 0 ? humanBlue : humanRed;
      if (targetHumanCount >= maxPerTeam) {
        console.log(`[Room ${this.id}] chooseTeam rejected (capacity): ${player.username} → ${requestedTeam} (humans on ${requestedTeam}: ${targetHumanCount}/${maxPerTeam})`);
        return false;
      }
    }

    console.log(`[Room ${this.id}] chooseTeam accepted: ${player.username} (team ${player.team} → ${requestedTeam})`);

    // Apply team change
    player.team = requestedTeam;
    player.kills = 0;  // reset score on team swap (CS-style)
    player.deaths = 0;
    player.currentStreak = 0;
    player.multiKillCount = 0;
    this.broadcastMetadata(player);

    if (requestedTeam === SPECTATOR_TEAM) {
      // Becoming spectator: hide body, no HP
      player.hp = 0;
      player.armor = 0;
      player.position = this.spectatorSpawn();
    } else {
      // Becoming an active team member: spawn fresh
      player.hp = MAX_HP;
      player.armor = MAX_ARMOR;
      player.position = this.randomSpawn(requestedTeam);
      player.spawnProtectedUntil = Date.now() + SPAWN_PROTECTION_MS;
      player.ammo = WEAPONS[getTeamWeapon(requestedTeam)].magazineSize;
      player.reloadingUntil = 0;
      // Broadcast spawn so other clients respawn this player visually
      this.broadcast({
        type: PacketType.PlayerSpawned,
        player: {
          id: player.id, position: player.position, rotationY: player.rotationY,
          hp: player.hp, team: player.team, anim: 'idle',
          kills: player.kills, deaths: player.deaths, username: player.username,
          isBot: player.isBot,
        },
      });
    }
    // Re-balance bots after team change
    this.bots.rebalance();
    return true;
  }

  // ── Networking ────────────────────────────────────────────────────

  send(ws: uWS.WebSocket<PlayerData>, data: object): void {
    try { ws.send(JSON.stringify(data), false); } catch {}
  }

  broadcast(data: object): void {
    const packet = data as any;
    const isCritical = packet.type !== PacketType.ShotFired && packet.type !== PacketType.ReloadStarted;
    const msg = JSON.stringify(data);
    for (const p of this.players.values()) {
      if (!p.ws) continue;
      
      // Congestion control: skip non-critical JSON events if client TCP buffer is backed up.
      // Transient events like ShotFired and ReloadStarted can be dropped.
      try {
        if (!isCritical && p.ws.getBufferedAmount() > 0) {
          continue;
        }
        p.ws.send(msg, false);
      } catch {}
    }
  }

  broadcastBinary(data: object): void {
    const buf = encode(data);
    for (const p of this.players.values()) {
      if (!p.ws) continue;
      
      // Congestion control: Adaptive tick rate for bad connections.
      // If ping > 400ms, send GameState at 5Hz (200ms). If > 150ms, 10Hz (100ms).
      // This prevents the OS TCP buffer from bloating to 5000ms+ on slow networks
      // when rooms are full of bots (large GameState payloads).
      if (p.lastPingTime > 150) {
        const throttleLimit = p.lastPingTime > 400 ? 200 : 100;
        const now = Date.now();
        if (p.stateThrottleMs && now - p.stateThrottleMs < throttleLimit) {
          continue;
        }
        p.stateThrottleMs = now;
      }

      // Congestion control: if this client has unsent data in the uWS buffer,
      // skip sending this GameState tick. GameState ticks are delta snapshots;
      // dropping intermediate ticks is much better than queueing them up and
      // causing the client's latency to skyrocket.
      try {
        if (p.ws.getBufferedAmount() > 0) {
          continue;
        }
        p.ws.send(buf, true);
      } catch {}
    }
  }

  // ── Lifecycle ────────────────────────────────────────────────────

  addPlayer(ws: uWS.WebSocket<PlayerData>, username: string, requestedTeam?: number, avatar?: string): Player {
    const id = String(this.nextPlayerIdRef.value++);
    ws.getUserData().id = id;
    ws.getUserData().roomId = this.id;

    // CS 1.6 style: every new player joins as SPECTATOR (-1). They pick a
    // real team via the ChooseTeam packet (auto-shown on first connect or
    // via M key in-game). requestedTeam from JoinRoom is ignored — kept
    // in the signature for backward compat with older clients but no
    // longer used to assign team.
    const team = SPECTATOR_TEAM;
    const spawn = this.spectatorSpawn();
    const player = createPlayer({ id, username, team, spawn, ws, isBot: false, avatar });
    player.token = ws.getUserData().token;

    // Resolve country code from IP address asynchronously (non-blocking)
    const clientIp = ws.getUserData().ip;
    if (clientIp) {
      resolveCountryCode(clientIp).then(code => {
        player.country = code;
        console.log(`[GeoIP] Resolved player ${username} (${clientIp}) to country: ${code}`);
      }).catch(err => {
        player.country = 'uz';
      });
    } else {
      player.country = 'uz';
    }

    this.players.set(id, player);

    const joinPacket: PlayerJoinedPacket = {
      type: PacketType.PlayerJoined,
      player: { id, position: spawn, rotationY: 0, hp: 0, anim: 'idle' },
      metadata: { username, avatar, skin: player.skin, country: player.country || 'XX', team, isBot: false },
      mapName: this.mapName,
    };
    this.send(ws, joinPacket);
    // Other players don't need mapData (they already loaded it on their join)
    for (const p of this.players.values()) {
      if (p.ws && p.id !== player.id) {
        this.send(p.ws, joinPacket);
      }
      // Send the existing player's metadata to the newly joined player
      if (p.id !== player.id) {
        this.send(ws, {
          type: PacketType.PlayerMetadata,
          id: p.id,
          username: p.username,
          avatar: p.avatar,
          skin: p.skin,
          country: p.country,
          isBot: p.isBot,
          team: p.team,
          kills: p.kills,
          deaths: p.deaths,
          assists: p.assists || 0,
          ping: p.lastPingTime,
        });
      }
    }

    // If first human joins, reset round + scores
    const humansBefore = Array.from(this.players.values()).filter(p => !p.isBot && p.id !== id).length;
    if (humansBefore === 0) {
      this.rounds.reset();
    }
    this.bots.rebalance();
    return player;
  }

  removePlayer(id: string): void {
    if (!this.players.has(id)) return;
    const player = this.players.get(id)!;
    if (!player.isBot && isPlayerAuthorized(player)) {
      savePlayerStats(player.username, {
        kills: player.kills,
        deaths: player.deaths,
        wins: player.wins,
        losses: player.losses,
        shotsFired: player.shotsFired,
        shotsHit: player.shotsHit,
        headshots: player.headshotsHit,
        coins: player.sessionCoins,
      });
    }
    this.players.delete(id);
    this.bots.removeById(id);
    this.broadcast({ type: PacketType.PlayerLeft, id });
    console.log(`[Room ${this.id}] Player ${id} left (${this.players.size}/${this.maxPlayers})`);
    this.bots.rebalance();
  }

  // ── Input handlers ───────────────────────────────────────────────

  handleInput(player: Player, packet: PlayerInputPacket): void {
    if (player.hp <= 0) {
      player.input = { forward: false, backward: false, left: false, right: false, jump: false, sprint: false, crouch: false };
      return;
    }

    const currentSeq = packet.seq;
    const lastSeq = player.lastSeq || 0;

    if (!Number.isFinite(currentSeq) || currentSeq <= lastSeq) {
      // Out-of-order or duplicate packet, ignore
      return;
    }

    // Initialize queue if missing
    if (!(player as any).inputQueue) {
      (player as any).inputQueue = [];
    }
    const queue: PlayerInputPacket[] = (player as any).inputQueue;
    const queuedSeqs = new Set(queue.map(p => p.seq));
    const enqueue = (pkt: PlayerInputPacket) => {
      if (!Number.isFinite(pkt.seq) || pkt.seq <= lastSeq || queuedSeqs.has(pkt.seq)) return;
      queue.push(pkt);
      queuedSeqs.add(pkt.seq);
    };

    if (Array.isArray(packet.history)) {
      for (const h of packet.history) {
        if (!h || h.seq >= currentSeq) continue;
        enqueue({
          type: PacketType.PlayerInput,
          seq: h.seq,
          forward: h.forward,
          backward: h.backward,
          left: h.left,
          right: h.right,
          jump: h.jump,
          sprint: h.sprint,
          crouch: h.crouch,
          rotationY: h.rotationY,
        });
      }
    }
    enqueue(packet);
    queue.sort((a, b) => a.seq - b.seq);
    if (queue.length > MAX_INPUT_QUEUE) {
      queue.splice(0, queue.length - MAX_INPUT_QUEUE);
    }
  }

  private processPlayerInput(player: Player, packet: PlayerInputPacket, fixedDt: number): void {
    const input = validateInput(packet);
    if (input) {
      player.input = input;
      if (typeof packet.rotationY === 'number' && isFinite(packet.rotationY)) {
        Anticheat.checkAimSnap(player, packet.rotationY, Date.now());
        if (player.aimSnapCount > 0) Anticheat.checkStats(player, this.id);
        player.rotationY = packet.rotationY;
      }
      simulateMovement(player, player.input, fixedDt, this.mapBoxes);
    }
    player.lastSeq = packet.seq;
  }

  handleReload(player: Player): void {
    handleReload(player, this.players, (d) => this.broadcast(d));
  }

  handleShoot(shooter: Player, packet: ShootPacket): void {
    handleShoot(this.combatCtx, shooter, packet);
  }

  // ── Tick loop ─────────────────────────────────────────────────────

  public broadcastMetadata(player: Player): void {
    const packet: PlayerMetadataPacket = {
      type: PacketType.PlayerMetadata,
      id: player.id,
      username: player.username,
      avatar: player.avatar,
      skin: player.skin,
      country: player.country,
      isBot: player.isBot,
      team: player.team,
      kills: player.kills,
      deaths: player.deaths,
      assists: player.assists || 0,
      ping: player.lastPingTime,
    };
    this.broadcast(packet);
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
        player.ammo = WEAPONS[getTeamWeapon(player.team)].magazineSize;
        player.reloadingUntil = 0;
      }
    }

    // Bot AI auto-reload checks (CS 1.6 style)
    for (const player of this.players.values()) {
      if (!player.isBot || player.hp <= 0) continue;
      
      const weapon = WEAPONS[getTeamWeapon(player.team)];
      const botState = player.botState;
      
      if (player.reloadingUntil <= 0) {
        if (player.ammo <= 0) {
          // Dry reload - immediately reload
          this.handleReload(player);
        } else if (player.ammo < weapon.magazineSize && botState) {
          // Tactical reload - reload if safe (patrolling/investigating and hasn't shot in 3s)
          const inCombat = botState.mode === 'attack' || botState.mode === 'chase';
          const shotRecently = (now - player.lastShootTime) < 3000;
          if (!inCombat && !shotRecently) {
            this.handleReload(player);
          }
        }
      }
    }

    // Bot AI
    this.bots.updateAll(dt);

    // Movement + boundary clamp + HP regen
    for (const player of this.players.values()) {
      // Spectators: skip server-side simulation entirely.
      if (player.team === -1) continue;

      if (player.hp <= 0) {
        player.input.forward = false; player.input.backward = false;
        player.input.left = false; player.input.right = false;
        player.input.jump = false; player.input.sprint = false; player.input.crouch = false;
      }
      
      if (player.isBot) {
        simulateMovement(player, player.input, dt, this.mapBoxes);
      } else {
        const queue: PlayerInputPacket[] = (player as any).inputQueue;
        if (queue && queue.length > 0) {
          // Process at most 2 inputs per tick to catch up smoothly
          const maxToProcess = queue.length >= 3 ? 2 : 1;
          for (let i = 0; i < maxToProcess; i++) {
            const pkt = queue.shift();
            if (pkt) this.processPlayerInput(player, pkt, dt);
          }
        } else {
          // Empty queue -> wait for inputs to arrive (jitter buffer stall)
        }
      }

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

      if (this.hpRegen && player.hp > 0 && player.hp < MAX_HP && now - player.lastDamageTime > REGEN_DELAY_MS) {
        player.hp = Math.min(MAX_HP, player.hp + REGEN_PER_SEC * dt);
      }
    }

    this.pickups.update(this.players.values(), now);
    this.rounds.tick();

    if (this.players.size === 0) return;

    // Build state snapshot (compact wire format, see packPlayerState)
    const pc = new Array<CompactPlayerState>(this.players.size);
    let i = 0;
    for (const p of this.players.values()) {
      pc[i++] = packPlayerState(
        p.id, p.position.x, p.position.y, p.position.z, p.rotationY,
        p.hp, p.armor, this.getAnim(p, now), p.lastSeq, now < p.spawnProtectedUntil,
      );
    }

    let inactiveCount = 0;
    for (const p of this.pickups.pickups) {
      if (!p.active) inactiveCount++;
    }

    // `players` is omitted on the wire: clients rebuild it from `pc`.
    const state = {
      type: PacketType.GameState,
      tick: now,
      pc,
      roundEndsAt: this.rounds.endsAt,
      blueScore: this.blueScore,
      redScore: this.redScore,
    } as Omit<GameStatePacket, 'players'>;
    if (inactiveCount > 0 || this.lastBroadcastPickup) {
      state.pickups = this.pickups.pickups.map(p => ({ id: p.id, active: p.active }));
      this.lastBroadcastPickup = inactiveCount > 0;
    }
    this.broadcastBinary(state);

    // Save snapshot for lag compensation
    this.lagComp.snapshot(this.players.values(), now);
  }

  /** Compute animation name from movement state. */
  private getAnim(p: Player, now: number): string {
    if (p.hp <= 0) return 'die';
    if (!p.grounded) return 'Jump';
    const { input } = p;
    const vx = (p as any).velocityX ?? 0;
    const vz = (p as any).velocityZ ?? 0;
    const speedSq = vx * vx + vz * vz;
    const moving = speedSq > 0.5;
    const shooting = now - p.lastShootTime < 300;

    if (input.crouch && moving) return 'crouch-walk';
    if (input.crouch) return 'crouch';
    if (!moving) return shooting ? 'holding-both-shoot' : 'holding-both';

    const sin = Math.sin(p.rotationY);
    const cos = Math.cos(p.rotationY);
    const speed = Math.sqrt(speedSq);
    const localFwd = (vx * sin + vz * cos) / speed;
    const localRight = (vx * cos - vz * sin) / speed;

    if (Math.abs(localFwd) >= Math.abs(localRight)) {
      return localFwd >= 0 ? 'run_forward' : 'run_backward';
    }
    return localRight >= 0 ? 'run_right' : 'run_left';
  }
}

async function resolveCountryCode(ip: string): Promise<string> {
  const cleanIp = ip.trim().replace(/^::ffff:/, '');
  if (
    !cleanIp ||
    cleanIp === '127.0.0.1' ||
    cleanIp === '::1' ||
    cleanIp === 'localhost' ||
    cleanIp.startsWith('10.') ||
    cleanIp.startsWith('192.168.') ||
    cleanIp.startsWith('172.16.') ||
    cleanIp.startsWith('172.17.') ||
    cleanIp.startsWith('172.18.') ||
    cleanIp.startsWith('172.19.') ||
    cleanIp.startsWith('172.20.') ||
    cleanIp.startsWith('172.21.') ||
    cleanIp.startsWith('172.22.') ||
    cleanIp.startsWith('172.23.') ||
    cleanIp.startsWith('172.24.') ||
    cleanIp.startsWith('172.25.') ||
    cleanIp.startsWith('172.26.') ||
    cleanIp.startsWith('172.27.') ||
    cleanIp.startsWith('172.28.') ||
    cleanIp.startsWith('172.29.') ||
    cleanIp.startsWith('172.30.') ||
    cleanIp.startsWith('172.31.')
  ) {
    return 'uz';
  }

  try {
    const res = await fetch(`http://ip-api.com/json/${cleanIp}`);
    if (res.ok) {
      const data = await res.json() as any;
      if (data && data.countryCode) {
        return data.countryCode.toLowerCase();
      }
    }
  } catch (e) {
    console.error(`[GeoIP] Failed to fetch country for IP ${cleanIp}:`, e);
  }
  return 'uz';
}
