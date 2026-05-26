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
export const WEAPONS: Record<string, WeaponConfig> = {
  rifle: {
    name: 'AK-47',
    damage: 33,
    fireRate: 10,
    range: 120,
    spread: 0.08,
    spreadIncreasePerShot: 0.012,
    spreadRecoverPerSec: 0.06,
    magazineSize: 30,
    reloadTimeMs: 2500,
  },
};
