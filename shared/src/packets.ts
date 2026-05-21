export enum PacketType {
  // Client -> Server
  PlayerInput = 'player_input',
  Shoot = 'shoot',

  // Server -> Client
  GameState = 'game_state',
  PlayerJoined = 'player_joined',
  PlayerLeft = 'player_left',
  HitConfirm = 'hit_confirm',
  PlayerDied = 'player_died',
  PlayerSpawned = 'player_spawned',
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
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
  rotationY: number;
}

export interface ShootPacket {
  type: PacketType.Shoot;
  origin: Vec3;
  direction: Vec3;
}

export interface PlayerState {
  id: string;
  position: Vec3;
  rotationY: number;
  hp: number;
  seq?: number;
}

export interface GameStatePacket {
  type: PacketType.GameState;
  tick: number;
  players: PlayerState[];
}

export interface PlayerJoinedPacket {
  type: PacketType.PlayerJoined;
  player: PlayerState;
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
}

export interface PlayerDiedPacket {
  type: PacketType.PlayerDied;
  id: string;
  killerId: string;
}

export interface PlayerSpawnedPacket {
  type: PacketType.PlayerSpawned;
  player: PlayerState;
}

export type ClientPacket = PlayerInputPacket | ShootPacket;
export type ServerPacket = GameStatePacket | PlayerJoinedPacket | PlayerLeftPacket | HitConfirmPacket | PlayerDiedPacket | PlayerSpawnedPacket;
