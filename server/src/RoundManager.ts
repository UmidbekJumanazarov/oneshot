import {
  PacketType, MAX_HP, MAX_ARMOR, WEAPONS, getTeamWeapon,
  ROUND_DURATION_MS, ROUND_END_DELAY_MS, Vec3,
  COIN_REWARD_WIN, COIN_REWARD_LOSS,
} from 'shared';
import { type Player, SPAWN_PROTECTION_MS } from './types.js';

export class RoundManager {
  public endsAt: number;
  public active = true;
  public firstBloodClaimedRef = { value: false };
  private endTimer: NodeJS.Timeout | null = null;

  constructor(
    private players: Map<string, Player>,
    private durationMs: number,
    private getMapName: () => string,
    private randomSpawn: (team: number) => Vec3,
    private broadcast: (data: object) => void,
    private isDestroyed: () => boolean,
    private onPickupReset: () => void,
    private getPersistentTeamScores: () => { blue: number; red: number },
    private onRoundReset: () => void,
  ) {
    this.endsAt = Date.now() + durationMs;
  }

  destroy(): void {
    if (this.endTimer) clearTimeout(this.endTimer);
  }

  reset(): void {
    this.endsAt = Date.now() + this.durationMs;
    this.active = true;
    this.firstBloodClaimedRef.value = false;
    this.onRoundReset();
    for (const p of this.players.values()) {
      p.kills = 0;
      p.deaths = 0;
      p.assists = 0;
      this.broadcast({ type: PacketType.PlayerMetadata, id: p.id, kills: 0, deaths: 0, assists: 0 });
    }
  }

  /** Per-tick: end round if timer expired. Schedules new round. */
  tick(): void {
    if (!this.active) return;
    if (Date.now() < this.endsAt) return;

    this.active = false;
    const { blue, red } = this.getPersistentTeamScores();
    // -1 = draw (equal score). Previously a tie, even 0:0, went to blue.
    const winnerTeam = blue > red ? 0 : red > blue ? 1 : -1;

    // Record wins/losses in session for active human players
    for (const p of this.players.values()) {
      if (!p.isBot && p.team !== -1) {
        if (winnerTeam === -1) {
          // Draw: no win or loss on record, participation coins only
          p.sessionCoins += COIN_REWARD_LOSS;
        } else if (p.team === winnerTeam) {
          p.wins++;
          p.sessionCoins += COIN_REWARD_WIN;
        } else {
          p.losses++;
          p.sessionCoins += COIN_REWARD_LOSS;
        }
      }
    }

    const allPlayers = Array.from(this.players.values()).sort((a, b) => {
      if (b.kills !== a.kills) return b.kills - a.kills;
      return a.deaths - b.deaths;
    });
    const topPlayers = allPlayers.slice(0, 5).map(p => ({
      id: p.id, username: p.username, team: p.team, kills: p.kills, deaths: p.deaths,
    }));
    const mvpId = allPlayers[0]?.id;

    this.broadcast({
      type: PacketType.RoundEnd,
      winnerTeam, blueScore: blue, redScore: red,
      topPlayers, mvpId,
    });

    this.endTimer = setTimeout(() => {
      this.endTimer = null;
      if (this.isDestroyed() || this.players.size === 0) return;

      this.onPickupReset();
      this.onRoundReset();
      const now = Date.now();
      for (const p of this.players.values()) {
        p.kills = 0; p.deaths = 0;
        p.currentStreak = 0;
        p.multiKillCount = 0;
        p.lastKillTime = 0;
        p.assists = 0;
        this.broadcast({ type: PacketType.PlayerMetadata, id: p.id, kills: 0, deaths: 0, assists: 0 });
        // Spectators stay as spectators — no respawn, no HP, no ammo refresh
        if (p.team === -1) continue;
        p.hp = MAX_HP; p.armor = MAX_ARMOR;
        p.position = this.randomSpawn(p.team);
        p.spawnProtectedUntil = now + SPAWN_PROTECTION_MS;
        p.ammo = WEAPONS[getTeamWeapon(p.team)].magazineSize;
        p.reloadingUntil = 0;
        p.velocityY = 0;
        (p as any).velocityX = 0;
        (p as any).velocityZ = 0;
        // Tell clients about the teleport. Without this the client kept its
        // old position (sliding/snapping via reconciliation), its old ammo
        // count and, if dead at round end, the death screen.
        this.broadcast({
          type: PacketType.PlayerSpawned,
          player: { id: p.id, position: p.position, rotationY: p.rotationY, hp: p.hp, team: p.team, anim: 'idle', kills: 0, deaths: 0, username: p.username, isBot: p.isBot },
        });
      }
      this.firstBloodClaimedRef.value = false;
      this.endsAt = Date.now() + this.durationMs;
      this.active = true;
      this.broadcast({ type: PacketType.RoundStart, mapName: this.getMapName() });
    }, ROUND_END_DELAY_MS);
  }
}
