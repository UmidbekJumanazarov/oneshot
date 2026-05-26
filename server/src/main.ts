import uWS from 'uWebSockets.js';
import { PacketType, ClientPacket, RoomInfo } from 'shared';
import { Room, PlayerData } from './Room.js';

const rooms = new Map<string, Room>();
let nextRoomId = 1;
const pendingClients = new Map<uWS.WebSocket<PlayerData>, { username: string }>();

// Default room
const defaultRoom = new Room(String(nextRoomId++), 'Public Server', 'test_map');
rooms.set(defaultRoom.id, defaultRoom);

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
          // Auto-join: assign to first available room
          if (pending) {
            const targetRoom = findOrCreateAvailableRoom();
            targetRoom.addPlayer(ws, pending.username);
            pendingClients.delete(ws);
          }
          break;
        case PacketType.ListRooms:
          ws.send(JSON.stringify({ type: PacketType.RoomList, rooms: listRooms() }), false);
          break;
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
      if (room.players.size === 0 && room.id !== defaultRoom.id) {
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
    console.log(`Default room: ${defaultRoom.id} (${defaultRoom.name}) on map ${defaultRoom.mapName}`);
  } else {
    console.error('Failed to start server');
  }
});
