import { describe, expect, it } from 'vitest'
import { DEFAULT_SEED } from '../atlantis/constants'
import { parseParams } from '../atlantis/params'
import { mulberry32 } from '../atlantis/prng'
import { detectTier, type TierSignals, TierWarmup, WARMUP_SKIP_FRAMES } from '../atlantis/tier'

describe('atlantis URL parameters', () => {
  it('accepts a valid seed, tier, shot and dev flag', () => {
    expect(parseParams('?mode=atlantis&seed=1177&tier=2&shot=6&dev=1')).toEqual({
      seed: 1177,
      tier: 2,
      shot: 6,
      dev: true,
    })
    expect(parseParams('?seed=4294967295').seed).toBe(4294967295)
    expect(parseParams('?seed=0').seed).toBe(0)
  })

  it.each([
    'abc',
    '-1',
    '1e99',
    '4294967296',
    '1.5',
    ' 12',
    '0x10',
    '<script>alert(1)</script>',
    '',
  ])('rejects seed=%s', (seed) => {
    expect(parseParams(`?seed=${encodeURIComponent(seed)}`).seed).toBe(DEFAULT_SEED)
  })

  it.each(['9', '-1', '4', '1.0', '<script>', ''])('rejects tier=%s', (tier) => {
    expect(parseParams(`?tier=${encodeURIComponent(tier)}`).tier).toBe('auto')
  })

  it('rejects shots outside 1 to 6 and any dev value but 1', () => {
    for (const shot of ['0', '7', '<script>', '1.5']) {
      expect(parseParams(`?shot=${encodeURIComponent(shot)}`).shot).toBeNull()
    }
    expect(parseParams('?dev=true').dev).toBe(false)
  })

  it('defaults everything when the query is empty', () => {
    expect(parseParams('')).toEqual({ seed: DEFAULT_SEED, tier: 'auto', shot: null, dev: false })
  })
})

describe('atlantis PRNG', () => {
  const first = (seed: number) => {
    const random = mulberry32(seed)
    return Array.from({ length: 1000 }, random)
  }

  it('gives the same first 1,000 values for the same seed', () => {
    expect(first(1177)).toEqual(first(1177))
  })

  it('differs between seeds and stays in [0, 1)', () => {
    const values = first(1177)
    expect(values).not.toEqual(first(1178))
    expect(values.every((v) => v >= 0 && v < 1)).toBe(true)
  })
})

const desktop: TierSignals = {
  webgl2: true,
  maxTextureSize: 16384,
  cores: 12,
  memoryGb: 8,
  coarsePointer: false,
  renderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M4)',
}

describe('atlantis tier detection', () => {
  it('ranks desktop, phone and software devices', () => {
    expect(detectTier(desktop)).toBe(3)
    expect(detectTier({ ...desktop, cores: 6 })).toBe(2)
    expect(detectTier({ ...desktop, coarsePointer: true, memoryGb: undefined, cores: 6 })).toBe(1)
    expect(detectTier({ ...desktop, coarsePointer: true, cores: 4, memoryGb: 2 })).toBe(0)
    expect(detectTier({ ...desktop, renderer: 'Google SwiftShader' })).toBe(0)
    expect(detectTier({ ...desktop, renderer: 'llvmpipe (LLVM 15)' })).toBe(0)
    expect(detectTier({ ...desktop, webgl2: false })).toBe(0)
  })

  const run = (tier: 0 | 1 | 2 | 3, frameMs: number) => {
    const warmup = new TierWarmup()
    let result: number | null = null
    for (let i = 0; i < WARMUP_SKIP_FRAMES + 90; i++) result = warmup.addFrame(frameMs, tier)
    return result
  }

  it('drops one tier when the warm-up p95 misses the target', () => {
    expect(run(3, 16.7)).toBe(3)
    expect(run(3, 34)).toBe(2)
    expect(run(1, 34)).toBe(1)
    expect(run(1, 60)).toBe(0)
    expect(run(0, 90)).toBe(0)
  })

  it('reports nothing until 90 measured frames have passed', () => {
    const warmup = new TierWarmup()
    for (let i = 0; i < WARMUP_SKIP_FRAMES + 89; i++) expect(warmup.addFrame(16.7, 3)).toBeNull()
    expect(warmup.addFrame(16.7, 3)).toBe(3)
    expect(warmup.addFrame(16.7, 3)).toBeNull()
  })
})
