import { WEAPONS } from '../game/weapons';

export const SAVE_VERSION = 2;

export interface SavedWeapon {
  ammo: number;
  reserve: number;
}

export interface SavedCharacter {
  id: string;
  x: number;
  z: number;
  yaw: number;
  health: number;
  money: number;
  weapon: number;
  weapons: SavedWeapon[];
  vehicleKind: string | null;
}

export interface SaveData {
  version: number;
  savedAt: number;
  activeChar: number;
  characters: SavedCharacter[];
  missionsCompleted: number; // 0..4, next mission index
  flags: { introSeen: boolean; endingSeen: boolean };
}

export type SaveSlot = 'auto' | 'slot1';

const CHAR_IDS = ['vicky', 'meera', 'dev'];

function storageKey(slot: SaveSlot): string {
  return `suryapur_save_${slot}_v1`;
}
function backupKey(slot: SaveSlot): string {
  return `suryapur_save_${slot}_v1_bak`;
}

function num(v: unknown, fallback: number, lo: number, hi: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
}

/** Migrate older saves step by step. Each entry maps version n -> n+1. */
const MIGRATIONS: Record<number, (d: Record<string, unknown>) => Record<string, unknown>> = {
  // v1 -> v2: one pistol per character becomes the three-weapon loadout.
  1: (d) => {
    const chars = Array.isArray(d.characters) ? d.characters : [];
    const migrated = chars.map((raw) => {
      const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const ammo = Math.round(num(c.ammo, WEAPONS[0].magSize, 0, WEAPONS[0].magSize));
      const reserve = Math.round(num(c.reserve, WEAPONS[0].reserveStart, 0, 9999));
      return {
        ...c,
        weapon: 0,
        weapons: [{ ammo, reserve }, ...WEAPONS.slice(1).map((w) => ({ ammo: w.magSize, reserve: w.reserveStart }))],
      };
    });
    return { ...d, characters: migrated };
  },
};

function validate(raw: unknown): SaveData | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  const version = Math.trunc(Number(d.version));
  if (!Number.isFinite(version) || version < 1) return null;
  if (version > SAVE_VERSION) return null; // save from a newer build: refuse, never half-load
  let data: Record<string, unknown> = d;
  let v = version;
  while (v < SAVE_VERSION) {
    const mig = MIGRATIONS[v];
    if (!mig) return null;
    data = mig(data);
    v += 1;
    data.version = v;
  }
  const rawChars = data.characters;
  if (!Array.isArray(rawChars) || rawChars.length !== CHAR_IDS.length) return null;
  const characters: SavedCharacter[] = [];
  for (let i = 0; i < CHAR_IDS.length; i++) {
    const c = rawChars[i] as Record<string, unknown>;
    if (!c || typeof c !== 'object' || c.id !== CHAR_IDS[i]) return null;
    const x = Number(c.x);
    const z = Number(c.z);
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    const vehicleKind = typeof c.vehicleKind === 'string' && c.vehicleKind ? c.vehicleKind : null;
    const rawWeapons = Array.isArray(c.weapons) ? c.weapons : [];
    const weapons: SavedWeapon[] = WEAPONS.map((w, wi) => {
      const rw = (rawWeapons[wi] && typeof rawWeapons[wi] === 'object' ? rawWeapons[wi] : {}) as Record<string, unknown>;
      return {
        ammo: Math.round(num(rw.ammo, w.magSize, 0, w.magSize)),
        reserve: Math.round(num(rw.reserve, w.reserveStart, 0, 9999)),
      };
    });
    characters.push({
      id: CHAR_IDS[i],
      x: num(x, 0, -200, 200),
      z: num(z, 0, -200, 200),
      yaw: num(c.yaw, 0, -Math.PI * 4, Math.PI * 4),
      health: Math.round(num(c.health, 100, 1, 100)),
      money: Math.round(num(c.money, 5000, 0, 99999999)),
      weapon: Math.round(num(c.weapon, 0, 0, WEAPONS.length - 1)),
      weapons,
      vehicleKind,
    });
  }
  const flagsRaw = (data.flags && typeof data.flags === 'object' ? data.flags : {}) as Record<string, unknown>;
  return {
    version: SAVE_VERSION,
    savedAt: num(data.savedAt, 0, 0, Number.MAX_SAFE_INTEGER),
    activeChar: Math.round(num(data.activeChar, 0, 0, 2)),
    characters,
    missionsCompleted: Math.round(num(data.missionsCompleted, 0, 0, 4)),
    flags: { introSeen: Boolean(flagsRaw.introSeen), endingSeen: Boolean(flagsRaw.endingSeen) },
  };
}

function parseSave(text: string | null): SaveData | null {
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return validate(parsed);
  } catch {
    return null;
  }
}

/**
 * Crash-safe-ish browser save: keep the previous good save as .bak, then write the
 * new plain-JSON snapshot. A single setItem is atomic; the backup covers a failed
 * or corrupt primary write.
 */
export function saveToSlot(slot: SaveSlot, data: SaveData): { ok: boolean; error?: string } {
  try {
    const payload = JSON.stringify({ ...data, version: SAVE_VERSION, savedAt: Date.now() });
    const prev = localStorage.getItem(storageKey(slot));
    if (prev) localStorage.setItem(backupKey(slot), prev);
    localStorage.setItem(storageKey(slot), payload);
    return { ok: true };
  } catch {
    return { ok: false, error: 'Save failed: browser storage is full or blocked.' };
  }
}

export interface LoadResult {
  data: SaveData | null;
  usedBackup: boolean;
  corrupt: boolean;
}

export function loadFromSlot(slot: SaveSlot): LoadResult {
  const primaryText = (() => {
    try {
      return localStorage.getItem(storageKey(slot));
    } catch {
      return null;
    }
  })();
  if (!primaryText) return { data: null, usedBackup: false, corrupt: false };
  const primary = parseSave(primaryText);
  if (primary) return { data: primary, usedBackup: false, corrupt: false };
  // Primary is corrupt or from a newer build: try the backup before giving up.
  try {
    const backup = parseSave(localStorage.getItem(backupKey(slot)));
    if (backup) return { data: backup, usedBackup: true, corrupt: true };
  } catch {
    // ignore
  }
  return { data: null, usedBackup: false, corrupt: true };
}

export function latestSlot(): { slot: SaveSlot; data: SaveData } | null {
  const a = loadFromSlot('slot1');
  const b = loadFromSlot('auto');
  const candidates: Array<{ slot: SaveSlot; data: SaveData }> = [];
  if (a.data) candidates.push({ slot: 'slot1', data: a.data });
  if (b.data) candidates.push({ slot: 'auto', data: b.data });
  if (candidates.length === 0) return null;
  candidates.sort((x, y) => y.data.savedAt - x.data.savedAt);
  return candidates[0];
}
