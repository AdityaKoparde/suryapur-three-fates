export type WeaponSound = 'pistol' | 'smg' | 'shotgun';

export interface WeaponSpec {
  name: string;
  magSize: number;
  reserveStart: number;
  fireRate: number; // seconds between shots
  reloadTime: number;
  pellets: number;
  spread: number; // radians, half-angle
  range: number;
  kick: number; // camera trauma per shot
  copDamage: number; // damage to a police cruiser per pellet
  shot: WeaponSound;
}

/** Weapons every character owns. Index 0 is the starting pistol. */
export const WEAPONS: WeaponSpec[] = [
  {
    name: 'PISTOL',
    magSize: 12,
    reserveStart: 48,
    fireRate: 0.24,
    reloadTime: 0.95,
    pellets: 1,
    spread: 0.012,
    range: 70,
    kick: 0.1,
    copDamage: 24,
    shot: 'pistol',
  },
  {
    name: 'MICRO SMG',
    magSize: 30,
    reserveStart: 90,
    fireRate: 0.075,
    reloadTime: 1.3,
    pellets: 1,
    spread: 0.045,
    range: 55,
    kick: 0.055,
    copDamage: 16,
    shot: 'smg',
  },
  {
    name: 'SHOTGUN',
    magSize: 6,
    reserveStart: 24,
    fireRate: 0.85,
    reloadTime: 1.7,
    pellets: 7,
    spread: 0.11,
    range: 30,
    kick: 0.3,
    copDamage: 11,
    shot: 'shotgun',
  },
];
