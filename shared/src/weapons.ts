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

// AK-47: heavy hitter, slower, more spread (red team default)
// M4: precise, faster, less damage per shot (blue team default)
export const WEAPONS: Record<string, WeaponConfig> = {
  ak: {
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
  m4: {
    name: 'M4A1',
    damage: 18,
    fireRate: 13,
    range: 120,
    spread: 0.06,
    spreadIncreasePerShot: 0.008,
    spreadRecoverPerSec: 0.08,
    magazineSize: 30,
    reloadTimeMs: 2300,
  },
  // Backwards-compat alias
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

/** Team default weapon. Team 0 = blue (M4), Team 1 = red (AK). */
export function getTeamWeapon(team: number): string {
  return team === 0 ? 'm4' : 'ak';
}
