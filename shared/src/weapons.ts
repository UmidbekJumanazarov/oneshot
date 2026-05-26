export interface WeaponConfig {
  name: string;
  damage: number;
  fireRate: number; // rounds per second
  range: number;
  spread: number; // radians (max bloom)
  spreadIncreasePerShot: number; // bloom per shot
  spreadRecoverPerSec: number; // bloom decay
  magazineSize: number;
  reloadTimeMs: number;
}

// AK-47: lower TTK feel (less instant-kill)
// Damage tuned between old hitshot (18) and CS (36) → 22.
// Body 22 × ~5 = 110 (5 hits to kill 100 HP no armor)
// With armor (50% absorb), ~10 hits required.
// Headshot 22 × 2 = 44 (2-3 hits to head)
export const WEAPONS: Record<string, WeaponConfig> = {
  rifle: {
    name: 'AK-47',
    damage: 22,
    fireRate: 10,
    range: 120,
    spread: 0.08,
    spreadIncreasePerShot: 0.012,
    spreadRecoverPerSec: 0.06,
    magazineSize: 30,
    reloadTimeMs: 2500,
  },
};
