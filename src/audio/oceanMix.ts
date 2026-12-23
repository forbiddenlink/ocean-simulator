/** Where the reef's crackle comes from: the middle of the hero reef. */
const REEF_CENTER = { x: 0, y: -27, z: -9 };
/** Distance, in metres, at which the crackle has fallen to half. */
const REEF_HALF_DISTANCE = 14;
/** Depth, in metres, by which the wash of the waves has mostly gone. */
const WASH_DEPTH = 4;
const FLOOR_DEPTH = 28;
/** Swimming speed that gives the full rush of water. */
const RUSH_SPEED = 9;

/** Levels for each layer of the ocean's sound, 0 to 1, plus the bed's lowpass cutoff in Hz. */
export interface OceanMix {
  bed: number;
  bedCutoff: number;
  wash: number;
  swim: number;
  reef: number;
}

/** What the swimmer hears at a position (y is 0 at the surface, negative below) and speed. */
export function oceanMix(x: number, y: number, z: number, speed: number): OceanMix {
  const depth = Math.max(0, -y);
  const deep = Math.min(1, depth / FLOOR_DEPTH);
  const rush = Math.min(1, Math.max(0, speed) / RUSH_SPEED);
  const reefDistance = Math.hypot(x - REEF_CENTER.x, y - REEF_CENTER.y, z - REEF_CENTER.z);
  return {
    bed: 0.55 + 0.45 * deep,
    // Water takes the high frequencies first, so the deep is a darker rumble.
    bedCutoff: 520 - 300 * deep,
    wash: Math.exp(-depth / WASH_DEPTH),
    swim: rush ** 1.5,
    reef: 1 / (1 + (reefDistance / REEF_HALF_DISTANCE) ** 2),
  };
}

/**
 * Fills `out` with brown noise that loops without a click: the end is crossfaded into the
 * lead-in that comes just before the first sample. Peaks at 1.
 */
export function fillLoopingBrownNoise(out: Float32Array, random: () => number = Math.random): void {
  const fade = Math.floor(out.length / 8);
  const raw = new Float32Array(out.length + fade);
  let level = 0;
  for (let i = 0; i < raw.length; i++) {
    level = (level + 0.02 * (random() * 2 - 1)) / 1.02;
    raw[i] = level;
  }
  let peak = 1e-6;
  for (let i = 0; i < out.length; i++) {
    const t = (i - (out.length - fade)) / fade;
    out[i] = t <= 0 ? raw[i + fade] : raw[i + fade] * Math.sqrt(1 - t) + raw[i + fade - out.length] * Math.sqrt(t);
    peak = Math.max(peak, Math.abs(out[i]));
  }
  for (let i = 0; i < out.length; i++) out[i] /= peak;
}

/** Fills `out` with the snaps of a shrimp-covered reef: short, sharp, uneven clicks. */
export function fillReefCrackle(
  out: Float32Array,
  sampleRate: number,
  random: () => number = Math.random
): void {
  const snaps = Math.round((out.length / sampleRate) * 14);
  const length = Math.floor(sampleRate * 0.006);
  for (let s = 0; s < snaps; s++) {
    const start = Math.floor(random() * (out.length - length));
    // Most snaps are far away and quiet; a few are close.
    const level = 0.08 + 0.92 * random() ** 4;
    for (let i = 0; i < length; i++) {
      out[start + i] += level * (random() * 2 - 1) * Math.exp((-6 * i) / length);
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = Math.max(-1, Math.min(1, out[i]));
}
