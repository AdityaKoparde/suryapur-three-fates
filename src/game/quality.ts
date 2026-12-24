import type { QualitySetting } from '../core/settings';

export type QualityTier = 'low' | 'medium' | 'high';

export interface GpuInfo {
  renderer: string;
  cores: number;
  memory: number; // GB, 0 when the browser does not report it
}

export interface QualityPreset {
  tier: QualityTier;
  /** Upper limit for the canvas pixel ratio (device pixels per CSS pixel). */
  maxPixelRatio: number;
  /** Lowest render scale dynamic resolution may drop to. */
  minRenderScale: number;
  antialias: boolean;
  traffic: number;
  peds: number;
  fogNear: number;
  fogFar: number;
  cameraFar: number;
  /** Hide and pause entities beyond this distance (0 = never). */
  entityCull: number;
  /** Minimap redraw rate in Hz. */
  minimapHz: number;
  /** Rich extras: real sun shadows, clouds, finer facade textures and trees. */
  rich: boolean;
}

/**
 * Low-end first: the low preset renders below native resolution, skips MSAA and
 * keeps fewer cars and people alive. High is for desktops with a real GPU.
 * Dynamic resolution (in Game) lowers the scale further when frames run slow.
 */
export const QUALITY_PRESETS: Record<QualityTier, QualityPreset> = {
  low: {
    tier: 'low',
    maxPixelRatio: 1,
    minRenderScale: 0.65,
    antialias: false,
    traffic: 5,
    peds: 8,
    fogNear: 48,
    fogFar: 130,
    cameraFar: 185,
    entityCull: 120,
    minimapHz: 8,
    rich: false,
  },
  medium: {
    tier: 'medium',
    maxPixelRatio: 1.5,
    minRenderScale: 0.75,
    // No MSAA on Medium: it is costly on integrated GPUs, and a higher pixel
    // ratio keeps edges crisp without it.
    antialias: false,
    traffic: 8,
    peds: 14,
    fogNear: 68,
    fogFar: 205,
    cameraFar: 320,
    entityCull: 200,
    minimapHz: 12,
    rich: false,
  },
  high: {
    tier: 'high',
    maxPixelRatio: 2,
    minRenderScale: 0.8,
    antialias: true,
    traffic: 12,
    peds: 24,
    fogNear: 90,
    fogFar: 320,
    cameraFar: 700,
    entityCull: 0,
    minimapHz: 30,
    rich: true,
  },
};

/** Read the GPU name, core count and (when available) device memory. */
export function detectGpu(): GpuInfo {
  let renderer = '';
  try {
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl2') ?? c.getContext('webgl')) as WebGLRenderingContext | null;
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      renderer = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    // Probing is best-effort; fall through to the CPU/memory heuristics.
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  return {
    renderer,
    cores: nav.hardwareConcurrency || 4,
    memory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : 0,
  };
}

export function tierFromGpu(gpu: GpuInfo): QualityTier {
  const r = gpu.renderer.toLowerCase();
  // No real GPU (software rasterizer): fastest preset only.
  if (/swiftshader|llvmpipe|softpipe|software|basic render/.test(r)) return 'low';
  // Small CPU or little RAM: fastest preset.
  if (gpu.cores <= 4 || (gpu.memory > 0 && gpu.memory <= 4)) return 'low';
  // Integrated graphics (Intel / AMD Vega / mobile): solid Medium, no rich extras.
  if (/intel|iris|uhd graphics|hd graphics|radeon.*vega|mali|adreno/.test(r)) return 'medium';
  if (gpu.cores <= 8 || (gpu.memory > 0 && gpu.memory <= 8)) return 'medium';
  return 'high';
}

export function resolveTier(quality: QualitySetting, gpu: GpuInfo): QualityTier {
  return quality === 'auto' ? tierFromGpu(gpu) : quality;
}
