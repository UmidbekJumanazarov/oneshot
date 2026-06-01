import uWS from 'uWebSockets.js';
import { PacketType, ClientPacket, RoomInfo } from 'shared';
import { Room, type PlayerData, MAPS, getMapsCatalog } from './Room.js';

const rooms = new Map<string, Room>();
let nextRoomId = 1;
const pendingClients = new Map<uWS.WebSocket<PlayerData>, { username: string; lastCreate: number }>();

const MAX_ROOMS = 32;

// ─── DDoS / FLOOD PROTECTION ─────────────────────────────────────────
// Goal: stop a single IP from spamming connect/disconnect or holding too
// many sockets open. Also cap CreateRoom rate so a malicious client can't
// fill the rooms map (the per-room MAX_ROOMS already exists, this is the
// faster pre-check).
const MAX_CONNECTIONS_PER_IP = 5;       // simultaneous open sockets
const CONNECT_BURST_LIMIT    = 8;       // connects allowed per window
const CONNECT_BURST_WINDOW_MS = 10_000; // …in 10 seconds
const TEMP_BAN_MS            = 60_000;  // 1-minute ban after burst trip
const PACKETS_PER_SEC_LOBBY  = 30;      // pre-room WS message rate cap

/** Live connection count per IP. Incremented in upgrade, decremented in
 *  close. */
const connsByIp = new Map<string, number>();
/** Sliding-window connect timestamps (ms) per IP, trimmed each upgrade. */
const connectTimes = new Map<string, number[]>();
/** Banned IPs and their unban-at timestamps. */
const tempBans = new Map<string, number>();

function ipFromRes(res: uWS.HttpResponse): string {
  // uWS gives the address as binary; the helper returns "ip:port" (or just
  // "ip" for IPv4). Strip the port for stable keying.
  const addr = Buffer.from(res.getRemoteAddressAsText()).toString();
  const colon = addr.lastIndexOf(':');
  return colon >= 0 ? addr.slice(0, colon) : addr;
}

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

    // ── Per-IP flood protection ───────────────────────────────────
    const ip = ipFromRes(res);
    const now = Date.now();

    // Clear expired bans first.
    const bannedUntil = tempBans.get(ip);
    if (bannedUntil) {
      if (now < bannedUntil) {
        console.warn(`[server] banned IP ${ip} tried to connect (${Math.ceil((bannedUntil - now) / 1000)}s left)`);
        res.writeStatus('429').end();
        return;
      }
      tempBans.delete(ip);
    }

    // Concurrent-connections cap.
    const activeNow = connsByIp.get(ip) || 0;
    if (activeNow >= MAX_CONNECTIONS_PER_IP) {
      console.warn(`[server] IP ${ip} hit MAX_CONNECTIONS_PER_IP=${MAX_CONNECTIONS_PER_IP}`);
      res.writeStatus('429').end();
      return;
    }

    // Burst detection: count connects in the last window.
    let times = connectTimes.get(ip);
    if (!times) { times = []; connectTimes.set(ip, times); }
    // Trim entries older than the window.
    while (times.length && now - times[0] > CONNECT_BURST_WINDOW_MS) times.shift();
    if (times.length >= CONNECT_BURST_LIMIT) {
      // Trip the temp-ban.
      tempBans.set(ip, now + TEMP_BAN_MS);
      console.warn(`[server] IP ${ip} burst-banned for ${TEMP_BAN_MS / 1000}s ` +
                   `(${times.length} connects in ${CONNECT_BURST_WINDOW_MS / 1000}s)`);
      res.writeStatus('429').end();
      return;
    }
    times.push(now);
    connsByIp.set(ip, activeNow + 1);

    res.upgrade<PlayerData>(
      { ip } as PlayerData & { ip: string },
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
      // Lobby packet rate limit: cap at PACKETS_PER_SEC_LOBBY per second.
      // Without this a malicious client could spam ListRooms / JoinRoom.
      // Counts kept on the pending entry so they reset when the client
      // upgrades into a room (in-game has its own per-Player rate limit).
      if (pending) {
        const p = pending as { username: string; lastCreate: number; pktCount?: number; pktResetAt?: number };
        const nowMs = Date.now();
        if (!p.pktResetAt || nowMs - p.pktResetAt > 1000) {
          p.pktCount = 0;
          p.pktResetAt = nowMs;
        }
        p.pktCount = (p.pktCount || 0) + 1;
        if (p.pktCount > PACKETS_PER_SEC_LOBBY) {
          // Silently drop — client misbehaving. After enough drops they'll
          // give up; persistent abusers get cut by the connect-burst ban.
          return;
        }
      }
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
    // Release the per-IP connection slot so the same client can reconnect.
    if (userData.ip) {
      const left = (connsByIp.get(userData.ip) || 1) - 1;
      if (left <= 0) connsByIp.delete(userData.ip);
      else connsByIp.set(userData.ip, left);
    }
  },
});

const PORT = parseInt(process.env.PORT || '9001', 10);
// Periodically prune stale entries from the rate-limit maps so they
// don't grow without bound. Once per minute is plenty.
setInterval(() => {
  const now = Date.now();
  for (const [ip, until] of tempBans) if (now >= until) tempBans.delete(ip);
  for (const [ip, times] of connectTimes) {
    while (times.length && now - times[0] > CONNECT_BURST_WINDOW_MS) times.shift();
    if (times.length === 0 && !connsByIp.has(ip)) connectTimes.delete(ip);
  }
}, 60_000);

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
