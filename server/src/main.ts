import uWS from 'uWebSockets.js';
import { PacketType, ClientPacket, RoomInfo } from 'shared';
import { Room, PlayerData } from './Room.js';

const rooms = new Map<string, Room>();
let nextRoomId = 1;
const pendingClients = new Map<uWS.WebSocket<PlayerData>, { username: string }>();

// Default rooms for each map
const defaultRooms = [
  new Room(String(nextRoomId++), 'Test Map Server', 'test_map'),
  new Room(String(nextRoomId++), 'Dustfield Server', 'dustfield'),
  new Room(String(nextRoomId++), 'Bunker Server', 'bunker'),
];
for (const r of defaultRooms) rooms.set(r.id, r);
const defaultRoomIds = new Set(defaultRooms.map(r => r.id));

function listRooms(): RoomInfo[] {
  return Array.from(rooms.values()).map(r => ({
    id: r.id, name: r.name, mapName: r.mapName,
    playerCount: r.players.size, maxPlayers: r.maxPlayers,
  }));
}

function findOrCreateAvailableRoom(): Room {
  // Find room with space
  for (const r of rooms.values()) {
    if (r.players.size < r.maxPlayers) return r;
  }
  // Create new
  const room = new Room(String(nextRoomId++), `Room ${nextRoomId - 1}`, 'test_map');
  rooms.set(room.id, room);
  return room;
}

const app = uWS.App();

app.ws<PlayerData>('/*', {
  open: (ws) => {
    pendingClients.set(ws, { username: 'Player' });
    console.log('Client connected (pending)');
  },

  message: (ws, message) => {
    let packet: ClientPacket;
    try {
      packet = JSON.parse(Buffer.from(message).toString());
    } catch { return; }

    const userData = ws.getUserData();
    const room = rooms.get(userData.roomId);
    const player = room?.players.get(userData.id);

    // Handle pre-game packets
    if (!player) {
      const pending = pendingClients.get(ws);
      switch (packet.type) {
        case PacketType.Hello:
          if (pending) pending.username = (packet.username || 'Player').slice(0, 20).replace(/[<>"'&]/g, '');
          // Send room list instead of auto-join
          ws.send(JSON.stringify({ type: PacketType.RoomList, rooms: listRooms() }), false);
          break;
        case PacketType.ListRooms:
          ws.send(JSON.stringify({ type: PacketType.RoomList, rooms: listRooms() }), false);
          break;
        case PacketType.JoinRoom: {
          const targetRoom = rooms.get(packet.roomId);
          if (!targetRoom || targetRoom.players.size >= targetRoom.maxPlayers) {
            ws.send(JSON.stringify({ type: PacketType.RoomList, rooms: listRooms() }), false);
            break;
          }
          if (pending) {
            targetRoom.addPlayer(ws, pending.username);
            pendingClients.delete(ws);
          }
          break;
        }
        case PacketType.CreateRoom: {
          if (!pending) break;
          const newRoom = new Room(String(nextRoomId++), packet.name.slice(0, 20) || `Room ${nextRoomId}`, packet.mapName || 'test_map');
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

    // Rate limit
    const now = Date.now();
    if (now - player.packetResetTime > 1000) {
      player.packetCount = 0;
      player.packetResetTime = now;
    }
    player.packetCount++;
    if (player.packetCount > 100) return;

    if (!room) return;

    // In-game packets
    switch (packet.type) {
      case PacketType.PlayerInput:
        room.handleInput(player, packet);
        break;
      case PacketType.Shoot:
        room.handleShoot(player, packet);
        break;
      case PacketType.Ping:
        player.lastPingTime = Math.max(50, now - packet.t);
        ws.send(JSON.stringify({ type: PacketType.Pong, t: packet.t }), false);
        break;
      case PacketType.ListRooms:
        ws.send(JSON.stringify({ type: PacketType.RoomList, rooms: listRooms() }), false);
        break;
    }
  },

  close: (ws) => {
    const userData = ws.getUserData();
    const room = rooms.get(userData.roomId);
    if (room && userData.id) {
      room.removePlayer(userData.id);
      // Cleanup empty non-default rooms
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
