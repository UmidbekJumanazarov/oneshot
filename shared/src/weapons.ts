export interface WeaponConfig {
  name: string;
  damage: number;
  fireRate: number; // rounds per second
  range: number;
  spread: number; // radians
}

export const WEAPONS: Record<string, WeaponConfig> = {
  rifle: {
    name: 'Rifle',
    damage: 20,
    fireRate: 10,
    range: 100,
    spread: 0.02,
  },
};
