import { MapData, MAX_HP } from 'shared';
import { type Player, type PickupRuntime, PICKUP_DEFAULTS, MAX_HP_MEGA } from './types.js';

/** Manages health / mega pickups: respawn timers + collection by players. */
export class PickupManager {
  public pickups: PickupRuntime[] = [];
  public lastChange = false;

  load(mapData: MapData): void {
    this.pickups = (mapData.pickups || []).map(p => ({
      id: p.id,
      type: p.type,
      pos: { x: p.pos[0], y: p.pos[1], z: p.pos[2] },
      active: true,
      respawnAt: 0,
    }));
  }

  /** Per-tick: respawn expired pickups + handle collection. */
  update(players: Iterable<Player>, now: number): void {
    for (const p of this.pickups) {
      if (!p.active && now >= p.respawnAt) p.active = true;
    }
    for (const player of players) {
      if (player.hp <= 0) continue;
      for (const pickup of this.pickups) {
        if (!pickup.active) continue;
        const dx = player.position.x - pickup.pos.x;
        const dz = player.position.z - pickup.pos.z;
        const horiz = Math.sqrt(dx * dx + dz * dz);
        const def = PICKUP_DEFAULTS[pickup.type];
        if (horiz > def.radius + 0.5) continue;
        const feetY = player.position.y - 1.8;
        if (pickup.pos.y < feetY - 1 || pickup.pos.y > player.position.y + 1) continue;

        if (pickup.type === 'health') {
          if (player.hp >= MAX_HP) continue;
          player.hp = Math.min(MAX_HP, player.hp + def.amount);
        } else {
          if (player.hp >= MAX_HP_MEGA) continue;
          player.hp = Math.min(MAX_HP_MEGA, player.hp + def.amount);
        }
        pickup.active = false;
        pickup.respawnAt = now + def.respawnMs;
      }
    }
  }
}
