import { ClientPacket, ServerPacket, PacketType, PlayerState, Vec3, RoomInfo, MapData, TICK_MS, GameStatePacket, expandGameState } from 'shared';
import { decode, encode } from '@msgpack/msgpack';

export type ReconcileCallback = (pos: Vec3, seq: number) => void;

const MAX_PENDING = 32;
const MAX_BUFFERED_BYTES = 48 * 1024;
const RECONNECT_BASE_MS = 500;
const RECONNECT_MAX_MS = 5000;

function isRealtimePacket(packet: ClientPacket): boolean {
  return packet.type === PacketType.PlayerInput ||
    packet.type === PacketType.Ping ||
    packet.type === PacketType.Shoot;
}

export class NetworkClient {
  private ws: WebSocket | null = null;
  public players: Map<string, PlayerState> = new Map();
  // Reusable Set for GameState diff (avoids 40Hz alloc churn)
  private _activeIds: Set<string> = new Set();
  public myId: string = '';
  public myTeam: number | null = null;
  public username: string = 'Player';
  public getMyTeam(): number | null { return this.myTeam; }
  public onReconcile: ReconcileCallback | null = null;
  public onHit: ((targetId: string, damage: number, bodyPart?: 'head' | 'torso' | 'legs', hitX?: number, hitY?: number, hitZ?: number) => void) | null = null;
  public onKill: ((killerId: string, victimId: string, isHeadshot: boolean, assistId?: string) => void) | null = null;
  public onDamaged: ((fromX: number, fromZ: number) => void) | null = null;
  public onRoundEnd: ((winnerTeam: number, blue: number, red: number) => void) | null = null;
  public onRoundStart: (() => void) | null = null;
  public onMapChange: ((mapName: string, mapData?: MapData) => void) | null = null;
  public onTeamChange: ((team: number) => void) | null = null;
  public onRoomList: ((rooms: RoomInfo[], maps?: string[]) => void) | null = null;
  /** Full catalog of all known maps (sent by server on connect).
   *  Used by the map-picker to render visual top-down previews. */
  public mapsCatalog: { [name: string]: MapData } = {};
  public onMapsCatalog: ((maps: { [name: string]: MapData }) => void) | null = null;
  /** Region label for the server we're connected to ("FRANKFURT",
   *  "MOSCOW", "LOCAL", etc.). Set via SERVER_REGION env on the
   *  backend. Used by the lobby header to show user where they connect. */
  public serverRegion: string = '?';
  public onConnect: (() => void) | null = null;
  public onDisconnect: (() => void) | null = null;
  public connected: boolean = false;
  public currentMap: string = 'dustfield';
  /** Cached MapData received with PlayerJoined / GameState. Used to render
   *  the map without an HTTP fetch — server is the source of truth. */
  public currentMapData: MapData | null = null;
  public mySpawn: Vec3 | null = null;
  public onRespawn: ((pos: Vec3) => void) | null = null;
  public onMyDeath: ((killerName: string) => void) | null = null;
  public onPickupState: ((pickups: { id: string; active: boolean }[]) => void) | null = null;
  public onStreak: ((kind: string, username: string, isMe: boolean) => void) | null = null;
  public onRemoteShot: ((pos: { x: number; y: number; z: number }, team: number, shooterId?: string) => void) | null = null;
  public onRemoteReload: ((pos: { x: number; y: number; z: number }) => void) | null = null;
  public onRoundEndDetail: ((winnerTeam: number, blue: number, red: number, topPlayers?: any[], mvpId?: string) => void) | null = null;
  /** Called when server offers a reconnect to a previous game session.
   *  The client should show a modal asking the user to Reconnect or Leave. */
  public onReconnectOffer: ((roomId: string, roomName: string, mapName: string) => void) | null = null;
  public myHp: number = 100;
  public myArmor: number = 100;
  public myKills: number = 0;
  public myDeaths: number = 0;
  public myAssists: number = 0;
  public myCountry?: string;
  public ping: number = 0;
  public roundEndsAt: number = 0;
  public blueScore: number = 0;
  public redScore: number = 0;
  public isDuplicateLogin: boolean = false;
  public tickMs: number = TICK_MS;
  private pingInterval: number = 0;
  private reconnectTimer: number = 0;
  private reconnectAttempts: number = 0;
  private pendingMessages: ClientPacket[] = [];
  private lastGameStateTime: number = 0;
  public smoothedJitter: number = 0;
  public latestTick: number = 0;
  public stateQueue: GameStatePacket[] = [];
  public smoothedClockOffset: number = 0;

  public getInterpolationDelay(): number {
    // 2 ticks of buffer. On a bad connection this will cause visual stuttering, 
    // but it ensures we don't render players with 500ms+ delay.
    return Math.max(100, this.tickMs * 2);
  }

  constructor() {
    this.connect();
    // Sync skin to server whenever user changes it in lobby modal
    window.addEventListener('skin-changed', () => {
      if (this.myTeam === null) return;
      const teamKey = this.myTeam === 0 ? 'blue' : 'red';
      const skin = localStorage.getItem(`skin_${teamKey}`) || 'default';
      this.send({ type: PacketType.SetSkin, skin });
    });
  }

  public forceReconnect(): void {
    if (this.myId && this.myTeam !== null && this.myTeam !== -1) {
      console.warn('[network] Refusing forceReconnect while in-match');
      return;
    }
    this.ws?.close();
  }

  private connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.CONNECTING || this.ws.readyState === WebSocket.OPEN)) {
      return;
    }
    // Server URL priority:
    // 1. VITE_SERVER_URL env var (set in .env / Vercel env / Capacitor build)
    // 2. localStorage 'server_url' (for runtime override / mobile config)
    // 3. Same-host fallback (works when client + server on same domain)
    const envUrl = (import.meta.env.VITE_SERVER_URL as string | undefined);
    const lsUrl = localStorage.getItem('server_url') || undefined;
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const fallback = `${protocol}//${location.hostname}:9001`;
    const url = envUrl || lsUrl || fallback;
    console.log('[network] connecting to', url);
    this.ws = new WebSocket(url);

    this.ws.onopen = () => {
      this.connected = true;
      this.reconnectAttempts = 0;
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = 0;
      }
      this.players.clear();
      this.myId = '';
      this.myTeam = null;
      const storedName = localStorage.getItem('username');
      if (storedName && storedName !== 'undefined' && storedName !== 'null') {
        this.username = storedName;
      }
      let token = localStorage.getItem('jwt_token') || localStorage.getItem('guest_token') || undefined;
      if (!token) {
        token = 'guest_' + Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
        localStorage.setItem('guest_token', token);
      }
      this.send({ type: PacketType.Hello, username: this.username, token });
      this.flushPending();
      // Always clear any prior interval before setting a new one
      if (this.pingInterval) clearInterval(this.pingInterval);
      this.pingInterval = window.setInterval(() => {
        this.send({ type: PacketType.Ping, t: performance.now(), ping: this.ping });
      }, 1000);
      this.onConnect?.();
    };

    this.ws.onmessage = (ev) => {
      let packet: ServerPacket;
      try {
        if (ev.data instanceof ArrayBuffer) {
          packet = decode(new Uint8Array(ev.data)) as ServerPacket;
        } else if (ev.data instanceof Blob) {
          ev.data.arrayBuffer().then(buf => {
            try {
              const p = decode(new Uint8Array(buf)) as ServerPacket;
              this.handlePacket(p);
            } catch {}
          });
          return;
        } else {
          packet = JSON.parse(ev.data) as ServerPacket;
        }
      } catch { return; }
      this.handlePacket(packet);
    };

    // Request binary frames as ArrayBuffer for synchronous decode
    this.ws.binaryType = 'arraybuffer';

    this.ws.onclose = (ev) => {
      this.connected = false;
      if (this.pingInterval) {
        clearInterval(this.pingInterval);
        this.pingInterval = 0;
      }
      if (ev && ev.code === 4000) {
        this.isDuplicateLogin = true;
        console.warn('[network] Disconnected: duplicate login');
        this.onDisconnect?.();
        alert(
          localStorage.getItem('locale') === 'ru'
            ? 'Вы были отключены, так как этот аккаунт вошел в игру с другого устройства или вкладки.'
            : 'You have been disconnected because this account logged in from another device or tab.'
        );
        return;
      }
      this.onDisconnect?.();
      this.scheduleReconnect();
    };

    this.ws.onerror = () => { /* errors trigger close */ };
  }

  private handlePacket(packet: ServerPacket): void {
    switch (packet.type) {
      case PacketType.GameState: {
        // Server sends players as compact arrays (`pc`); rebuild `players`.
        expandGameState(packet);
        const now = performance.now();
        if (this.lastGameStateTime > 0) {
          const elapsed = now - this.lastGameStateTime;
          const deviation = Math.abs(elapsed - this.tickMs);
          this.smoothedJitter = this.smoothedJitter * 0.9 + deviation * 0.1;
        }
        const clockOffset = packet.tick - now;
        if (this.smoothedClockOffset === 0) {
          this.smoothedClockOffset = clockOffset;
        } else {
          // Smooth out event loop jitter and network arrival jitter
          this.smoothedClockOffset = this.smoothedClockOffset * 0.95 + clockOffset * 0.05;
        }
        
        this.latestTick = packet.tick;
        this.lastGameStateTime = now;
        this.stateQueue.push(packet);
        if (this.stateQueue.length > 30) {
          this.stateQueue.shift();
        }

        if (!this.myId) break;
        for (const p of packet.players) {
          if (p.id === this.myId) {
            this.myHp = p.hp;
            this.myArmor = p.armor ?? 0;
            this.onReconcile?.(p.position, p.seq || 0);
          } else {
            const existing = this.players.get(p.id);
            if (existing) {
              Object.assign(existing, p);
            } else {
              this.players.set(p.id, p as PlayerState);
            }
          }
        }
        // Reuse a single Set across ticks (cleared each time) instead of
        // allocating a new Set + a new Array via .map() every 25ms.
        this._activeIds.clear();
        for (const p of packet.players) this._activeIds.add(p.id);
        for (const id of this.players.keys()) {
          if (!this._activeIds.has(id)) this.players.delete(id);
        }
        if (packet.pickups) this.onPickupState?.(packet.pickups);
        if (packet.roundEndsAt) this.roundEndsAt = packet.roundEndsAt;
        if (packet.blueScore !== undefined) this.blueScore = packet.blueScore;
        if (packet.redScore !== undefined) this.redScore = packet.redScore;
        break;
      }
      case PacketType.PlayerMetadata: {
        if (packet.id === this.myId) {
          if (packet.kills !== undefined) this.myKills = packet.kills;
          if (packet.deaths !== undefined) this.myDeaths = packet.deaths;
          if (packet.assists !== undefined) this.myAssists = packet.assists;
          if (packet.country !== undefined) this.myCountry = packet.country;
          if (packet.team !== undefined && this.myTeam !== packet.team) {
            this.myTeam = packet.team;
            this.onTeamChange?.(packet.team);
          }
        } else {
          const existing = this.players.get(packet.id);
          if (existing) {
            Object.assign(existing, packet);
          } else {
            this.players.set(packet.id, packet as unknown as PlayerState);
          }
        }
        break;
      }
      case PacketType.PlayerJoined:
        if (!this.myId) {
          this.myId = packet.player.id;
          this.myTeam = packet.metadata.team;
          this.mySpawn = packet.player.position;
          // SetSkin is sent later, when the player picks a real team
          // (skipped if they joined as spectator team -1).
          if (this.myTeam === 0 || this.myTeam === 1) {
            const teamKey = this.myTeam === 0 ? 'blue' : 'red';
            const skin = localStorage.getItem(`skin_${teamKey}`) || 'default';
            this.send({ type: PacketType.SetSkin, skin });
          }
        } else if (packet.player.id !== this.myId) {
          // Another player joined. Store their metadata so we know their name/skin.
          this.players.set(packet.player.id, {
            ...packet.player,
            ...packet.metadata,
            kills: 0,
            deaths: 0,
            assists: 0,
            ping: 0,
          } as unknown as PlayerState);
        }
        // Always cache fresh mapData when provided (server is source of truth).
        // Previously gated on 'mapName !== currentMap', which silently dropped
        // the mapData on the very first join because currentMap defaults to
        // 'dustfield' — same as the actual map → no callback fired → loadMap
        // crashed with 'no map data'.
        if (packet.mapName) {
          this.currentMapData = this.mapsCatalog[packet.mapName];
          if (packet.mapName !== this.currentMap) {
            this.currentMap = packet.mapName;
            this.onMapChange?.(packet.mapName, this.currentMapData);
          }
        }
        break;
      case PacketType.PlayerSpawned:
        if (packet.player.id === this.myId) {
          // If we just transitioned from spectator (or a different team)
          // to a real team, update myTeam + send our skin choice.
          if (this.myTeam !== packet.player.team) {
            this.myTeam = packet.player.team;
            if (this.myTeam === 0 || this.myTeam === 1) {
              const teamKey = this.myTeam === 0 ? 'blue' : 'red';
              const skin = localStorage.getItem(`skin_${teamKey}`) || 'default';
              this.send({ type: PacketType.SetSkin, skin });
            }
            // CRITICAL: fire team-change callback so client can switch
            // FPS ↔ spectator camera. Without this, GameState would arrive
            // next with the same team and skip the change-detection,
            // leaving the user stuck in spectator camera.
            this.onTeamChange?.(this.myTeam);
          }
          this.mySpawn = packet.player.position;
          this.onRespawn?.(packet.player.position);
        }
        break;
      case PacketType.PlayerLeft:
        this.players.delete(packet.id);
        break;
      case PacketType.HitConfirm:
        this.onHit?.(packet.targetId, packet.damage, packet.bodyPart, packet.hitX, packet.hitY, packet.hitZ);
        break;
      case PacketType.PlayerDied:
        this.onKill?.(packet.killerId, packet.id, !!packet.isHeadshot, packet.assistId);
        if (packet.id === this.myId) {
          const killer = this.players.get(packet.killerId);
          this.onMyDeath?.(killer?.username || `Player ${packet.killerId}`);
        }
        break;
      case PacketType.Pong: {
        const rawPing = performance.now() - packet.t;
        this.ping = this.ping === 0 ? Math.round(rawPing) : Math.round(this.ping * 0.9 + rawPing * 0.1);
        break;
      }
      case PacketType.Damaged:
        this.onDamaged?.(packet.fromX, packet.fromZ);
        break;
      case PacketType.RoundEnd:
        this.onRoundEnd?.(packet.winnerTeam, packet.blueScore, packet.redScore);
        this.onRoundEndDetail?.(packet.winnerTeam, packet.blueScore, packet.redScore, packet.topPlayers, packet.mvpId);
        break;
      case PacketType.RoundStart:
        this.onRoundStart?.();
        if (packet.mapName && packet.mapName !== this.currentMap) {
          this.currentMap = packet.mapName;
          this.onMapChange?.(packet.mapName);
        }
        break;
      case PacketType.RoomList:
        this.onRoomList?.(packet.rooms, packet.maps);
        break;
      case PacketType.ServerInfo:
        if (packet.region) this.serverRegion = packet.region;
        if (packet.tickRate) {
          this.tickMs = 1000 / packet.tickRate;
          console.log(`[network] Server configured tickRate: ${packet.tickRate} Hz (${this.tickMs.toFixed(1)} ms)`);
        }
        break;
      case PacketType.Streak:
        this.onStreak?.(packet.kind, packet.username, packet.playerId === this.myId);
        break;
      case PacketType.ShotFired:
        if (packet.shooterId !== this.myId) {
          const shooter = this.players.get(packet.shooterId);
          const t = shooter?.team ?? 1;
          this.onRemoteShot?.(packet.pos, t, packet.shooterId);
        }
        break;
      case PacketType.ReloadStarted:
        if (packet.playerId !== this.myId) {
          this.onRemoteReload?.(packet.pos);
        }
        break;
      case PacketType.ReconnectOffer:
        this.onReconnectOffer?.(packet.roomId, packet.roomName, packet.mapName);
        break;
    }
  }

  send(packet: ClientPacket): boolean {
    const realtime = isRealtimePacket(packet);
    if (this.ws?.readyState === WebSocket.OPEN) {
      if (realtime && this.ws.bufferedAmount > MAX_BUFFERED_BYTES) {
        return false;
      }
      try {
        this.ws.send(encode(packet));
        return true;
      } catch {
        try {
          this.ws.send(JSON.stringify(packet));
          return true;
        } catch {
          return false;
        }
      }
    } else if (!realtime) {
      this.pendingMessages.push(packet);
      // Cap to avoid unbounded growth
      if (this.pendingMessages.length > MAX_PENDING) {
        this.pendingMessages = this.pendingMessages.slice(-MAX_PENDING);
      }
    }
    return false;
  }

  private flushPending(): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    for (const p of this.pendingMessages) {
      try {
        this.ws.send(encode(p));
      } catch {
        try { this.ws.send(JSON.stringify(p)); } catch {}
      }
    }
    this.pendingMessages = [];
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * Math.pow(2, this.reconnectAttempts));
    this.reconnectAttempts = Math.min(this.reconnectAttempts + 1, 4);
    const jitter = Math.floor(Math.random() * 250);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = 0;
      this.connect();
    }, delay + jitter);
  }
}
