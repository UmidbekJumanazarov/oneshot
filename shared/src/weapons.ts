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

// AK-47: high damage, medium fire rate (~600 RPM = 10/s), strong recoil/bloom
// Damage tuned CS-style: 36 body × ~3 = 108 (3 hits to kill 100 HP)
// With armor (50% absorb), 6 hits required.
// Headshot 36 × 4 = 144 (1-shot to head no armor, 2-shot through armor)
export const WEAPONS: Record<string, WeaponConfig> = {
  rifle: {
    name: 'AK-47',
    damage: 36,
    fireRate: 10,
    range: 120,
    spread: 0.08,
    spreadIncreasePerShot: 0.012,
    spreadRecoverPerSec: 0.06,
    magazineSize: 30,
    reloadTimeMs: 2500,
  },
};
