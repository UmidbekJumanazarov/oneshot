import uWS from 'uWebSockets.js';
import { PacketType, ClientPacket, RoomInfo } from 'shared';
import { Room, type PlayerData, MAPS, getMapsCatalog } from './Room.js';

const rooms = new Map<string, Room>();
let nextRoomId = 1;
const pendingClients = new Map<uWS.WebSocket<PlayerData>, { username: string; lastCreate: number }>();

const MAX_ROOMS = 32;

// Default rooms — one per discovered map (with AI bots)
function prettyName(map: string): string {
  return map.split(/[_-]/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}
const defaultRooms = MAPS.map(map => new Room(String(nextRoomId++), `${prettyName(map)} Server`, map, 4));
for (const r of defaultRooms) rooms.set(r.id, r);
const defaultRoomIds = new Set(defaultRooms.map(r => r.id));

function listRooms(): RoomInfo[] {
  return Array.from(rooms.values()).map(r => {
    let blue = 0, red = 0;
    for (const p of r.players.values()) {
      if (p.team === 0) blue++; else red++;
    }
    return {
      id: r.id, name: r.name, mapName: r.mapName,
      playerCount: r.players.size, maxPlayers: r.maxPlayers,
      blueCount: blue, redCount: red,
    };
  });
}

function sanitizeName(s: unknown, max: number): string {
  if (typeof s !== 'string') return '';
  return s.slice(0, max).replace(/[<>"'&]/g, '');
}

/**
 * Send the current room list to every client currently in the lobby
 * (i.e. not yet inside a room). Called whenever the room set or
 * any room's player count changes so users see new rooms / counts
 * without having to refresh.
 *
 * Throttled so a burst of changes (e.g. 10 players joining at once)
 * results in at most one broadcast per 100 ms.
 */
let pendingRoomListBroadcast = false;
function broadcastRoomList(): void {
  if (pendingRoomListBroadcast) return;
  pendingRoomListBroadcast = true;
  setTimeout(() => {
    pendingRoomListBroadcast = false;
    const payload = JSON.stringify({ type: PacketType.RoomList, rooms: listRooms(), maps: MAPS });
    for (const ws of pendingClients.keys()) {
      try { ws.send(payload, false); } catch { /* socket closed */ }
    }
  }, 100);
}

const app = uWS.App();

// Allowed client origins (set via env var, comma-separated)
// Empty = allow all (dev mode)
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',').map(s => s.trim()).filter(Boolean);

app.ws<PlayerData>('/*', {
  upgrade: (res, req, context) => {
    const origin = req.getHeader('origin');
    if (ALLOWED_ORIGINS.length > 0 && origin && !ALLOWED_ORIGINS.includes(origin)) {
      console.warn(`[server] rejected origin: ${origin}`);
      res.writeStatus('403').end();
      return;
    }
    res.upgrade<PlayerData>(
      {},
      req.getHeader('sec-websocket-key'),
      req.getHeader('sec-websocket-protocol'),
      req.getHeader('sec-websocket-extensions'),
      context,
    );
  },
  open: (ws) => {
    pendingClients.set(ws, { username: 'Player', lastCreate: 0 });
    // On connect, push the full maps catalog so the client can render
    // visual top-down previews in the create-room map picker without
    // per-map fetches. ~5 KB × N maps, sent once.
    try {
      ws.send(JSON.stringify({
        type: PacketType.MapsCatalog,
        maps: getMapsCatalog(),
        region: process.env.SERVER_REGION || 'LOCAL',
      }), false);
    } catch (e) {
      console.warn('[server] failed to send MapsCatalog on open:', e);
    }
  },

  message: (ws, message, isBinary) => {
    let packet: ClientPacket;
    try {
      if (isBinary) {
        // Binary not used from client→server yet, but support if needed
        return;
      }
      packet = JSON.parse(Buffer.from(message).toString()) as ClientPacket;
    } catch { return; }
    if (!packet || typeof packet !== 'object' || typeof packet.type !== 'string') return;

    const userData = ws.getUserData();
    const room = userData.roomId ? rooms.get(userData.roomId) : undefined;
    const player = room && userData.id ? room.players.get(userData.id) : undefined;

    // Pre-game packets
    if (!player) {
      const pending = pendingClients.get(ws);
      switch (packet.type) {
        case PacketType.Hello:
          if (pending) pending.username = sanitizeName(packet.username, 20) || 'Player';
          ws.send(JSON.stringify({ type: PacketType.RoomList, rooms: listRooms(), maps: MAPS }), false);
          break;
        case PacketType.ListRooms:
          ws.send(JSON.stringify({ type: PacketType.RoomList, rooms: listRooms(), maps: MAPS }), false);
          break;
        case PacketType.JoinRoom: {
          const targetRoom = rooms.get(packet.roomId);
          console.log(`[JoinRoom] roomId=${packet.roomId} team=${packet.team} room=${!!targetRoom} size=${targetRoom?.players.size}/${targetRoom?.maxPlayers} pending=${!!pending}`);
          if (!targetRoom || targetRoom.players.size >= targetRoom.maxPlayers) {
            ws.send(JSON.stringify({ type: PacketType.RoomList, rooms: listRooms(), maps: MAPS }), false);
            break;
          }
          if (pending) {
            const requestedTeam = (packet.team === 0 || packet.team === 1) ? packet.team : undefined;
            targetRoom.addPlayer(ws, pending.username, requestedTeam);
            pendingClients.delete(ws);
            broadcastRoomList();
          }
          break;
        }
        case PacketType.CreateRoom: {
          if (!pending) break;
          const now = Date.now();
          // Rate limit: 1 create per 3s per client
          if (now - pending.lastCreate < 3000) break;
          pending.lastCreate = now;
          // Cap total rooms
          if (rooms.size >= MAX_ROOMS) break;

          const roomName = sanitizeName(packet.name, 20) || `Room ${nextRoomId}`;
          const mapName = MAPS.includes(packet.mapName) ? packet.mapName : MAPS[0];
          // Validate duration - allow 5/10/20 minutes
          const allowedDurations = [5, 10, 20];
          const durationMin = allowedDurations.includes(packet.durationMin || 0) ? packet.durationMin! : 10;
          // hpRegen defaults to true if not specified (modern feel).
          const hpRegen = packet.hpRegen !== false;
          const newRoom = new Room(String(nextRoomId++), roomName, mapName, 0, durationMin * 60 * 1000, hpRegen);
          rooms.set(newRoom.id, newRoom);
          newRoom.addPlayer(ws, pending.username);
          pendingClients.delete(ws);
          broadcastRoomList();
          break;
        }
        case PacketType.Ping:
          ws.send(JSON.stringify({ type: PacketType.Pong, t: packet.t }), false);
          break;
      }
      return;
    }

    // Rate limit (in-game)
    const now = Date.now();
    if (now - player.packetResetTime > 1000) {
      player.packetCount = 0;
      player.packetResetTime = now;
    }
    player.packetCount++;
    if (player.packetCount > 100) return;

    if (!room) return;

    switch (packet.type) {
      case PacketType.PlayerInput:
        room.handleInput(player, packet);
        break;
      case PacketType.Shoot:
        room.handleShoot(player, packet);
        break;
      case PacketType.Reload:
        room.handleReload(player);
        break;
      case PacketType.SetSkin:
        if (typeof packet.skin === 'string' && packet.skin.length < 32) {
          player.skin = packet.skin;
        }
        break;
      case PacketType.ChooseTeam: {
        if (typeof packet.team === 'number' && room) {
          const ok = room.chooseTeam(player.id, packet.team);
          if (!ok) {
            // Reject — tell client current team so UI stays in sync
            ws.send(JSON.stringify({
              type: PacketType.ChooseTeam,
              team: player.team,
            }), false);
          }
        }
        break;
      }
      case PacketType.Ping:
        if (typeof packet.t === 'number' && isFinite(packet.t)) {
          player.lastPingTime = Math.max(50, now - packet.t);
        }
        ws.send(JSON.stringify({ type: PacketType.Pong, t: packet.t }), false);
        break;
      case PacketType.ListRooms:
        ws.send(JSON.stringify({ type: PacketType.RoomList, rooms: listRooms(), maps: MAPS }), false);
        break;
    }
  },

  close: (ws) => {
    const userData = ws.getUserData();
    const room = userData.roomId ? rooms.get(userData.roomId) : undefined;
    if (room && userData.id) {
      room.removePlayer(userData.id);
      if (room.players.size === 0 && !defaultRoomIds.has(room.id)) {
        room.destroy();
        rooms.delete(room.id);
      }
      broadcastRoomList();
    }
    pendingClients.delete(ws);
  },
});

const PORT = parseInt(process.env.PORT || '9001', 10);
app.listen('0.0.0.0', PORT, (token) => {
  if (token) {
    console.log(`Server running on ws://0.0.0.0:${PORT}`);
    if (ALLOWED_ORIGINS.length > 0) {
      console.log(`Origin whitelist: ${ALLOWED_ORIGINS.join(', ')}`);
    } else {
      console.log('Origin whitelist: OFF (dev mode - allowing all)');
    }
    console.log(`Default rooms: ${defaultRooms.length} created`);
  } else {
    console.error('Failed to start server');
  }
});
