import { ACTIONS, DEFAULT_BINDINGS, type ActionName } from './input';

export type QualitySetting = 'auto' | 'low' | 'medium' | 'high';

export const QUALITY_OPTIONS: Array<{ value: QualitySetting; label: string; short: string }> = [
  { value: 'auto', label: 'Auto (recommended)', short: 'AUTO' },
  { value: 'low', label: 'Low — fastest', short: 'LOW' },
  { value: 'medium', label: 'Medium', short: 'MED' },
  { value: 'high', label: 'High — best looking', short: 'HIGH' },
];

export interface Settings {
  music: number; // 0..1 slider
  sfx: number; // 0..1 slider
  sensitivity: number; // mouse gain, 0.3..2.5
  invertY: boolean;
  shake: number; // 0..1 multiplier ("screen shake strength")
  showFps: boolean;
  quality: QualitySetting;
  bindings: Record<ActionName, string>;
}

const KEY = 'suryapur_settings_v1';

export const DEFAULT_SETTINGS: Settings = {
  music: 0.65,
  sfx: 0.8,
  sensitivity: 1.0,
  invertY: false,
  shake: 1.0,
  showFps: false,
  quality: 'auto',
  bindings: { ...DEFAULT_BINDINGS },
};

function clamp(v: number, lo: number, hi: number, fallback: number): number {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
}

function validBindings(raw: unknown): Record<ActionName, string> | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const out = { ...DEFAULT_BINDINGS };
  const used = new Set<string>();
  for (const info of ACTIONS) {
    const v = src[info.name];
    if (typeof v !== 'string' || !v || v === 'Escape') return null;
    if (used.has(v)) return null; // duplicate bindings -> fall back to defaults
    used.add(v);
    out[info.name] = v;
  }
  return out;
}

function validQuality(raw: unknown): QualitySetting {
  return QUALITY_OPTIONS.some((o) => o.value === raw) ? (raw as QualitySetting) : 'auto';
}

export function loadSettings(): Settings {
  try {
    const text = localStorage.getItem(KEY);
    if (!text) return { ...DEFAULT_SETTINGS, bindings: { ...DEFAULT_BINDINGS } };
    const raw = JSON.parse(text) as Partial<Settings>;
    const bindings = validBindings(raw.bindings) ?? { ...DEFAULT_BINDINGS };
    return {
      music: clamp(Number(raw.music ?? DEFAULT_SETTINGS.music), 0, 1, DEFAULT_SETTINGS.music),
      sfx: clamp(Number(raw.sfx ?? DEFAULT_SETTINGS.sfx), 0, 1, DEFAULT_SETTINGS.sfx),
      sensitivity: clamp(Number(raw.sensitivity ?? 1), 0.3, 2.5, 1),
      invertY: Boolean(raw.invertY),
      shake: clamp(Number(raw.shake ?? 1), 0, 1, 1),
      showFps: Boolean(raw.showFps),
      quality: validQuality(raw.quality),
      bindings,
    };
  } catch {
    return { ...DEFAULT_SETTINGS, bindings: { ...DEFAULT_BINDINGS } };
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Settings are nice to keep but not worth breaking play if storage is blocked.
  }
}

export function resetBindings(): Record<ActionName, string> {
  return { ...DEFAULT_BINDINGS };
}
