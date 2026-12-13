export enum PacketType {
  // Client -> Server
  PlayerInput = 'player_input',
  Shoot = 'shoot',
  Reload = 'reload',
  SetSkin = 'set_skin',
  ChooseTeam = 'choose_team',
  Ping = 'ping',
  Hello = 'hello',
  ListRooms = 'list_rooms',
  JoinRoom = 'join_room',
  CreateRoom = 'create_room',
  LeaveRoom = 'leave_room',

  // Server -> Client
  GameState = 'game_state',
  PlayerJoined = 'player_joined',
  PlayerLeft = 'player_left',
  PlayerMetadata = 'player_metadata',
  HitConfirm = 'hit_confirm',
  PlayerDied = 'player_died',
  PlayerSpawned = 'player_spawned',
  Pong = 'pong',
  Damaged = 'damaged',
  RoundEnd = 'round_end',
  RoundStart = 'round_start',
  RoomList = 'room_list',
  Streak = 'streak',
  ShotFired = 'shot_fired',
  ReloadStarted = 'reload_started',
  ServerInfo = 'server_info',
  /** Sent by server when a reconnecting client's token matches a player in an
   *  active room. Client shows a modal asking the user to rejoin or leave. */
  ReconnectOffer = 'reconnect_offer',

  // Client -> Server (sent after ReconnectOffer)
  ReconnectAccept = 'reconnect_accept',
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface RedundantInput {
  seq: number;
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  jump: boolean;
  sprint: boolean;
  crouch: boolean;
  rotationY: number;
}

export interface PlayerInputPacket {
  type: PacketType.PlayerInput;
  seq: number;
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  jump: boolean;
  sprint: boolean;
  crouch: boolean;
  rotationY: number;
  history?: RedundantInput[];
}

export interface ShootPacket {
  type: PacketType.Shoot;
  origin: Vec3;
  direction: Vec3;
  targetId?: string;
  bodyPart?: 'head' | 'torso' | 'legs';
}

export interface PlayerState {
  id: string;
  position: Vec3;
  rotationY: number;
  hp: number;
  armor?: number;
  anim: string;
  seq?: number;
  protected?: boolean;
}

export interface PlayerMetadataPacket {
  type: PacketType.PlayerMetadata;
  id: string;
  username?: string;
  avatar?: string;
  skin?: string;
  country?: string;
  isBot?: boolean;
  team?: number;
  kills?: number;
  deaths?: number;
  assists?: number;
  ping?: number;
}

export interface GameStatePacket {
  type: PacketType.GameState;
  tick: number;
  /** Decoded player list. On the wire the server sends `pc` (compact
   *  arrays) instead; the client expands it into `players` on receipt
   *  (see expandGameState). Old-format packets still carry `players`. */
  players: PlayerState[];
  pc?: CompactPlayerState[];
  pickups?: { id: string; active: boolean }[];
  roundEndsAt?: number;
  blueScore?: number;
  redScore?: number;
}

// ─── Compact GameState encoding ─────────────────────────────────────
// msgpack stores non-integer numbers as float64 (9 bytes) and every
// object key as a string, so `{ position: {x,y,z}, anim: 'run_forward' }`
// costs ~120 bytes per player per tick. Sending each player as a flat
// array of small integers (positions in mm, rotation in milli-radians,
// anim as an index) cuts the GameState packet by ~75% with the same
// precision the old round3() gave.

/** Animation names the server can send. Index in this list goes on the wire. */
export const ANIM_NAMES = [
  'idle', 'holding-both', 'holding-both-shoot',
  'run_forward', 'run_backward', 'run_left', 'run_right',
  'crouch', 'crouch-walk', 'Jump', 'die', 'walk', 'sprint',
] as const;
const ANIM_INDEX: Record<string, number> = Object.create(null);
ANIM_NAMES.forEach((n, i) => { ANIM_INDEX[n] = i; });

/** [id, x_mm, y_mm, z_mm, rotY_mrad, hp, armor, animIdx, seq, flags] — flags bit0 = spawn-protected */
export type CompactPlayerState = [string, number, number, number, number, number, number, number, number, number];

export function packPlayerState(
  id: string, x: number, y: number, z: number, rotY: number,
  hp: number, armor: number, anim: string, seq: number, isProtected: boolean,
): CompactPlayerState {
  return [
    id,
    Math.round(x * 1000), Math.round(y * 1000), Math.round(z * 1000),
    Math.round(rotY * 1000),
    Math.round(hp), Math.round(armor),
    ANIM_INDEX[anim] ?? 0,
    seq | 0,
    isProtected ? 1 : 0,
  ];
}

export function unpackPlayerState(a: CompactPlayerState): PlayerState {
  return {
    id: a[0],
    position: { x: a[1] / 1000, y: a[2] / 1000, z: a[3] / 1000 },
    rotationY: a[4] / 1000,
    hp: a[5],
    armor: a[6],
    anim: ANIM_NAMES[a[7]] ?? 'idle',
    seq: a[8],
    protected: (a[9] & 1) === 1,
  };
}

/** Fill `packet.players` from the compact `pc` field (no-op for old-format packets). */
export function expandGameState(packet: GameStatePacket): GameStatePacket {
  if (packet.pc) {
    const out = new Array<PlayerState>(packet.pc.length);
    for (let i = 0; i < packet.pc.length; i++) out[i] = unpackPlayerState(packet.pc[i]);
    packet.players = out;
    delete packet.pc;
  } else if (!packet.players) {
    packet.players = [];
  }
  return packet;
}

export interface PlayerJoinedPacket {
  type: PacketType.PlayerJoined;
  player: PlayerState;
  /** Player metadata attached to the join packet so existing players know who joined */
  metadata: {
    username: string;
    avatar?: string;
    skin: string;
    country: string;
    team: number;
    isBot: boolean;
  };
  /** Only used for the client joining (to know which map to load). */
  mapName?: string;
}

export interface PlayerLeftPacket {
  type: PacketType.PlayerLeft;
  id: string;
}

export interface HitConfirmPacket {
  type: PacketType.HitConfirm;
  targetId: string;
  damage: number;
  targetHp: number;
  bodyPart?: 'head' | 'torso' | 'legs';
  // World coordinates of the impact point - used for 3D damage numbers / hit markers
  hitX?: number;
  hitY?: number;
  hitZ?: number;
}

export interface DamagedPacket {
  type: PacketType.Damaged;
  fromX: number;
  fromZ: number;
  damage: number;
}

export type StreakKind = 'double_kill' | 'triple_kill' | 'multi_kill' | 'killing_spree' | 'unstoppable' | 'godlike' | 'headshot' | 'first_blood';

export interface StreakPacket {
  type: PacketType.Streak;
  playerId: string;
  username: string;
  kind: StreakKind;
}

export interface ShotFiredPacket {
  type: PacketType.ShotFired;
  shooterId: string;
  pos: Vec3;
}

export interface ReloadStartedPacket {
  type: PacketType.ReloadStarted;
  playerId: string;
  pos: Vec3;
}

export interface TopPlayerInfo {
  id: string;
  username: string;
  team: number;
  kills: number;
  deaths: number;
}

export interface RoundEndPacket {
  type: PacketType.RoundEnd;
  /** 0 = blue, 1 = red, -1 = draw */
  winnerTeam: number;
  blueScore: number;
  redScore: number;
  topPlayers?: TopPlayerInfo[];
  mvpId?: string;
}

export interface RoundStartPacket {
  type: PacketType.RoundStart;
  mapName?: string;
}

export interface PlayerDiedPacket {
  type: PacketType.PlayerDied;
  id: string;
  killerId: string;
  /** True if the killing blow was a headshot. Used by the killfeed
   *  on the client to show a special HEADSHOT indicator. */
  isHeadshot?: boolean;
  assistId?: string;
}

export interface PlayerSpawnedPacket {
  type: PacketType.PlayerSpawned;
  player: PlayerState;
}

export interface PingPacket {
  type: PacketType.Ping;
  t: number;
  ping?: number;
}

export interface ReloadPacket {
  type: PacketType.Reload;
}

export interface SetSkinPacket {
  type: PacketType.SetSkin;
  skin: string;
}

/** Switch teams (or enter spectator). Server validates + respawns. */
export interface ChooseTeamPacket {
  type: PacketType.ChooseTeam;
  team: -1 | 0 | 1;  // -1 = spectator, 0 = blue, 1 = red
}

export interface HelloPacket {
  type: PacketType.Hello;
  username: string;
  token?: string;
}

export interface ListRoomsPacket {
  type: PacketType.ListRooms;
}

export interface JoinRoomPacket {
  type: PacketType.JoinRoom;
  roomId: string;
  team?: number;  // 0 = blue, 1 = red, undefined = auto-balance
  avatar?: string;
}

export interface CreateRoomPacket {
  type: PacketType.CreateRoom;
  name: string;
  mapName: string;
  durationMin?: number;
  /** Whether HP regenerates after a delay since last damage. Default
   *  true (modern feel). Set false for a "classic CS" experience. */
  hpRegen?: boolean;
}

export interface RoomInfo {
  id: string;
  name: string;
  mapName: string;
  playerCount: number;
  maxPlayers: number;
  blueCount?: number;
  redCount?: number;
}

export interface MapPickup {
  id: string;
  type: 'health' | 'mega';
  pos: [number, number, number];
}

export interface MapTheme {
  ground?: [number, number, number];
  wall?: [number, number, number];
  sky?: [number, number, number];
  ambient?: [number, number, number];
  // Texture file names (under /textures/). If omitted, defaults are used.
  groundTexture?: string;        // single ground texture
  wallTextures?: string[];       // 1-3 wall variants (picked by position hash)
  crateTextures?: string[];      // 1-6 crate variants
}

export interface MapObject {
  type: 'box' | 'ground';
  position?: [number, number, number];
  size?: number[];
  texture?: string;
  invisible?: boolean;
  shape?: 'cylinder' | 'sphere' | 'ramp';  // visual shape (collision still AABB)
  model?: string;                 // custom 3D model file (e.g. box_moderl.glb)
  rotationY?: number;             // rotation around Y axis in degrees (e.g. 90, 180)
}

export interface MapData {
  name: string;
  theme?: MapTheme;
  spawnPoints: { blue: number[][]; red: number[][] };
  pickups?: MapPickup[];
  objects: MapObject[];
}

export interface RoomListPacket {
  type: PacketType.RoomList;
  rooms: RoomInfo[];
  maps?: string[];
}

/** Sent once when the client connects: full MapData for every map the
 *  server knows about. Lets the client render visual top-down previews
 *  in the map-picker without per-map fetches. ~5 KB per map × N maps. */
export interface ServerInfoPacket {
  type: PacketType.ServerInfo;
  /** Human-readable region label (e.g. "FRANKFURT", "MOSCOW"). Set
   *  via SERVER_REGION env var on the server. Surfaced in the lobby
   *  header so users know where the VDS is hosted. */
  region?: string;
  /** Configured server tick rate in Hz, so clients know how fast to send inputs. */
  tickRate?: number;
}

export interface PongPacket {
  type: PacketType.Pong;
  t: number;
}

/** Sent by the client when the player intentionally exits the room (clicks Leave).
 *  The server immediately removes the player instead of starting a 30s reconnect window. */
export interface LeaveRoomPacket {
  type: PacketType.LeaveRoom;
}

/** Sent by the server when the client's token matches a disconnected player in a room.
 *  The client shows a modal: "Reconnect to game?" / "Leave room".
 *  The server keeps the reconnect-timeout running until the client responds. */
export interface ReconnectOfferPacket {
  type: PacketType.ReconnectOffer;
  roomId: string;
  roomName: string;
  mapName: string;
}

/** Sent by the client when the user clicks "Reconnect" in the reconnect modal.
 *  The server resumes the player in their room and sends PlayerJoined. */
export interface ReconnectAcceptPacket {
  type: PacketType.ReconnectAccept;
}

export type ClientPacket = PlayerInputPacket | ShootPacket | PingPacket | HelloPacket | ListRoomsPacket | JoinRoomPacket | CreateRoomPacket | ReloadPacket | SetSkinPacket | ChooseTeamPacket | LeaveRoomPacket | ReconnectAcceptPacket;
export type ServerPacket = GameStatePacket | PlayerJoinedPacket | PlayerLeftPacket | PlayerMetadataPacket | HitConfirmPacket | PlayerDiedPacket | PlayerSpawnedPacket | PongPacket | DamagedPacket | RoundEndPacket | RoundStartPacket | RoomListPacket | StreakPacket | ShotFiredPacket | ReloadStartedPacket | ServerInfoPacket | ReconnectOfferPacket;
