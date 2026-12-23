import { describe, expect, it } from 'vitest';
import { fillLoopingBrownNoise, fillReefCrackle, oceanMix } from '../audio/oceanMix';

/** Repeatable random numbers, so the sound tests cannot flake. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

describe('oceanMix', () => {
  it('keeps every level between 0 and 1 across the whole swim area', () => {
    for (const y of [2, 0, -5, -15, -30]) {
      for (const speed of [0, 4, 9, 40]) {
        const { bed, wash, swim, reef } = oceanMix(60, y, -60, speed);
        for (const level of [bed, wash, swim, reef]) {
          expect(level).toBeGreaterThanOrEqual(0);
          expect(level).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('has waves at the surface and a darker rumble in the deep', () => {
    const top = oceanMix(0, -0.5, 40, 0);
    const deep = oceanMix(0, -26, 40, 0);
    expect(top.wash).toBeGreaterThan(0.8);
    expect(deep.wash).toBeLessThan(0.01);
    expect(deep.bed).toBeGreaterThan(top.bed);
    expect(deep.bedCutoff).toBeLessThan(top.bedCutoff);
  });

  it('is silent of rushing water at rest, and a rush is much louder than a cruise', () => {
    expect(oceanMix(0, -20, 0, 0).swim).toBe(0);
    expect(oceanMix(0, -20, 0, 9).swim).toBe(1);
    expect(oceanMix(0, -20, 0, 4).swim).toBeLessThan(0.4);
  });

  it('crackles on the reef and fades with distance', () => {
    expect(oceanMix(0, -27, -9, 0).reef).toBe(1);
    expect(oceanMix(55, -10, 55, 0).reef).toBeLessThan(0.05);
  });
});

describe('generated sound', () => {
  it('loops the noise without a click', () => {
    const noise = new Float32Array(48000);
    fillLoopingBrownNoise(noise, seeded(7));
    let largestStep = 0;
    for (let i = 1; i < noise.length; i++) {
      largestStep = Math.max(largestStep, Math.abs(noise[i] - noise[i - 1]));
    }
    expect(Math.abs(noise[0] - noise[noise.length - 1])).toBeLessThanOrEqual(largestStep * 1.5);
    expect(Math.max(...noise.map(Math.abs))).toBeCloseTo(1, 5);
  });

  it('leaves quiet between the snaps on the reef', () => {
    const crackle = new Float32Array(48000);
    fillReefCrackle(crackle, 48000, seeded(3));
    const quiet = crackle.filter((v) => v === 0).length / crackle.length;
    expect(quiet).toBeGreaterThan(0.8);
    expect(crackle.some((v) => Math.abs(v) > 0.05)).toBe(true);
    expect(crackle.every((v) => Math.abs(v) <= 1)).toBe(true);
  });
});
