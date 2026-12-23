import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Position, Velocity } from '../components/Transform'
import { createDolphin, createShark } from '../core/EntityFactory'
import { createOceanWorld } from '../core/World'
import { isLeaping } from '../systems/DolphinLeap'
import { enhancedMovementSystem } from '../systems/EnhancedMovementSystem'
import { firaSystem } from '../systems/FIRASystem'
import { createOceanCurrentsSystem } from '../systems/OceanCurrentsSystem'

/** Two minutes of a pod near the surface. */
function watch(create: typeof createDolphin | typeof createShark) {
  const world = createOceanWorld()
  world.time.delta = 1 / 60
  const eids = [-3, 0, 3].map((x) => create(world, x, -5, 0))
  const currents = createOceanCurrentsSystem(world)
  const seen = { top: -100, longestAirtime: 0, splashes: 0, leapers: new Set<number>(), stuck: 0 }
  const airtime = eids.map(() => 0)
  const leaping = eids.map(() => 0)
  let fastestTurn = 0
  for (let i = 0; i < 120 * 60; i++) {
    world.time.elapsed += world.time.delta
    world.spatialGrid.rebuild(eids, Position.x, Position.y, Position.z)
    const before = eids.map((e) => Velocity.y[e])
    currents(world)
    firaSystem(world)
    enhancedMovementSystem(world)
    seen.splashes += world.splashes.length
    world.splashes.length = 0
    eids.forEach((e, n) => {
      const y = Position.y[e]
      seen.top = Math.max(seen.top, y)
      airtime[n] = y > 0 ? airtime[n] + world.time.delta : 0
      leaping[n] = isLeaping(e) ? leaping[n] + world.time.delta : 0
      if (y > 0.5) seen.leapers.add(e)
      if (y > 0.5) fastestTurn = Math.max(fastestTurn, Math.abs(Velocity.y[e] - before[n]))
      seen.longestAirtime = Math.max(seen.longestAirtime, airtime[n])
      seen.stuck = Math.max(seen.stuck, leaping[n])
    })
  }
  return { ...seen, fastestTurn, eids }
}

describe('dolphins leap from the water', () => {
  beforeEach(() => {
    let seed = 7
    vi.spyOn(Math, 'random').mockImplementation(() => {
      seed = (seed * 16807) % 2147483647
      return seed / 2147483647
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('rises well clear of the surface and falls back under gravity', () => {
    const seen = watch(createDolphin)
    expect(seen.top).toBeGreaterThan(1.2)
    expect(seen.top).toBeLessThan(3)
    expect(seen.longestAirtime).toBeLessThan(1.6)
    // One step of gravity at 60 frames a second is 0.16 m/s. No jolt in the air.
    expect(seen.fastestTurn).toBeLessThan(0.2)
  })

  it('takes the whole pod, splashes, and always goes back to swimming', () => {
    const seen = watch(createDolphin)
    expect(seen.leapers.size).toBe(3)
    expect(seen.splashes).toBeGreaterThanOrEqual(6)
    expect(seen.stuck).toBeLessThan(9)
  })

  it('leaves every other animal under water', () => {
    const seen = watch(createShark)
    expect(seen.top).toBeLessThanOrEqual(-0.4)
    expect(seen.splashes).toBe(0)
  })
})
