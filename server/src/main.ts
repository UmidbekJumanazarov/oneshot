import uWS from 'uWebSockets.js';
import { PacketType, ClientPacket, RoomInfo } from 'shared';
import { Room, PlayerData } from './Room.js';

const rooms = new Map<string, Room>();
let nextRoomId = 1;
const pendingClients = new Map<uWS.WebSocket<PlayerData>, { username: string; lastCreate: number }>();

const MAX_ROOMS = 32;

// Default rooms for each map (with AI bots to keep them lively)
const defaultRooms = [
  new Room(String(nextRoomId++), 'Test Map Server', 'test_map', 3),
  new Room(String(nextRoomId++), 'Dustfield Server', 'dustfield', 4),
  new Room(String(nextRoomId++), 'Bunker Server', 'bunker', 2),
  new Room(String(nextRoomId++), 'Iceworld Server', 'fy_iceworld', 5),
];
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

const app = uWS.App();

app.ws<PlayerData>('/*', {
  open: (ws) => {
    pendingClients.set(ws, { username: 'Player', lastCreate: 0 });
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
          ws.send(JSON.stringify({ type: PacketType.RoomList, rooms: listRooms() }), false);
          break;
        case PacketType.ListRooms:
          ws.send(JSON.stringify({ type: PacketType.RoomList, rooms: listRooms() }), false);
          break;
        case PacketType.JoinRoom: {
          const targetRoom = rooms.get(packet.roomId);
          console.log(`[JoinRoom] roomId=${packet.roomId} team=${packet.team} room=${!!targetRoom} size=${targetRoom?.players.size}/${targetRoom?.maxPlayers} pending=${!!pending}`);
          if (!targetRoom || targetRoom.players.size >= targetRoom.maxPlayers) {
            ws.send(JSON.stringify({ type: PacketType.RoomList, rooms: listRooms() }), false);
            break;
          }
          if (pending) {
            const requestedTeam = (packet.team === 0 || packet.team === 1) ? packet.team : undefined;
            targetRoom.addPlayer(ws, pending.username, requestedTeam);
            pendingClients.delete(ws);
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
          const allowedMaps = ['test_map', 'dustfield', 'bunker', 'fy_iceworld'];
          const mapName = allowedMaps.includes(packet.mapName) ? packet.mapName : 'test_map';
          // Validate duration - allow 5/10/20 minutes
          const allowedDurations = [5, 10, 20];
          const durationMin = allowedDurations.includes(packet.durationMin || 0) ? packet.durationMin! : 10;
          const newRoom = new Room(String(nextRoomId++), roomName, mapName, 0, durationMin * 60 * 1000);
          rooms.set(newRoom.id, newRoom);
          newRoom.addPlayer(ws, pending.username);
          pendingClients.delete(ws);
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
      case PacketType.Ping:
        if (typeof packet.t === 'number' && isFinite(packet.t)) {
          player.lastPingTime = Math.max(50, now - packet.t);
        }
        ws.send(JSON.stringify({ type: PacketType.Pong, t: packet.t }), false);
        break;
      case PacketType.ListRooms:
        ws.send(JSON.stringify({ type: PacketType.RoomList, rooms: listRooms() }), false);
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
    }
    pendingClients.delete(ws);
  },
});

app.listen('0.0.0.0', 9001, (token) => {
  if (token) {
    console.log('Server running on ws://0.0.0.0:9001');
    console.log(`Default rooms: ${defaultRooms.length} created`);
  } else {
    console.error('Failed to start server');
  }
});
