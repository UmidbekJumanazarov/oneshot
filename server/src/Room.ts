import uWS from 'uWebSockets.js';
import {
  PacketType, GameStatePacket, PlayerJoinedPacket, PlayerLeftPacket,
  HitConfirmPacket, PlayerDiedPacket, PlayerSpawnedPacket,
  Vec3, TICK_MS, PLAYER_SPEED, PLAYER_SPRINT_SPEED, PLAYER_CROUCH_SPEED,
  PLAYER_JUMP_FORCE, GRAVITY, PLAYER_HEIGHT, PLAYER_CROUCH_HEIGHT, MAX_HP, WEAPONS,
  ROUND_KILLS_TO_WIN, ROUND_END_DELAY_MS,
  loadBoxes, resolveCollisions, raycastWalls, AABB,
} from 'shared';
import { readFileSync } from 'fs';

export interface PlayerData { id: string; roomId: string; }

export interface Player {
  id: string;
  ws: uWS.WebSocket<PlayerData>;
  position: Vec3;
  rotationY: number;
  hp: number;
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
  input: { forward: boolean; backward: boolean; left: boolean; right: boolean; jump: boolean; sprint: boolean; crouch: boolean };
}

interface PositionSnapshot {
  time: number;
  positions: Map<string, Vec3>;
}

interface PickupRuntime {
  id: string;
  type: 'health' | 'mega';
  pos: Vec3;
  active: boolean;
  respawnAt: number;
}

const PICKUP_DEFAULTS = {
  health: { amount: 35, respawnMs: 15000, radius: 1.5 },
  mega: { amount: 100, respawnMs: 30000, radius: 1.5 },
};
const MAX_HP_MEGA = 150;

export class Room {
  public players = new Map<string, Player>();
  private positionHistory: PositionSnapshot[] = [];
  private MAX_HISTORY = 30;
  public mapName: string;
  private mapData: any;
  private mapBoxes: AABB[];
  private pickups: PickupRuntime[] = [];
  private tickInterval: NodeJS.Timeout;
  private roundActive = true;
  private nextPlayerId = 1;
  public maxPlayers = 10;

  constructor(public id: string, public name: string, mapName: string) {
    this.mapName = mapName;
    this.mapData = JSON.parse(readFileSync(new URL(`../../maps/${mapName}.json`, import.meta.url), 'utf-8'));
    this.mapBoxes = loadBoxes(this.mapData);
    this.loadPickups();
    this.tickInterval = setInterval(() => this.tick(), TICK_MS);
  }

  private loadPickups(): void {
    this.pickups = (this.mapData.pickups || []).map((p: any) => ({
      id: p.id,
      type: p.type,
      pos: { x: p.pos[0], y: p.pos[1], z: p.pos[2] },
      active: true,
      respawnAt: 0,
    }));
  }

  destroy(): void {
    clearInterval(this.tickInterval);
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
    ws.send(JSON.stringify(data), false);
  }

  broadcast(data: object): void {
    const msg = JSON.stringify(data);
    for (const p of this.players.values()) {
      try { p.ws.send(msg, false); } catch {}
    }
  }

  addPlayer(ws: uWS.WebSocket<PlayerData>, username: string): Player {
    const id = String(this.nextPlayerId++);
    ws.getUserData().id = id;
    ws.getUserData().roomId = this.id;

    const team = this.assignTeam();
    const spawn = this.randomSpawn(team);
    const player: Player = {
      id, ws, position: spawn, rotationY: 0, hp: MAX_HP, team,
      kills: 0, deaths: 0, username,
      velocityY: 0, grounded: true, lastSeq: 0, lastPingTime: 50,
      lastShootTime: 0, packetCount: 0, packetResetTime: Date.now(),
      spawnProtectedUntil: Date.now() + 2000,
      input: { forward: false, backward: false, left: false, right: false, jump: false, sprint: false, crouch: false },
    };
    this.players.set(id, player);

    const joinPacket: PlayerJoinedPacket = {
      type: PacketType.PlayerJoined,
      player: { id, position: spawn, rotationY: 0, hp: MAX_HP, team, anim: 'idle', kills: 0, deaths: 0, username },
      mapName: this.mapName,
    };
    this.send(ws, joinPacket);

    for (const p of this.players.values()) {
      if (p.id !== id) this.send(p.ws, joinPacket);
    }
    console.log(`[Room ${this.id}] Player ${id} (${username}) joined (${this.players.size}/${this.maxPlayers})`);
    return player;
  }

  removePlayer(id: string): void {
    if (!this.players.has(id)) return;
    this.players.delete(id);
    this.broadcast({ type: PacketType.PlayerLeft, id });
    console.log(`[Room ${this.id}] Player ${id} left (${this.players.size}/${this.maxPlayers})`);
  }

  handleInput(player: Player, packet: any): void {
    player.input = {
      forward: packet.forward, backward: packet.backward,
      left: packet.left, right: packet.right,
      jump: packet.jump, sprint: packet.sprint, crouch: packet.crouch,
    };
    player.rotationY = packet.rotationY;
    player.lastSeq = packet.seq;
  }

  handleShoot(shooter: Player, packet: any): void {
    const now = Date.now();
    const minInterval = 1000 / WEAPONS.rifle.fireRate - 10;
    if (now - shooter.lastShootTime < minInterval) return;
    shooter.lastShootTime = now;

    const d = packet.direction;
    const dLen = Math.sqrt(d.x * d.x + d.y * d.y + d.z * d.z);
    if (dLen < 0.9 || dLen > 1.1) return;

    const o = packet.origin;
    const dx = o.x - shooter.position.x;
    const dy = o.y - shooter.position.y;
    const dz = o.z - shooter.position.z;
    const distSq = dx * dx + dy * dy + dz * dz;
    const validOrigin = distSq < 4 ? o : shooter.position;
    const validDir = { x: d.x / dLen, y: d.y / dLen, z: d.z / dLen };

    if (packet.targetId && packet.bodyPart) {
      this.handleClientHit(shooter, validOrigin, validDir, packet.targetId, packet.bodyPart);
    }
  }

  private getAnim(p: Player): string {
    if (p.hp <= 0) return 'die';
    if (Date.now() - p.lastShootTime < 300) return 'holding-both-shoot';
    if (!p.grounded) return 'Jump';
    const { input } = p;
    const moving = input.forward || input.backward || input.left || input.right;
    if (input.crouch && moving) return 'crouch-walk';
    if (input.crouch) return 'crouch';
    if (!moving) return 'holding-both';
    if (input.forward) return 'run_forward';
    if (input.backward) return 'run_backward';
    if (input.left) return 'run_left';
    if (input.right) return 'run_right';
    return 'run_forward';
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
    if (blue >= ROUND_KILLS_TO_WIN || red >= ROUND_KILLS_TO_WIN) {
      this.roundActive = false;
      const winnerTeam = blue >= ROUND_KILLS_TO_WIN ? 0 : 1;
      this.broadcast({ type: PacketType.RoundEnd, winnerTeam, blueScore: blue, redScore: red });

      setTimeout(() => {
        // Rotate to next map
        const MAPS = ['test_map', 'dustfield', 'bunker'];
        const idx = (MAPS.indexOf(this.mapName) + 1) % MAPS.length;
        this.mapName = MAPS[idx];
        this.mapData = JSON.parse(readFileSync(new URL(`../../maps/${this.mapName}.json`, import.meta.url), 'utf-8'));
        this.mapBoxes = loadBoxes(this.mapData);
        this.loadPickups();

        for (const p of this.players.values()) {
          p.kills = 0;
          p.deaths = 0;
          p.hp = MAX_HP;
          p.position = this.randomSpawn(p.team);
        }
        this.roundActive = true;
        this.broadcast({ type: PacketType.RoundStart, mapName: this.mapName });
      }, ROUND_END_DELAY_MS);
    }
  }

  private applyDamage(shooter: Player, target: Player, multiplier: number): void {
    const weapon = WEAPONS.rifle;
    const dmg = Math.round(weapon.damage * multiplier);
    target.hp = Math.max(0, target.hp - dmg);

    this.send(shooter.ws, { type: PacketType.HitConfirm, targetId: target.id, damage: dmg, targetHp: target.hp });
    this.send(target.ws, { type: PacketType.Damaged, fromX: shooter.position.x, fromZ: shooter.position.z, damage: dmg });

    if (target.hp <= 0) {
      target.deaths++;
      shooter.kills++;
      this.checkRoundEnd();
      this.broadcast({ type: PacketType.PlayerDied, id: target.id, killerId: shooter.id });

      setTimeout(() => {
        if (!this.players.has(target.id)) return;
        target.hp = MAX_HP;
        target.position = this.randomSpawn(target.team);
        this.broadcast({
          type: PacketType.PlayerSpawned,
          player: { id: target.id, position: target.position, rotationY: target.rotationY, hp: target.hp, team: target.team, anim: 'idle', kills: target.kills, deaths: target.deaths, username: target.username },
        });
      }, 3000);
    }
  }

  private handleClientHit(shooter: Player, origin: Vec3, direction: Vec3, targetId: string, bodyPart: 'head' | 'torso' | 'legs'): void {
    const weapon = WEAPONS.rifle;
    const target = this.players.get(targetId);
    if (!target || target.id === shooter.id || target.hp <= 0) return;
    if (target.team === shooter.team) return;

    const dx = target.position.x - origin.x;
    const dy = target.position.y - origin.y;
    const dz = target.position.z - origin.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist > weapon.range) return;

    const dotProduct = (dx * direction.x + dy * direction.y + dz * direction.z) / dist;
    if (dotProduct < 0.7) return;

    const wallDist = raycastWalls(origin, direction, dist, this.mapBoxes);
    if (wallDist < dist) return;

    const multiplier = bodyPart === 'head' ? 4.0 : bodyPart === 'torso' ? 1.0 : 0.5;
    this.applyDamage(shooter, target, multiplier);
  }

  private updatePickups(): void {
    const now = Date.now();
    // Reactivate after respawn
    for (const p of this.pickups) {
      if (!p.active && now >= p.respawnAt) {
        p.active = true;
      }
    }
    // Check overlaps
    for (const player of this.players.values()) {
      if (player.hp <= 0) continue;
      for (const pickup of this.pickups) {
        if (!pickup.active) continue;
        const dx = player.position.x - pickup.pos.x;
        const dz = player.position.z - pickup.pos.z;
        const horiz = Math.sqrt(dx * dx + dz * dz);
        const def = PICKUP_DEFAULTS[pickup.type];
        if (horiz > def.radius + 0.5) continue;
        // Vertical: player feet to head must reach pickup
        const feetY = player.position.y - PLAYER_HEIGHT;
        if (pickup.pos.y < feetY - 1 || pickup.pos.y > player.position.y + 1) continue;

        // Apply
        if (pickup.type === 'health') {
          if (player.hp >= MAX_HP) continue; // skip if full
          player.hp = Math.min(MAX_HP, player.hp + def.amount);
        } else {
          // mega: up to 150
          if (player.hp >= MAX_HP_MEGA) continue;
          player.hp = Math.min(MAX_HP_MEGA, player.hp + def.amount);
        }
        pickup.active = false;
        pickup.respawnAt = now + def.respawnMs;
      }
    }
  }

  private tick(): void {
    const dt = TICK_MS / 1000;

    for (const player of this.players.values()) {
      const { input } = player;
      const speed = input.crouch ? PLAYER_CROUCH_SPEED : (input.sprint ? PLAYER_SPRINT_SPEED : PLAYER_SPEED);
      const currentHeight = input.crouch ? PLAYER_CROUCH_HEIGHT : PLAYER_HEIGHT;

      const sin = Math.sin(player.rotationY);
      const cos = Math.cos(player.rotationY);

      let dx = 0, dz = 0;
      if (input.forward) { dx += sin; dz += cos; }
      if (input.backward) { dx -= sin; dz -= cos; }
      if (input.left) { dx -= cos; dz += sin; }
      if (input.right) { dx += cos; dz -= sin; }
      const len = Math.sqrt(dx * dx + dz * dz);
      if (len > 0) { dx /= len; dz /= len; }

      player.position.x += dx * speed * dt;
      player.position.z += dz * speed * dt;

      if (input.jump && player.grounded) {
        player.velocityY = PLAYER_JUMP_FORCE;
        player.grounded = false;
      }
      player.velocityY += GRAVITY * dt;
      player.position.y += player.velocityY * dt;

      // Find highest box under player feet for stand-on-box
      const feetY = player.position.y - currentHeight;
      let groundY = 0;
      for (const box of this.mapBoxes) {
        const r = 0.4;
        if (player.position.x + r < box.minX || player.position.x - r > box.maxX) continue;
        if (player.position.z + r < box.minZ || player.position.z - r > box.maxZ) continue;
        if (box.maxY > groundY && box.maxY <= feetY + 0.1) {
          groundY = box.maxY;
        }
      }
      const minHeadY = groundY + currentHeight;
      if (player.position.y <= minHeadY) {
        player.position.y = minHeadY;
        if (player.velocityY < 0) {
          player.velocityY = 0;
          player.grounded = true;
        }
      }

      resolveCollisions(player.position, this.mapBoxes);
    }

    const state: GameStatePacket = {
      type: PacketType.GameState,
      tick: Date.now(),
      players: Array.from(this.players.values()).map(p => ({
        id: p.id, position: p.position, rotationY: p.rotationY, hp: p.hp, team: p.team, anim: this.getAnim(p), kills: p.kills, deaths: p.deaths, username: p.username, ping: p.lastPingTime, seq: p.lastSeq,
      })),
      pickups: this.pickups.map(p => ({ id: p.id, active: p.active })),
    };
    this.broadcast(state);

    // Pickup overlap & respawn
    this.updatePickups();

    const snapshot: PositionSnapshot = { time: Date.now(), positions: new Map() };
    for (const p of this.players.values()) {
      snapshot.positions.set(p.id, { ...p.position });
    }
    this.positionHistory.push(snapshot);
    if (this.positionHistory.length > this.MAX_HISTORY) this.positionHistory.shift();
  }
}
