import './env.js';
import uWS from 'uWebSockets.js';
import jwt from 'jsonwebtoken';
import { decode } from '@msgpack/msgpack';
import { OAuth2Client } from 'google-auth-library';
import { PacketType, ClientPacket, RoomInfo, SPECTATOR_TEAM, SKIN_PRICES, TICK_RATE } from 'shared';
import { Room, type PlayerData, MAPS, getMapsCatalog } from './Room.js';
import { User, initDb } from './db.js';

const rooms = new Map<string, Room>();
let nextRoomId = 1;
const pendingClients = new Map<uWS.WebSocket<PlayerData>, { username: string; lastCreate: number }>();

const MAX_ROOMS = 32;

// ─── DDoS / FLOOD PROTECTION ─────────────────────────────────────────
// Goal: stop a single IP from spamming connect/disconnect or holding too
// many sockets open. Also cap CreateRoom rate so a malicious client can't
// fill the rooms map (the per-room MAX_ROOMS already exists, this is the
// faster pre-check).
const MAX_CONNECTIONS_PER_IP = 30;       // simultaneous open sockets (accommodates computer clubs)
const CONNECT_BURST_LIMIT    = 35;       // connects allowed per window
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

function ipFromRes(res: uWS.HttpResponse, req?: uWS.HttpRequest): string {
  if (req) {
    const xForwardedFor = req.getHeader('x-forwarded-for');
    if (xForwardedFor) {
      const comma = xForwardedFor.indexOf(',');
      const ip = comma >= 0 ? xForwardedFor.slice(0, comma).trim() : xForwardedFor.trim();
      if (ip) return ip;
    }
    const xRealIp = req.getHeader('x-real-ip');
    if (xRealIp) return xRealIp.trim();
  }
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

const JWT_SECRET = process.env.JWT_SECRET || 'oneshot-secret-key-12345';
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const googleAuthClient = new OAuth2Client(GOOGLE_CLIENT_ID);

initDb().then(() => {
  console.log('[db] Database initialized successfully');
}).catch(err => {
  console.error('[db] Database initialization failed:', err);
});

function readJsonBody(res: uWS.HttpResponse, cb: (body: any) => void, errCb: () => void) {
  let buffer: Buffer | null = null;
  res.onData((ab, isLast) => {
    const chunk = Buffer.from(ab);
    if (buffer) {
      buffer = Buffer.concat([buffer, chunk]);
    } else {
      buffer = chunk;
    }
    if (isLast) {
      try {
        const json = JSON.parse(buffer.toString());
        cb(json);
      } catch {
        errCb();
      }
    }
  });
  res.onAborted(errCb);
}

app.post('/api/auth/google', (res, req) => {
  res.writeHeader('Content-Type', 'application/json');
  res.writeHeader('Access-Control-Allow-Origin', '*');
  readJsonBody(res, async (body) => {
    const googleToken = body.credential;
    if (!googleToken) {
      res.cork(() => {
        res.writeStatus('400 Bad Request').end(JSON.stringify({ error: 'Missing credential token' }));
      });
      return;
    }
    try {
      const ticket = await googleAuthClient.verifyIdToken({
        idToken: googleToken,
        audience: GOOGLE_CLIENT_ID,
      });
      const payload = ticket.getPayload();
      if (!payload || !payload.sub || !payload.email) {
        res.cork(() => {
          res.writeStatus('400 Bad Request').end(JSON.stringify({ error: 'Invalid token payload' }));
        });
        return;
      }

      const googleId = payload.sub;
      const email = payload.email;
      let username = payload.name || email.split('@')[0];

      // Find or create user
      let user = await User.findOne({ googleId });
      if (!user) {
        // Enforce unique username
        let finalUsername = username;
        let count = 1;
        while (await User.findOne({ username: finalUsername })) {
          finalUsername = `${username}${count++}`;
        }
        user = await User.create({
          googleId,
          email,
          username: finalUsername,
        });
        console.log(`[auth] Registered new Google user: ${finalUsername} (${email})`);
      }

      const token = jwt.sign({ username: user.username }, JWT_SECRET, { expiresIn: '7d' });
      res.cork(() => {
        res.writeStatus('200 OK').end(JSON.stringify({ token, username: user.username, avatar: user.avatar }));
      });
    } catch (err) {
      console.error('[auth] Google auth error:', err);
      res.cork(() => {
        res.writeStatus('401').end(JSON.stringify({ error: 'Invalid Google token' }));
      });
    }
  }, () => {
    res.cork(() => {
      res.writeStatus('400').end(JSON.stringify({ error: 'Invalid request body' }));
    });
  });
});

app.get('/api/me', (res, req) => {
  res.writeHeader('Content-Type', 'application/json');
  res.writeHeader('Access-Control-Allow-Origin', '*');
  const auth = req.getHeader('authorization');
  if (!auth || !auth.startsWith('Bearer ')) {
    res.writeStatus('401 Unauthorized').end(JSON.stringify({ error: 'Missing or malformed authorization token' }));
    return;
  }
  const token = auth.slice(7);
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as { username: string };
    res.onAborted(() => {});
    User.findOne({ username: decoded.username })
      .then(user => {
        if (!user) {
          res.cork(() => {
            res.writeStatus('404').end(JSON.stringify({ error: 'User not found' }));
          });
        } else {
          const stats = user.stats || {};
          res.cork(() => {
            res.writeStatus('200 OK').end(JSON.stringify({
              username: user.username,
              kills: stats.kills || 0,
              deaths: stats.deaths || 0,
              wins: stats.wins || 0,
              losses: stats.losses || 0,
              playtime_seconds: stats.playtimeSeconds || 0,
              shots_fired: stats.shotsFired || 0,
              shots_hit: stats.shotsHit || 0,
              headshots: stats.headshots || 0,
              coins: (user as any).coins ?? 500,
              purchasedSkins: (user as any).purchasedSkins || ['default'],
            }));
          });
        }
      })
      .catch(err => {
        console.error('[db] get me failed:', err);
        res.cork(() => {
          res.writeStatus('500').end(JSON.stringify({ error: 'Database query failed' }));
        });
      });
  } catch {
    res.writeStatus('401').end(JSON.stringify({ error: 'Invalid token' }));
  }
});

app.get('/api/maps', (res, req) => {
  res.writeHeader('Content-Type', 'application/json');
  res.writeHeader('Access-Control-Allow-Origin', '*');
  res.writeHeader('Cache-Control', 'public, max-age=3600');
  res.end(JSON.stringify(getMapsCatalog()));
});

app.get('/api/leaderboard', (res, req) => {
  res.writeHeader('Content-Type', 'application/json');
  res.writeHeader('Access-Control-Allow-Origin', '*');
  res.onAborted(() => {});

  User.find({})
    .sort({ 'stats.kills': -1 })
    .limit(20)
    .then(users => {
      const list = users.map((u, index) => {
        const stats = u.stats || {};
        return {
          rank: index + 1,
          username: u.username,
          kills: stats.kills || 0,
          deaths: stats.deaths || 0,
          wins: stats.wins || 0,
          losses: stats.losses || 0,
          avatar: u.avatar || 'bottts',
        };
      });
      res.cork(() => {
        res.writeStatus('200 OK').end(JSON.stringify(list));
      });
    })
    .catch(err => {
      console.error('[leaderboard] failed to fetch:', err);
      res.cork(() => {
        res.writeStatus('500').end(JSON.stringify({ error: 'Database query failed' }));
      });
    });
});

app.post('/api/skins/buy', (res, req) => {
  res.writeHeader('Content-Type', 'application/json');
  res.writeHeader('Access-Control-Allow-Origin', '*');
  const auth = req.getHeader('authorization');
  if (!auth || !auth.startsWith('Bearer ')) {
    res.writeStatus('401 Unauthorized').end(JSON.stringify({ error: 'Missing or malformed authorization token' }));
    return;
  }
  const token = auth.slice(7);
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as { username: string };
    res.onAborted(() => {});
    readJsonBody(res, async (body) => {
      const skinId = body.skin;
      if (!skinId || typeof skinId !== 'string') {
        res.cork(() => {
          res.writeStatus('400').end(JSON.stringify({ error: 'Missing skin ID' }));
        });
        return;
      }

      const price = SKIN_PRICES[skinId];
      if (price === undefined) {
        res.cork(() => {
          res.writeStatus('400').end(JSON.stringify({ error: 'Invalid skin ID' }));
        });
        return;
      }

      try {
        const user = await User.findOne({ username: decoded.username });
        if (!user) {
          res.cork(() => {
            res.writeStatus('404').end(JSON.stringify({ error: 'User not found' }));
          });
          return;
        }

        const purchasedSkins = (user as any).purchasedSkins || ['default'];
        if (purchasedSkins.includes(skinId)) {
          res.cork(() => {
            res.writeStatus('400').end(JSON.stringify({ error: 'Skin already purchased' }));
          });
          return;
        }

        const coins = (user as any).coins ?? 500;
        if (coins < price) {
          res.cork(() => {
            res.writeStatus('400').end(JSON.stringify({ error: 'Insufficient coins' }));
          });
          return;
        }

        (user as any).coins = coins - price;
        if (!(user as any).purchasedSkins) {
          (user as any).purchasedSkins = ['default'];
        }
        (user as any).purchasedSkins.push(skinId);
        await user.save();

        res.cork(() => {
          res.writeStatus('200 OK').end(JSON.stringify({
            message: 'Purchase successful',
            coins: (user as any).coins,
            purchasedSkins: (user as any).purchasedSkins,
          }));
        });
      } catch (err) {
        console.error('[db] skin purchase database error:', err);
        res.cork(() => {
          res.writeStatus('500').end(JSON.stringify({ error: 'Database transaction failed' }));
        });
      }
    }, () => {
      res.cork(() => {
        res.writeStatus('400').end(JSON.stringify({ error: 'Invalid request body' }));
      });
    });
  } catch {
    res.writeStatus('401').end(JSON.stringify({ error: 'Invalid token' }));
  }
});


app.post('/api/user/avatar', (res, req) => {
  res.writeHeader('Content-Type', 'application/json');
  res.writeHeader('Access-Control-Allow-Origin', '*');
  const auth = req.getHeader('authorization');
  if (!auth || !auth.startsWith('Bearer ')) {
    res.writeStatus('401 Unauthorized').end(JSON.stringify({ error: 'Missing or malformed authorization token' }));
    return;
  }
  const token = auth.slice(7);
  let aborted = false;
  res.onAborted(() => { aborted = true; });

  readJsonBody(res, async (body) => {
    if (aborted) return;
    try {
      const decoded = jwt.verify(token, JWT_SECRET) as { username: string };
      if (!decoded || !decoded.username) throw new Error();
      
      const avatar = body.avatar;
      if (typeof avatar !== 'string') {
        if (!aborted) res.writeStatus('400 Bad Request').end(JSON.stringify({ error: 'Invalid avatar' }));
        return;
      }
      
      const { User } = await import('./db.js');
      await User.updateOne({ username: decoded.username }, { $set: { avatar } });
      if (!aborted) res.writeStatus('200 OK').end(JSON.stringify({ success: true }));
    } catch {
      if (!aborted) res.writeStatus('401 Unauthorized').end(JSON.stringify({ error: 'Invalid token' }));
    }
  }, () => {
    if (!aborted) res.writeStatus('400 Bad Request').end(JSON.stringify({ error: 'Invalid JSON' }));
  });
});

app.post('/api/user/update-username', (res, req) => {
  res.writeHeader('Content-Type', 'application/json');
  res.writeHeader('Access-Control-Allow-Origin', '*');
  const auth = req.getHeader('authorization');
  if (!auth || !auth.startsWith('Bearer ')) {
    res.writeStatus('401 Unauthorized').end(JSON.stringify({ error: 'Missing or malformed authorization token' }));
    return;
  }
  const token = auth.slice(7);
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as { username: string };
    res.onAborted(() => {});
    readJsonBody(res, async (body) => {
      let newUsername = sanitizeName(body.username, 16).trim();
      if (!newUsername || newUsername.length < 3) {
        res.cork(() => {
          res.writeStatus('400').end(JSON.stringify({ error: 'Username must be at least 3 characters' }));
        });
        return;
      }
      try {
        const existing = await User.findOne({ username: { $regex: new RegExp(`^${newUsername}$`, 'i') } });
        if (existing) {
          res.cork(() => {
            res.writeStatus('400').end(JSON.stringify({ error: 'Username is already taken' }));
          });
          return;
        }
        const user = await User.findOneAndUpdate(
          { username: decoded.username },
          { username: newUsername },
          { new: true }
        );
        if (!user) {
          res.cork(() => {
            res.writeStatus('404').end(JSON.stringify({ error: 'User not found' }));
          });
          return;
        }
        const newToken = jwt.sign({ username: user.username }, JWT_SECRET, { expiresIn: '7d' });
        res.cork(() => {
          res.writeStatus('200 OK').end(JSON.stringify({ token: newToken, username: user.username }));
        });
      } catch (err) {
        console.error('[db] Update username failed:', err);
        res.cork(() => {
          res.writeStatus('500').end(JSON.stringify({ error: 'Database update failed' }));
        });
      }
    }, () => {
      res.cork(() => {
        res.writeStatus('400').end(JSON.stringify({ error: 'Invalid request body' }));
      });
    });
  } catch {
    res.writeStatus('401').end(JSON.stringify({ error: 'Invalid token' }));
  }
});

app.options('/*', (res, req) => {
  res.writeHeader('Access-Control-Allow-Origin', '*');
  res.writeHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.writeHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.end();
});

// Allowed client origins (set via env var, comma-separated)
// Empty = allow all (dev mode)
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',').map(s => s.trim()).filter(Boolean);

app.ws<PlayerData>('/*', {
  compression: uWS.DISABLED,
  maxPayloadLength: 64 * 1024,
  upgrade: (res, req, context) => {
    const origin = req.getHeader('origin');
    if (ALLOWED_ORIGINS.length > 0 && origin && !ALLOWED_ORIGINS.includes(origin)) {
      console.warn(`[server] rejected origin: ${origin}`);
      res.writeStatus('403').end();
      return;
    }

    // ── Per-IP flood protection ───────────────────────────────────
    const ip = ipFromRes(res, req);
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
        type: PacketType.ServerInfo,
        region: process.env.SERVER_REGION || 'LOCAL',
        tickRate: TICK_RATE,
      }), false);
    } catch (e) {
      console.warn('[server] failed to send MapsCatalog on open:', e);
    }
  },

  message: (ws, message, isBinary) => {
    let packet: ClientPacket;
    try {
      if (isBinary) {
        packet = decode(new Uint8Array(message)) as ClientPacket;
      } else {
        packet = JSON.parse(Buffer.from(message).toString()) as ClientPacket;
      }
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
        case PacketType.Hello: {
          const rawToken = packet.token;
          let verifiedUsername = sanitizeName(packet.username, 20) || 'Player';
          if (verifiedUsername === 'undefined' || verifiedUsername === 'null') {
            verifiedUsername = 'Player';
          }
          
          if (rawToken) {
            ws.getUserData().token = rawToken;
            if (!rawToken.startsWith('guest_')) {
              try {
                const decoded = jwt.verify(rawToken, JWT_SECRET) as { username: string };
                if (decoded && decoded.username && decoded.username !== 'undefined' && decoded.username !== 'null') {
                  verifiedUsername = decoded.username;
                }
              } catch (e) {
                console.warn('[auth] invalid JWT token in Hello, treating as guest');
              }
            }
          }
          
          if (pending) pending.username = verifiedUsername;

          // Check if there is an existing player (active or disconnected) in any room with this token.
          // If found:
          //   - If active, we kick the old socket with code 4000 to prevent duplicate playing.
          //   - Send a ReconnectOffer to the new connection.
          let offerSent = false;
          if (rawToken) {
            // First check other clients in the lobby (pendingClients)
            for (const [otherWs, otherPending] of pendingClients.entries()) {
              if (otherWs !== ws && otherWs.getUserData().token === rawToken) {
                console.log(`[auth] Duplicate lobby connection detected for ${otherPending.username}. Kicking.`);
                otherWs.getUserData().intentionalLeave = true;
                otherWs.end(4000, 'duplicate_login');
                pendingClients.delete(otherWs);
              }
            }

            // Then check rooms
            let foundPlayer: any = null;
            let foundRoom: Room | null = null;
            for (const r of rooms.values()) {
              for (const p of r.players.values()) {
                if (p.token === rawToken) {
                  foundPlayer = p;
                  foundRoom = r;
                  break;
                }
              }
              if (foundPlayer) break;
            }

            if (foundPlayer && foundRoom) {
              if (foundPlayer.ws !== null) {
                console.log(`[reconnect] Duplicate connection detected for player ${foundPlayer.username} in Room ${foundRoom.id}. Kicking old connection.`);
                const oldWs = foundPlayer.ws;
                oldWs.getUserData().intentionalLeave = true;
                oldWs.end(4000, 'duplicate_login');
                foundPlayer.ws = null;
              }

              console.log(`[reconnect] Offering reconnect to ${foundPlayer.username} for Room ${foundRoom.id}`);
              // Store the pending player + room on userData so ReconnectAccept can find them
              userData.pendingReconnectPlayerId = foundPlayer.id;
              userData.pendingReconnectRoomId = foundRoom.id;
              ws.send(JSON.stringify({
                type: PacketType.ReconnectOffer,
                roomId: foundRoom.id,
                roomName: foundRoom.name,
                mapName: foundRoom.mapName,
              }), false);
              // Always also send the room list so the lobby is populated
              ws.send(JSON.stringify({ type: PacketType.RoomList, rooms: listRooms(), maps: MAPS }), false);
              offerSent = true;
            }
          }

          if (!offerSent) {
            ws.send(JSON.stringify({ type: PacketType.RoomList, rooms: listRooms(), maps: MAPS }), false);
          }
          break;
        }
        case PacketType.ListRooms:
          ws.send(JSON.stringify({ type: PacketType.RoomList, rooms: listRooms(), maps: MAPS }), false);
          break;
        case PacketType.ReconnectAccept: {
          // Client accepted reconnect offer — resume the player in their room
          const pendingRoomId = (userData as any).pendingReconnectRoomId as string | undefined;
          const pendingPlayerId = (userData as any).pendingReconnectPlayerId as string | undefined;
          const pendingRoom = pendingRoomId ? rooms.get(pendingRoomId) : undefined;
          const pendingPlayer = pendingRoom && pendingPlayerId ? pendingRoom.players.get(pendingPlayerId) : undefined;
          if (pendingPlayer && pendingRoom) {
            console.log(`[reconnect] Player ${pendingPlayer.username} (ID: ${pendingPlayer.id}) accepted reconnect to Room ${pendingRoom.id}`);
            // Cancel the 30s removal timeout
            if (pendingPlayer.reconnectTimeout) {
              clearTimeout(pendingPlayer.reconnectTimeout);
              pendingPlayer.reconnectTimeout = undefined;
            }
            pendingPlayer.ws = ws;
            // CRITICAL: Reset lastSeq to 0 so the server doesn't reject inputs if the 
            // user reconnected by reloading the page (which resets their seq to 0).
            pendingPlayer.lastSeq = 0;
            pendingPlayer.input.forward = false;
            pendingPlayer.input.backward = false;
            pendingPlayer.input.left = false;
            pendingPlayer.input.right = false;
            pendingPlayer.input.jump = false;
            ws.getUserData().id = pendingPlayer.id;
            ws.getUserData().roomId = pendingRoom.id;
            delete (userData as any).pendingReconnectPlayerId;
            delete (userData as any).pendingReconnectRoomId;
            pendingClients.delete(ws);
            const joinPacket = {
              type: PacketType.PlayerJoined,
              player: {
                id: pendingPlayer.id,
                position: pendingPlayer.position,
                rotationY: pendingPlayer.rotationY,
                hp: pendingPlayer.hp,
                team: pendingPlayer.team,
                anim: 'idle',
                kills: pendingPlayer.kills,
                deaths: pendingPlayer.deaths,
                username: pendingPlayer.username,
                isBot: pendingPlayer.isBot,
              },
              metadata: {
                username: pendingPlayer.username,
                avatar: pendingPlayer.avatar || '',
                skin: pendingPlayer.skin || 'default',
                country: pendingPlayer.country || 'XX',
                team: pendingPlayer.team,
                isBot: pendingPlayer.isBot,
              },
              mapName: pendingRoom.mapName,
              mapData: pendingRoom.mapData,
            };
            ws.send(JSON.stringify(joinPacket), false);
            broadcastRoomList();
          } else {
            // Room or player gone (timeout expired) — fall back to lobby
            ws.send(JSON.stringify({ type: PacketType.RoomList, rooms: listRooms(), maps: MAPS }), false);
          }
          break;
        }
        case PacketType.JoinRoom: {
          const targetRoom = rooms.get(packet.roomId);
          console.log(`[JoinRoom] roomId=${packet.roomId} team=${packet.team} room=${!!targetRoom} size=${targetRoom?.players.size}/${targetRoom?.maxPlayers} pending=${!!pending}`);
          if (!targetRoom || targetRoom.players.size >= targetRoom.maxPlayers) {
            ws.send(JSON.stringify({ type: PacketType.RoomList, rooms: listRooms(), maps: MAPS }), false);
            break;
          }
          if (pending) {
            const requestedTeam = (packet.team === 0 || packet.team === 1) ? packet.team : undefined;
            targetRoom.addPlayer(ws, pending.username, requestedTeam, packet.avatar);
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
        case PacketType.LeaveRoom: {
          // User clicked "Leave Room" in the reconnect modal.
          // Remove the pending reconnect player immediately.
          const prRoomId = userData.pendingReconnectRoomId;
          const prPlayerId = userData.pendingReconnectPlayerId;
          const prRoom = prRoomId ? rooms.get(prRoomId) : undefined;
          const prPlayer = prRoom && prPlayerId ? prRoom.players.get(prPlayerId) : undefined;
          if (prPlayer && prRoom) {
            console.log(`[reconnect] Player ${prPlayer.username} declined reconnect. Removing from Room ${prRoom.id}.`);
            if (prPlayer.reconnectTimeout) {
              clearTimeout(prPlayer.reconnectTimeout);
              prPlayer.reconnectTimeout = undefined;
            }
            prRoom.removePlayer(prPlayer.id);
            if (prRoom.players.size === 0 && !defaultRoomIds.has(prRoom.id)) {
              prRoom.destroy();
              rooms.delete(prRoom.id);
            }
            broadcastRoomList();
          }
          userData.pendingReconnectPlayerId = undefined;
          userData.pendingReconnectRoomId = undefined;
          // Send updated room list so lobby shows all rooms
          ws.send(JSON.stringify({ type: PacketType.RoomList, rooms: listRooms(), maps: MAPS }), false);
          break;
        }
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
          if (packet.skin === 'default') {
            player.skin = 'default';
            room.broadcastMetadata(player);
          } else if (player.token && player.token.startsWith('guest_')) {
            player.skin = 'default';
            room.broadcastMetadata(player);
          } else {
            const skinToSet = packet.skin;
            const targetPlayerId = player.id;
            const targetRoomId = room.id;
            User.findOne({ username: player.username }).then(user => {
              const currentRoom = rooms.get(targetRoomId);
              const currentPlayer = currentRoom?.players.get(targetPlayerId);
              if (currentPlayer) {
                const purchased = (user as any)?.purchasedSkins || ['default'];
                if (purchased.includes(skinToSet)) {
                  currentPlayer.skin = skinToSet;
                  player.skin = skinToSet; // update outer scope ref too
                } else {
                  console.warn(`[skins] Player ${currentPlayer.username} unauthorized skin ${skinToSet}`);
                  currentPlayer.skin = 'default';
                  player.skin = 'default';
                }
                currentRoom?.broadcastMetadata(currentPlayer);
              }
            }).catch(err => {
              console.error('[skins] error checking skin purchase', err);
            });
          }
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
        if (typeof packet.ping === 'number' && isFinite(packet.ping) && packet.ping >= 0) {
          player.lastPingTime = packet.ping;
        } else {
          // Fallback if ping field is missing or first ping
          player.lastPingTime = 50;
        }
        ws.send(JSON.stringify({ type: PacketType.Pong, t: packet.t }), false);
        break;
      case PacketType.ListRooms:
        ws.send(JSON.stringify({ type: PacketType.RoomList, rooms: listRooms(), maps: MAPS }), false);
        break;
      case PacketType.LeaveRoom: {
        // Player intentionally left — remove immediately, no reconnect window.
        console.log(`[server] Player ${player.username} (ID: ${player.id}) intentionally left Room ${room.id}.`);
        // Cancel any stale reconnect timeout that might have been set
        if (player.reconnectTimeout) {
          clearTimeout(player.reconnectTimeout);
          player.reconnectTimeout = undefined;
        }
        room.removePlayer(player.id);
        if (room.players.size === 0 && !defaultRoomIds.has(room.id)) {
          room.destroy();
          rooms.delete(room.id);
        }
        // Mark the WS connection as a clean leave so the close handler won't restart a reconnect window
        userData.intentionalLeave = true;
        userData.roomId = undefined;
        userData.id = undefined;
        broadcastRoomList();
        ws.end(1000, 'intentional_leave');
        break;
      }
    }
  },

  close: (ws) => {
    const userData = ws.getUserData();
    // If the player sent LeaveRoom before closing, they are already removed
    // (userData.roomId and userData.id are cleared), so skip reconnect logic.
    if (!userData.intentionalLeave) {
      const room = userData.roomId ? rooms.get(userData.roomId) : undefined;
      if (room && userData.id) {
        const player = room.players.get(userData.id);
        if (player) {
          player.ws = null;
          console.log(`[server] Player ${player.username} (ID: ${player.id}) disconnected. Starting 30s reconnect window...`);
          player.reconnectTimeout = setTimeout(() => {
            console.log(`[server] Reconnect window expired for player ${player.username} (ID: ${player.id}). Removing...`);
            room.removePlayer(player.id);
            if (room.players.size === 0 && !defaultRoomIds.has(room.id)) {
              room.destroy();
              rooms.delete(room.id);
            }
            broadcastRoomList();
          }, 30000);
        }
      }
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
