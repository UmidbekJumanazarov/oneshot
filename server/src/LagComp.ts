import { Vec3 } from 'shared';
import type { Player, PositionSnapshot } from './types.js';

/** Stores recent player positions for shot lag compensation (rewinding). */
export class LagComp {
  private history: PositionSnapshot[] = [];
  private readonly MAX_HISTORY_MS = 600;

  /** Save current player positions. Call once per tick. */
  snapshot(players: Iterable<Player>, now: number): void {
    const snap: PositionSnapshot = { time: now, positions: new Map() };
    for (const p of players) {
      snap.positions.set(p.id, { x: p.position.x, y: p.position.y, z: p.position.z });
    }
    this.history.push(snap);
    while (this.history.length > 0 && now - this.history[0].time > this.MAX_HISTORY_MS) {
      this.history.shift();
    }
  }

  /** Get player position at given timestamp (interpolated between snapshots). */
  rewind(playerId: string, atTime: number): Vec3 | null {
    if (this.history.length === 0) return null;
    if (atTime <= this.history[0].time) {
      return this.history[0].positions.get(playerId) || null;
    }
    if (atTime >= this.history[this.history.length - 1].time) {
      return null; // use live position
    }
    for (let i = 0; i < this.history.length - 1; i++) {
      const s1 = this.history[i];
      const s2 = this.history[i + 1];
      if (atTime >= s1.time && atTime <= s2.time) {
        const p1 = s1.positions.get(playerId);
        const p2 = s2.positions.get(playerId);
        if (!p1 || !p2) return p1 || p2 || null;
        const t = (atTime - s1.time) / (s2.time - s1.time);
        return {
          x: p1.x + (p2.x - p1.x) * t,
          y: p1.y + (p2.y - p1.y) * t,
          z: p1.z + (p2.z - p1.z) * t,
        };
      }
    }
    return null;
  }
}
