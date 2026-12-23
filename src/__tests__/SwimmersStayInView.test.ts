import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Position, Velocity } from '../components/Transform'
import {
  createDolphin,
  createJellyfish,
  createRay,
  createShark,
  createTurtle,
  createWhale,
} from '../core/EntityFactory'
import { createOceanWorld } from '../core/World'
import { seabedY } from '../rendering/RealisticOceanFloor'
import { createBiomechanicalAnimationSystem } from '../systems/BiomechanicalAnimationSystem'
import { enhancedMovementSystem } from '../systems/EnhancedMovementSystem'
import { firaSystem } from '../systems/FIRASystem'
import { createOceanCurrentsSystem } from '../systems/OceanCurrentsSystem'

type Create = (
  world: ReturnType<typeof createOceanWorld>,
  x: number,
  y: number,
  z: number
) => number

/** Three minutes of one species, reporting how far out, how low and how fast its members got. */
function swim(create: Create, y: number, seconds = 180) {
  const world = createOceanWorld()
  world.time.delta = 1 / 30
  const eids = [-24, -8, 8, 24].map((x) => create(world, x, y, x / 2))
  const currents = createOceanCurrentsSystem(world)
  const animate = createBiomechanicalAnimationSystem(world)
  const seen = { distance: 0, clearance: Number.POSITIVE_INFINITY, speed: 0, step: 0 }
  for (let i = 0; i < seconds * 30; i++) {
    world.time.elapsed += world.time.delta
    world.spatialGrid.rebuild(eids, Position.x, Position.y, Position.z)
    const before = eids.map((e) => Position.y[e])
    currents(world)
    firaSystem(world)
    animate(world)
    enhancedMovementSystem(world)
    // The animals need a few seconds to reach their own depth from where the test put them.
    if (i < 20 * 30) continue
    eids.forEach((e, n) => {
      const [x, h, z] = [Position.x[e], Position.y[e], Position.z[e]]
      seen.distance = Math.max(seen.distance, Math.hypot(x, z))
      seen.clearance = Math.min(seen.clearance, h - seabedY(x, z))
      seen.speed = Math.max(seen.speed, Math.hypot(Velocity.x[e], Velocity.y[e], Velocity.z[e]))
      seen.step = Math.max(seen.step, Math.abs(h - before[n]))
    })
  }
  return seen
}

describe('swimmers stay where the visitor can see them', () => {
  // The same random walk on every run, so a failure can be repeated.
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

  const cases: [string, Create, number, number][] = [
    ['shark', createShark, -20, 1.5],
    ['dolphin', createDolphin, -24, 3],
    ['jellyfish', createJellyfish, -12, 1],
    ['ray', createRay, -26, 0.8],
    ['turtle', createTurtle, -14, 0.6],
    ['whale', createWhale, -24, 6],
  ]
  it.each(cases)('%s keeps to the basin and clear of the seabed', (_name, create, y, clearance) => {
    const seen = swim(create, y)
    expect(seen.distance).toBeLessThan(70)
    expect(seen.clearance).toBeGreaterThan(clearance)
    // No jumps: nothing is snapped upwards faster than it could swim.
    expect(seen.step).toBeLessThan(0.45)
  })

  it('lets jellyfish drift slowly', () => {
    expect(swim(createJellyfish, -12).speed).toBeLessThan(0.8)
  })
})
