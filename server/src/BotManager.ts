import {
  PacketType, PlayerJoinedPacket,
  Vec3, MAX_HP, AABB,
  ShootPacket,
} from 'shared';
import { type Player } from './types.js';
import { BotState, newBotState, pickBotName, updateBot } from './Bot.js';
import { createPlayer } from './Player.js';

/** Manages bots: adding/removing/rebalancing + per-tick AI updates. */
export class BotManager {
  private states = new Map<string, BotState>();

  constructor(
    private roomId: string,
    private players: Map<string, Player>,
    private targetCount: number,
    private maxPlayers: number,
    private nextIdRef: { value: number },
    private getMapName: () => string,
    private mapBoxes: AABB[],
    private getArenaHalf: () => number,
    private assignTeam: () => number,
    private randomSpawn: (team: number) => Vec3,
    private send: (ws: any, data: object) => void,
    private broadcast: (data: object) => void,
    private fireFromBot: (bot: Player, dir: Vec3) => void,
  ) {}

  add(): void {
    const usedNames = new Set<string>();
    for (const p of this.players.values()) usedNames.add(p.username.replace(/_bot$/, ''));
    const username = pickBotName(usedNames);
    const id = 'bot_' + this.nextIdRef.value++;
    const team = this.assignTeam();
    const spawn = this.randomSpawn(team);
    const bot = createPlayer({ id, username, team, spawn, ws: null, isBot: true });
    this.players.set(id, bot);
    this.states.set(id, newBotState());

    const joinPacket: PlayerJoinedPacket = {
      type: PacketType.PlayerJoined,
      player: { id, position: spawn, rotationY: 0, hp: MAX_HP, team, anim: 'idle', kills: 0, deaths: 0, username },
      mapName: this.getMapName(),
    };
    for (const p of this.players.values()) {
      if (p.ws && p.id !== id) this.send(p.ws, joinPacket);
    }
    console.log(`[Room ${this.roomId}] Bot ${id} (${username}) joined team ${team}`);
  }

  remove(): void {
    let blue = 0, red = 0;
    for (const p of this.players.values()) {
      if (p.team === 0) blue++; else red++;
    }
    const removeFromTeam = blue >= red ? 0 : 1;
    for (const p of this.players.values()) {
      if (p.isBot && p.team === removeFromTeam) {
        this.players.delete(p.id);
        this.states.delete(p.id);
        this.broadcast({ type: PacketType.PlayerLeft, id: p.id });
        return;
      }
    }
    for (const p of this.players.values()) {
      if (p.isBot) {
        this.players.delete(p.id);
        this.states.delete(p.id);
        this.broadcast({ type: PacketType.PlayerLeft, id: p.id });
        return;
      }
    }
  }

  /** Adjust bot count to maintain target population.
   *  Counts only ACTIVE humans (team 0/1) — spectators don't replace bots
   *  because they're not playing. If only spectators are present, keep
   *  bots playing (so the spectator has something to watch). */
  rebalance(): void {
    const totalHumans = Array.from(this.players.values()).filter(p => !p.isBot).length;
    const activeHumans = Array.from(this.players.values())
      .filter(p => !p.isBot && p.team !== -1).length;
    const bots = Array.from(this.players.values()).filter(p => p.isBot).length;

    let desired: number;
    if (totalHumans === 0) {
      desired = 0;  // empty room — no need for bots
    } else if (activeHumans === 0) {
      // Only spectators present — keep full bot count playing for them to watch
      desired = Math.min(this.targetCount, this.maxPlayers);
    } else {
      // Active humans take bot slots 1:1
      desired = Math.max(0, Math.min(this.targetCount - activeHumans, this.maxPlayers - activeHumans));
    }
    if (bots < desired) for (let i = 0; i < desired - bots; i++) this.add();
    else if (bots > desired) for (let i = 0; i < bots - desired; i++) this.remove();
  }

  /** Per-tick: run AI for each bot, update their input + rotation. */
  updateAll(dt: number): void {
    for (const player of this.players.values()) {
      if (!player.isBot || player.hp <= 0) continue;
      const state = this.states.get(player.id);
      if (!state) continue;
      const aiInput = updateBot(
        player, state,
        this.players.values(),
        this.mapBoxes,
        this.getArenaHalf(),
        dt,
        this.fireFromBot,
      );
      player.input = {
        forward: aiInput.forward, backward: aiInput.backward,
        left: aiInput.left, right: aiInput.right,
        jump: aiInput.jump, sprint: aiInput.sprint, crouch: aiInput.crouch,
      };
      player.rotationY = aiInput.rotationY;
    }
  }

  removeById(id: string): void {
    this.states.delete(id);
  }
}
