import uWS from 'uWebSockets.js';
import {
  PacketType, ClientPacket, PlayerState, GameStatePacket,
  PlayerJoinedPacket, PlayerLeftPacket, HitConfirmPacket, PlayerDiedPacket, PlayerSpawnedPacket,
  Vec3, TICK_MS, PLAYER_SPEED, PLAYER_SPRINT_SPEED, PLAYER_CROUCH_SPEED, PLAYER_JUMP_FORCE, GRAVITY, PLAYER_HEIGHT, PLAYER_CROUCH_HEIGHT, MAX_HP, WEAPONS,
  loadBoxes, resolveCollisions, raycastWalls,
} from 'shared';
import { readFileSync } from 'fs';

// Load map
const mapData = JSON.parse(readFileSync(new URL('../../maps/test_map.json', import.meta.url), 'utf-8'));
const mapBoxes = loadBoxes(mapData);

interface Player {
  id: string;
  ws: uWS.WebSocket<PlayerData>;
  position: Vec3;
  rotationY: number;
  hp: number;
  team: number;
  velocityY: number;
  grounded: boolean;
  lastSeq: number;
  lastPingTime: number;
  lastShootTime: number; // anti-cheat: fire rate limit
  packetCount: number;   // anti-cheat: rate limit
  packetResetTime: number;
  spawnProtectedUntil: number;
  input: { forward: boolean; backward: boolean; left: boolean; right: boolean; jump: boolean; sprint: boolean; crouch: boolean };
}

interface PositionSnapshot {
  time: number;
  positions: Map<string, Vec3>;
}

interface PlayerData { id: string; }

const players = new Map<string, Player>();
const positionHistory: PositionSnapshot[] = [];
const MAX_HISTORY = 30; // ~1 second at 30Hz
let nextId = 1;

function randomSpawn(): Vec3 {
  const sp = mapData.spawnPoints[Math.floor(Math.random() * mapData.spawnPoints.length)];
  return { x: sp[0], y: sp[1], z: sp[2] };
}

function send(ws: uWS.WebSocket<PlayerData>, data: object): void {
  ws.send(JSON.stringify(data), false);
}

function broadcast(data: object): void {
  const msg = JSON.stringify(data);
  for (const p of players.values()) {
    p.ws.send(msg, false);
  }
}

function getAnim(p: Player): string {
  if (p.hp <= 0) return 'die';
  if (Date.now() - p.lastShootTime < 300) return 'holding-both-shoot';
  if (!p.grounded) return 'holding-both';
  const { input } = p;
  const moving = input.forward || input.backward || input.left || input.right;
  if (input.crouch && moving) return 'crouch-walk';
  if (input.crouch) return 'crouch';
  if (!moving) return 'holding-both';
  // Directional run
  if (input.forward) return 'run_forward';
  if (input.backward) return 'run_backward';
  if (input.left) return 'run_left';
  if (input.right) return 'run_right';
  if (input.sprint) return 'run_forward';
  return 'run_forward';
}

// Tick loop
function tick(): void {
  const dt = TICK_MS / 1000;

  for (const player of players.values()) {
    const { input } = player;
    const speed = input.crouch ? PLAYER_CROUCH_SPEED : (input.sprint ? PLAYER_SPRINT_SPEED : PLAYER_SPEED);
    const currentHeight = input.crouch ? PLAYER_CROUCH_HEIGHT : PLAYER_HEIGHT;

    // Direction based on rotationY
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

    // Jump / gravity
    if (input.jump && player.grounded) {
      player.velocityY = PLAYER_JUMP_FORCE;
      player.grounded = false;
    }
    player.velocityY += GRAVITY * dt;
    player.position.y += player.velocityY * dt;

    if (player.position.y <= currentHeight) {
      player.position.y = currentHeight;
      player.velocityY = 0;
      player.grounded = true;
    }

    // Collisions with map objects
    resolveCollisions(player.position, mapBoxes);
  }

  // Broadcast game state
  const state: GameStatePacket = {
    type: PacketType.GameState,
    tick: Date.now(),
    players: Array.from(players.values()).map(p => ({
      id: p.id, position: p.position, rotationY: p.rotationY, hp: p.hp, team: p.team, anim: getAnim(p), seq: p.lastSeq,
    })),
  };
  broadcast(state);

  // Save position history for lag compensation
  const snapshot: PositionSnapshot = { time: Date.now(), positions: new Map() };
  for (const p of players.values()) {
    snapshot.positions.set(p.id, { ...p.position });
  }
  positionHistory.push(snapshot);
  if (positionHistory.length > MAX_HISTORY) positionHistory.shift();
}

setInterval(tick, TICK_MS);

// Hitscan with lag compensation
function getHistoricalPosition(playerId: string, time: number): Vec3 | null {
  // Find closest snapshot to target time
  for (let i = positionHistory.length - 1; i >= 0; i--) {
    if (positionHistory[i].time <= time) {
      return positionHistory[i].positions.get(playerId) || null;
    }
  }
  return null;
}

function handleShoot(shooter: Player, origin: Vec3, direction: Vec3): void {
  const weapon = WEAPONS.rifle;
  let closestHit: Player | null = null;
  let closestDist = weapon.range;

  // Lag compensation: rewind targets to shooter's perceived time
  const rewindTime = Date.now() - shooter.lastPingTime;

  for (const target of players.values()) {
    if (target.id === shooter.id) continue;
    if (target.hp <= 0) continue;

    // Use historical position if available
    const rawPos = getHistoricalPosition(target.id, rewindTime) || target.position;

    // Apply hitbox offset (left of model relative to its facing direction)
    const offset = 0.2;
    const cosY = Math.cos(target.rotationY);
    const sinY = Math.sin(target.rotationY);
    const pos = {
      x: rawPos.x - cosY * offset,
      y: rawPos.y,
      z: rawPos.z + sinY * offset,
    };

    // Capsule hitbox: vertical line from feet (pos.y - PLAYER_HEIGHT) to head (pos.y)
    // Find closest point on ray to capsule axis
    const capsuleTop = pos.y;
    const capsuleBottom = pos.y - PLAYER_HEIGHT;

    // Project ray to find closest approach in XZ
    const toTarget_x = pos.x - origin.x;
    const toTarget_z = pos.z - origin.z;
    const dot = toTarget_x * direction.x + toTarget_z * direction.z;
    if (dot < 0 || dot > weapon.range) continue;

    // Point on ray at closest XZ approach
    const px = origin.x + direction.x * dot;
    const py = origin.y + direction.y * dot;
    const pz = origin.z + direction.z * dot;

    // XZ distance from capsule axis
    const distXZ = Math.sqrt((pos.x - px) ** 2 + (pos.z - pz) ** 2);
    if (distXZ > 0.4) continue;

    // Check Y is within capsule height
    if (py < capsuleBottom || py > capsuleTop) continue;

    if (dot < closestDist) {
      closestDist = dot;
      closestHit = target;
    }
  }

  // Check if a wall blocks the shot before the target
  if (closestHit) {
    const wallDist = raycastWalls(origin, direction, closestDist, mapBoxes);
    if (wallDist < closestDist) {
      closestHit = null; // wall is closer, shot blocked
    }
  }

  if (closestHit) {
    closestHit.hp = Math.max(0, closestHit.hp - weapon.damage);
    const hitPacket: HitConfirmPacket = {
      type: PacketType.HitConfirm,
      targetId: closestHit.id,
      damage: weapon.damage,
      targetHp: closestHit.hp,
    };
    send(shooter.ws, hitPacket);

    // Tell victim where damage came from
    send(closestHit.ws, { type: PacketType.Damaged, fromX: shooter.position.x, fromZ: shooter.position.z, damage: weapon.damage });

    if (closestHit.hp <= 0) {
      const deathPacket: PlayerDiedPacket = {
        type: PacketType.PlayerDied,
        id: closestHit.id,
        killerId: shooter.id,
      };
      broadcast(deathPacket);

      // Respawn after 3s
      setTimeout(() => {
        if (!players.has(closestHit!.id)) return;
        closestHit!.hp = MAX_HP;
        closestHit!.position = randomSpawn();
        closestHit!.spawnProtectedUntil = Date.now() + 2000;
        const spawnPacket: PlayerSpawnedPacket = {
          type: PacketType.PlayerSpawned,
          player: { id: closestHit!.id, position: closestHit!.position, rotationY: closestHit!.rotationY, hp: closestHit!.hp, team: closestHit!.team, anim: 'idle' },
        };
        broadcast(spawnPacket);
      }, 3000);
    }
  }
}

// WebSocket server
const app = uWS.App();

app.ws<PlayerData>('/*', {
  open: (ws) => {
    const id = String(nextId++);
    ws.getUserData().id = id;

    const spawn = randomSpawn();
    const player: Player = {
      id, ws, position: spawn, rotationY: 0, hp: MAX_HP, team: Number(id) % 2,
      velocityY: 0, grounded: true, lastSeq: 0, lastPingTime: 50,
      lastShootTime: 0, packetCount: 0, packetResetTime: Date.now(),
      spawnProtectedUntil: Date.now() + 2000,
      input: { forward: false, backward: false, left: false, right: false, jump: false, sprint: false, crouch: false },
    };
    players.set(id, player);

    // Tell this player their id
    const joinPacket: PlayerJoinedPacket = { type: PacketType.PlayerJoined, player: { id, position: spawn, rotationY: 0, hp: MAX_HP, team: player.team, anim: 'idle' } };
    send(ws, joinPacket);

    // Tell others
    for (const p of players.values()) {
      if (p.id !== id) send(p.ws, joinPacket);
    }

    console.log(`Player ${id} connected (${players.size} total)`);
  },

  message: (ws, message) => {
    const id = ws.getUserData().id;
    const player = players.get(id);
    if (!player) return;

    // Anti-cheat: packet rate limit (max 100 packets/sec)
    const now = Date.now();
    if (now - player.packetResetTime > 1000) {
      player.packetCount = 0;
      player.packetResetTime = now;
    }
    player.packetCount++;
    if (player.packetCount > 100) return; // drop excess packets

    const packet: ClientPacket = JSON.parse(Buffer.from(message).toString());

    switch (packet.type) {
      case PacketType.PlayerInput:
        player.input = { forward: packet.forward, backward: packet.backward, left: packet.left, right: packet.right, jump: packet.jump, sprint: packet.sprint, crouch: packet.crouch };
        player.rotationY = packet.rotationY;
        player.lastSeq = packet.seq;
        break;
      case PacketType.Shoot: {
        // Anti-cheat: fire rate limit
        const minInterval = 1000 / WEAPONS.rifle.fireRate - 10; // 10ms tolerance
        if (now - player.lastShootTime < minInterval) break;
        player.lastShootTime = now;

        // Anti-cheat: validate direction is normalized
        const d = packet.direction;
        const dLen = Math.sqrt(d.x * d.x + d.y * d.y + d.z * d.z);
        if (dLen < 0.9 || dLen > 1.1) break;

        // Use client origin but validate it's close to server position (anti-teleport)
        const o = packet.origin;
        const dx = o.x - player.position.x;
        const dy = o.y - player.position.y;
        const dz = o.z - player.position.z;
        const distSq = dx * dx + dy * dy + dz * dz;
        const validOrigin = distSq < 4 ? o : player.position; // max 2 units off

        handleShoot(player, validOrigin, { x: d.x / dLen, y: d.y / dLen, z: d.z / dLen });
        break;
      }
      case PacketType.Ping:
        player.lastPingTime = now - packet.t > 0 ? now - packet.t : 50;
        send(ws, { type: PacketType.Pong, t: packet.t });
        break;
    }
  },

  close: (ws) => {
    const id = ws.getUserData().id;
    players.delete(id);
    const leftPacket: PlayerLeftPacket = { type: PacketType.PlayerLeft, id };
    broadcast(leftPacket);
    console.log(`Player ${id} disconnected (${players.size} total)`);
  },
});

app.listen('0.0.0.0', 9001, (token) => {
  if (token) {
    console.log('Server running on ws://0.0.0.0:9001');
  } else {
    console.error('Failed to start server');
  }
});
