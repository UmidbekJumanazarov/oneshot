import uWS from 'uWebSockets.js';
import {
  PacketType, ClientPacket, PlayerState, GameStatePacket,
  PlayerJoinedPacket, PlayerLeftPacket, HitConfirmPacket, PlayerDiedPacket, PlayerSpawnedPacket,
  Vec3, TICK_MS, PLAYER_SPEED, PLAYER_SPRINT_SPEED, PLAYER_CROUCH_SPEED, PLAYER_JUMP_FORCE, GRAVITY, PLAYER_HEIGHT, PLAYER_CROUCH_HEIGHT, MAX_HP, WEAPONS,
  ROUND_KILLS_TO_WIN, ROUND_END_DELAY_MS,
  loadBoxes, resolveCollisions, raycastWalls,
} from 'shared';
import { readFileSync } from 'fs';

// Load map
// Map rotation
const MAPS = ['test_map', 'dust', 'arena'];
let currentMapIndex = 0;
let mapData = JSON.parse(readFileSync(new URL(`../../maps/${MAPS[currentMapIndex]}.json`, import.meta.url), 'utf-8'));
let mapBoxes = loadBoxes(mapData);

function loadMap(name: string) {
  mapData = JSON.parse(readFileSync(new URL(`../../maps/${name}.json`, import.meta.url), 'utf-8'));
  mapBoxes = loadBoxes(mapData);
  console.log('Loaded map:', name);
}

function nextMap() {
  currentMapIndex = (currentMapIndex + 1) % MAPS.length;
  loadMap(MAPS[currentMapIndex]);
}

interface Player {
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

function assignTeam(): number {
  let blue = 0, red = 0;
  for (const p of players.values()) {
    if (p.team === 0) blue++;
    else red++;
  }
  return blue <= red ? 0 : 1;
}

function randomSpawn(team: number = 0): Vec3 {
  const teamKey = team === 0 ? 'blue' : 'red';
  const spawns = mapData.spawnPoints[teamKey] || mapData.spawnPoints.blue || [[0, 1, 0]];
  const sp = spawns[Math.floor(Math.random() * spawns.length)];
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
      id: p.id, position: p.position, rotationY: p.rotationY, hp: p.hp, team: p.team, anim: getAnim(p), kills: p.kills, deaths: p.deaths, username: p.username, ping: p.lastPingTime, seq: p.lastSeq,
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

let roundActive = true;

function getTeamScores(): { blue: number; red: number } {
  let blue = 0, red = 0;
  for (const p of players.values()) {
    if (p.team === 0) blue += p.kills;
    else red += p.kills;
  }
  return { blue, red };
}

function checkRoundEnd(): void {
  if (!roundActive) return;
  const { blue, red } = getTeamScores();
  if (blue >= ROUND_KILLS_TO_WIN || red >= ROUND_KILLS_TO_WIN) {
    roundActive = false;
    const winnerTeam = blue >= ROUND_KILLS_TO_WIN ? 0 : 1;
    broadcast({ type: PacketType.RoundEnd, winnerTeam, blueScore: blue, redScore: red });

    setTimeout(() => {
      // Rotate to next map
      nextMap();
      for (const p of players.values()) {
        p.kills = 0;
        p.deaths = 0;
        p.hp = MAX_HP;
        p.position = randomSpawn(p.team);
      }
      roundActive = true;
      broadcast({ type: PacketType.RoundStart, mapName: MAPS[currentMapIndex] });
    }, ROUND_END_DELAY_MS);
  }
}

function applyDamage(shooter: Player, target: Player, multiplier: number): void {
  const weapon = WEAPONS.rifle;
  const dmg = Math.round(weapon.damage * multiplier);
  target.hp = Math.max(0, target.hp - dmg);

  const hitPacket: HitConfirmPacket = {
    type: PacketType.HitConfirm,
    targetId: target.id,
    damage: dmg,
    targetHp: target.hp,
  };
  send(shooter.ws, hitPacket);

  send(target.ws, { type: PacketType.Damaged, fromX: shooter.position.x, fromZ: shooter.position.z, damage: dmg });

  if (target.hp <= 0) {
    target.deaths++;
    shooter.kills++;
    checkRoundEnd();
    const deathPacket: PlayerDiedPacket = {
      type: PacketType.PlayerDied,
      id: target.id,
      killerId: shooter.id,
    };
    broadcast(deathPacket);

    setTimeout(() => {
      if (!players.has(target.id)) return;
      target.hp = MAX_HP;
      target.position = randomSpawn(target.team);
      const spawnPacket: PlayerSpawnedPacket = {
        type: PacketType.PlayerSpawned,
        player: { id: target.id, position: target.position, rotationY: target.rotationY, hp: target.hp, team: target.team, anim: 'idle', kills: target.kills, deaths: target.deaths },
      };
      broadcast(spawnPacket);
    }, 3000);
  }
}

// Validates client-claimed hit (sees target, target valid, range ok, no walls)
function handleClientHit(shooter: Player, origin: Vec3, direction: Vec3, targetId: string, bodyPart: 'head' | 'torso' | 'legs'): void {
  const weapon = WEAPONS.rifle;
  const target = players.get(targetId);
  if (!target || target.id === shooter.id || target.hp <= 0) return;
  if (target.team === shooter.team) return; // friendly fire OFF

  // Check range
  const dx = target.position.x - origin.x;
  const dy = target.position.y - origin.y;
  const dz = target.position.z - origin.z;
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (dist > weapon.range) return;

  // Check direction roughly points at target (anti-cheat: shooter must be aiming at target)
  const toTargetLen = dist;
  const dotProduct = (dx * direction.x + dy * direction.y + dz * direction.z) / toTargetLen;
  if (dotProduct < 0.85) return; // cos(~32°) — must face target

  // Check no wall between shooter and target
  const wallDist = raycastWalls(origin, direction, dist, mapBoxes);
  if (wallDist < dist) return;

  // Apply damage with body part multiplier
  const multiplier = bodyPart === 'head' ? 4.0 : bodyPart === 'torso' ? 1.0 : 0.5;
  applyDamage(shooter, target, multiplier);
}

function handleShoot(shooter: Player, origin: Vec3, direction: Vec3): void {
  const weapon = WEAPONS.rifle;
  let closestHit: Player | null = null;
  let closestDist = weapon.range;
  let damageMultiplier = 1.0;

  const rewindTime = Date.now() - shooter.lastPingTime;

  // Ray-sphere intersection (returns hit distance or Infinity)
  const raySphere = (cx: number, cy: number, cz: number, r: number): number => {
    const ox = cx - origin.x, oy = cy - origin.y, oz = cz - origin.z;
    const t = ox * direction.x + oy * direction.y + oz * direction.z;
    if (t < 0 || t > weapon.range) return Infinity;
    const px = origin.x + direction.x * t;
    const py = origin.y + direction.y * t;
    const pz = origin.z + direction.z * t;
    const dist2 = (cx - px) ** 2 + (cy - py) ** 2 + (cz - pz) ** 2;
    return dist2 < r * r ? t : Infinity;
  };

  // Ray-capsule (vertical, from y1 to y2 at xz)
  const rayCapsule = (cx: number, cz: number, y1: number, y2: number, r: number): number => {
    const toX = cx - origin.x;
    const toZ = cz - origin.z;
    const t = toX * direction.x + toZ * direction.z;
    if (t < 0 || t > weapon.range) return Infinity;
    const px = origin.x + direction.x * t;
    const py = origin.y + direction.y * t;
    const pz = origin.z + direction.z * t;
    const distXZ = Math.sqrt((cx - px) ** 2 + (cz - pz) ** 2);
    if (distXZ > r) return Infinity;
    if (py < y1 || py > y2) return Infinity;
    return t;
  };

  for (const target of players.values()) {
    if (target.id === shooter.id) continue;
    if (target.team === shooter.team) continue;
    if (target.hp <= 0) continue;

    const pos = getHistoricalPosition(target.id, rewindTime) || target.position;
    // Body parts:
    // - Head: sphere at top of head (radius 0.15) - 4x damage
    // - Torso: capsule from waist to neck (radius 0.3) - 1x damage
    // - Legs: capsule from feet to waist (radius 0.25) - 0.5x damage
    const headY = pos.y;            // 1.8
    const neckY = pos.y - 0.3;      // 1.5
    const waistY = pos.y - 1.0;     // 0.8
    const feetY = pos.y - 1.8;      // 0

    const headDist = raySphere(pos.x, headY - 0.1, pos.z, 0.18);
    const torsoDist = rayCapsule(pos.x, pos.z, waistY, neckY, 0.3);
    const legsDist = rayCapsule(pos.x, pos.z, feetY, waistY, 0.25);

    let bestDist = Infinity;
    let bestMult = 0;
    if (headDist < bestDist) { bestDist = headDist; bestMult = 4.0; }
    if (torsoDist < bestDist) { bestDist = torsoDist; bestMult = 1.0; }
    if (legsDist < bestDist) { bestDist = legsDist; bestMult = 0.5; }

    if (bestDist < closestDist) {
      closestDist = bestDist;
      closestHit = target;
      damageMultiplier = bestMult;
    }
  }

  // Check if a wall blocks the shot before the target
  if (closestHit) {
    const wallDist = raycastWalls(origin, direction, closestDist, mapBoxes);
    if (wallDist < closestDist) {
      closestHit = null;
    }
  }

  if (closestHit) {
    const dmg = Math.round(weapon.damage * damageMultiplier);
    closestHit.hp = Math.max(0, closestHit.hp - dmg);
    const hitPacket: HitConfirmPacket = {
      type: PacketType.HitConfirm,
      targetId: closestHit.id,
      damage: dmg,
      targetHp: closestHit.hp,
    };
    send(shooter.ws, hitPacket);

    // Tell victim where damage came from
    send(closestHit.ws, { type: PacketType.Damaged, fromX: shooter.position.x, fromZ: shooter.position.z, damage: dmg });

    if (closestHit.hp <= 0) {
      closestHit.deaths++;
      shooter.kills++;
      checkRoundEnd();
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
        closestHit!.position = randomSpawn(closestHit!.team);
        closestHit!.spawnProtectedUntil = Date.now() + 2000;
        const spawnPacket: PlayerSpawnedPacket = {
          type: PacketType.PlayerSpawned,
          player: { id: closestHit!.id, position: closestHit!.position, rotationY: closestHit!.rotationY, hp: closestHit!.hp, team: closestHit!.team, anim: 'idle', kills: closestHit!.kills, deaths: closestHit!.deaths },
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

    const team = assignTeam();
    const spawn = randomSpawn(team);
    const player: Player = {
      id, ws, position: spawn, rotationY: 0, hp: MAX_HP, team,
      kills: 0, deaths: 0, username: `Player ${id}`,
      velocityY: 0, grounded: true, lastSeq: 0, lastPingTime: 50,
      lastShootTime: 0, packetCount: 0, packetResetTime: Date.now(),
      spawnProtectedUntil: Date.now() + 2000,
      input: { forward: false, backward: false, left: false, right: false, jump: false, sprint: false, crouch: false },
    };
    players.set(id, player);

    // Tell this player their id
    const joinPacket: PlayerJoinedPacket = { type: PacketType.PlayerJoined, player: { id, position: spawn, rotationY: 0, hp: MAX_HP, team: player.team, anim: 'idle', kills: 0, deaths: 0 }, mapName: MAPS[currentMapIndex] };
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
        const validOrigin = distSq < 4 ? o : player.position;
        const validDir = { x: d.x / dLen, y: d.y / dLen, z: d.z / dLen };

        // If client claims a hit, validate it
        if (packet.targetId && packet.bodyPart) {
          handleClientHit(player, validOrigin, validDir, packet.targetId, packet.bodyPart);
        } else {
          // No hit claim - still let server check (might catch something)
          handleShoot(player, validOrigin, validDir);
        }
        break;
      }
      case PacketType.Hello:
        if (typeof packet.username === 'string' && packet.username.length > 0) {
          player.username = packet.username.slice(0, 20).replace(/[<>"'&]/g, '');
        }
        break;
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
