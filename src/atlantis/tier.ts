/** Quality tiers: 0 lite, 1 mobile, 2 high, 3 ultra. */
export type Tier = 0 | 1 | 2 | 3

export interface TierSettings {
  /** Upper bound on the device pixel ratio. */
  dprCap: number
  /** Multiplier on the capped ratio, before dynamic resolution. */
  renderScale: number
  /** Drawing buffer budget in pixels. */
  maxPixels: number
  antialias: boolean
  targetMs: number
}

export const TIER_SETTINGS: Record<Tier, TierSettings> = {
  0: { dprCap: 1, renderScale: 0.5, maxPixels: 1_000_000, antialias: false, targetMs: 1000 / 30 },
  1: { dprCap: 2, renderScale: 0.7, maxPixels: 2_300_000, antialias: false, targetMs: 1000 / 45 },
  2: {
    dprCap: 1.25,
    renderScale: 1,
    maxPixels: 2_560 * 1_440,
    antialias: true,
    targetMs: 1000 / 60,
  },
  3: {
    dprCap: 1.5,
    renderScale: 1,
    maxPixels: 2_560 * 1_440,
    antialias: true,
    targetMs: 1000 / 60,
  },
}

export interface TierSignals {
  webgl2: boolean
  maxTextureSize: number
  cores: number
  /** navigator.deviceMemory, absent in Safari and Firefox. */
  memoryGb: number | undefined
  coarsePointer: boolean
  /** Unmasked renderer string, used only to spot software rendering. */
  renderer: string
}

export function detectTier(signals: TierSignals): Tier {
  if (!signals.webgl2 || /swiftshader|llvmpipe|software/i.test(signals.renderer)) return 0
  const memory = signals.memoryGb ?? 8
  if (signals.coarsePointer) return signals.cores <= 4 && memory <= 2 ? 0 : 1
  if (signals.maxTextureSize < 8192 || signals.cores <= 2) return 1
  return signals.cores >= 8 && memory >= 8 && signals.maxTextureSize >= 16384 ? 3 : 2
}

/** Frames ignored first, while shaders compile. */
export const WARMUP_SKIP_FRAMES = 30
const WARMUP_FRAMES = 90
/** rAF deltas sit on the refresh interval, so only clearly late frames count as a miss. */
const MISS_FACTOR = 1.6

/** Watches 90 frames after startup and drops one tier if the p95 frame delta misses the target. */
export class TierWarmup {
  private readonly samples = new Float64Array(WARMUP_FRAMES)
  private seen = 0

  /** Returns the tier to use once, on the last warm-up frame; null on every other frame. */
  public addFrame(ms: number, tier: Tier): Tier | null {
    const index = this.seen - WARMUP_SKIP_FRAMES
    if (index >= WARMUP_FRAMES) return null
    this.seen++
    if (index < 0) return null
    this.samples[index] = ms
    if (index < WARMUP_FRAMES - 1) return null
    this.samples.sort()
    const p95 = this.samples[Math.ceil(0.95 * WARMUP_FRAMES) - 1]
    const missed = p95 > TIER_SETTINGS[tier].targetMs * MISS_FACTOR
    return missed && tier > 0 ? ((tier - 1) as Tier) : tier
  }
}

/** Reads the signals from the browser, using a throwaway context that is released at once. */
export function readTierSignals(): TierSignals {
  const gl = document.createElement('canvas').getContext('webgl2')
  const info = gl?.getExtension('WEBGL_debug_renderer_info')
  const signals: TierSignals = {
    webgl2: gl !== null,
    maxTextureSize: gl ? (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number) : 0,
    cores: navigator.hardwareConcurrency || 4,
    memoryGb: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
    coarsePointer: window.matchMedia('(pointer: coarse)').matches,
    renderer: gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '',
  }
  gl?.getExtension('WEBGL_lose_context')?.loseContext()
  return signals
}
