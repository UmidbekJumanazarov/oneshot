import { Vec3 } from 'shared';
import type { Player, PositionSnapshot } from './types.js';

/** Stores recent player positions for shot lag compensation (rewinding). */
export class LagComp {
  private history: PositionSnapshot[] = [];
  private readonly MAX_HISTORY_MS = 600;

  // Pools to eliminate GC allocation churn (40hz * players)
  private snapshotPool: PositionSnapshot[] = [];
  private vectorPool: Vec3[] = [];

  /** Save current player positions. Call once per tick. */
  snapshot(players: Iterable<Player>, now: number): void {
    // Acquire or create a snapshot object
    let snap = this.snapshotPool.pop();
    if (!snap) {
      snap = { time: now, positions: new Map() };
    } else {
      snap.time = now;
      snap.positions.clear();
    }

    for (const p of players) {
      // Spectators or dead players don't need hitscan lag compensation
      if (p.team === -1 || p.hp <= 0) continue;

      let posVec = this.vectorPool.pop();
      if (!posVec) {
        posVec = { x: p.position.x, y: p.position.y, z: p.position.z };
      } else {
        posVec.x = p.position.x;
        posVec.y = p.position.y;
        posVec.z = p.position.z;
      }
      snap.positions.set(p.id, posVec);
    }

    this.history.push(snap);

    // Prune old snapshots and recycle their objects
    while (this.history.length > 0 && now - this.history[0].time > this.MAX_HISTORY_MS) {
      const oldSnap = this.history.shift();
      if (oldSnap) {
        // Recycle the Vec3 objects in the snapshot
        for (const posVec of oldSnap.positions.values()) {
          this.vectorPool.push(posVec);
        }
        oldSnap.positions.clear();
        this.snapshotPool.push(oldSnap);
      }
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
