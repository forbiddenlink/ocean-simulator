import { describe, expect, it } from 'vitest'
import { SchoolLeader, SwimmerReaction } from '../components/Behavior'
import { Position, Scale, Velocity } from '../components/Transform'
import { createFish } from '../core/EntityFactory'
import { createOceanWorld } from '../core/World'
import { enhancedMovementSystem } from '../systems/EnhancedMovementSystem'
import { firaSystem } from '../systems/FIRASystem'

const Y = -15

/** An open-water school that lives around the origin. */
function school(count = 30) {
  const world = createOceanWorld()
  world.time.delta = 1 / 60
  const fish = Array.from({ length: count }, (_, i) => {
    const eid = createFish(world, (i % 6) - 2.5, Y + (i % 3) * 0.5, Math.floor(i / 6) - 2)
    SchoolLeader.homeX[eid] = 0
    SchoolLeader.homeZ[eid] = 0
    SchoolLeader.homeRange[eid] = 3
    return eid
  })
  const run = (seconds: number) => {
    for (let i = 0; i < seconds * 60; i++) {
      world.spatialGrid.rebuild(fish, Position.x, Position.y, Position.z)
      firaSystem(world)
      enhancedMovementSystem(world)
    }
  }
  const distances = () =>
    fish
      .map((e) =>
        Math.hypot(
          Position.x[e] - world.swimmer.x,
          Position.y[e] - world.swimmer.y,
          Position.z[e] - world.swimmer.z
        )
      )
      .sort((a, b) => a - b)
  return { world, fish, run, distances }
}

describe('fish reacting to the swimmer', () => {
  it('some come close to a calm swimmer and most stay with the school', () => {
    const { world, run, distances } = school()
    world.swimmer = { x: 8, y: Y, z: 0, speed: 0, active: true }
    run(20)
    const near = distances().filter((d) => d < 5.5).length
    expect(near).toBeGreaterThanOrEqual(5)
    expect(near).toBeLessThanOrEqual(15)
    expect(distances()[0]).toBeGreaterThan(0.8)
  })

  it('scatter from a rushing swimmer, then settle and return', () => {
    const { world, fish, run, distances } = school()
    run(3)
    world.swimmer = { x: 0, y: Y, z: 0, speed: 9, active: true }
    run(1.2)
    expect(distances()[0]).toBeGreaterThan(3)
    world.swimmer = { x: 60, y: Y, z: 0, speed: 0, active: true }
    run(25)
    expect(Math.max(...fish.map((e) => SwimmerReaction.alarm[e]))).toBe(0)
    expect(Math.max(...fish.map((e) => Math.hypot(Position.x[e], Position.z[e])))).toBeLessThan(8)
  })

  it('pass alarm on to fish the swimmer never came near', () => {
    const { world, fish, run } = school()
    // Only the nearest edge of the school is within startling distance.
    world.swimmer = { x: 9.5, y: Y, z: 0, speed: 9, active: true }
    const far = fish.filter((e) => Position.x[e] < 0)
    run(0.5)
    expect(far.some((e) => SwimmerReaction.alarm[e] > 0.2)).toBe(true)
  })

  it('keep a bigger fish further from the lens', () => {
    const { world, fish, run } = school()
    for (const e of fish) Scale.x[e] = 2.6
    world.swimmer = { x: 8, y: Y, z: 0, speed: 0, active: true }
    run(10)
    let nearest = Infinity
    for (let i = 0; i < 20; i++) {
      run(0.5)
      for (const e of fish) {
        nearest = Math.min(nearest, Math.hypot(Position.x[e] - 8, Position.y[e] - Y, Position.z[e]))
      }
    }
    expect(nearest).toBeGreaterThan(3.5)
  })

  it('go around the camera when they swim straight at it', () => {
    const { world, fish, run } = school(1)
    const [e] = fish
    SchoolLeader.homeRange[e] = 0
    Scale.x[e] = 2
    let nearest = Infinity
    for (const active of [true, false]) {
      world.swimmer = { x: 0, y: Y, z: 0, speed: 3, active }
      for (let heading = 0; heading < 8; heading++) {
        const angle = (heading * Math.PI) / 4
        Position.x[e] = Math.cos(angle) * 6
        Position.y[e] = Y
        Position.z[e] = Math.sin(angle) * 6
        for (let i = 0; i < 240; i++) {
          // Swimming hard at the camera on every frame is the worst case.
          const gap = Math.hypot(Position.x[e], Position.y[e] - Y, Position.z[e])
          if (gap > 3) {
            Velocity.x[e] = (-Position.x[e] / gap) * 2
            Velocity.y[e] = 0
            Velocity.z[e] = (-Position.z[e] / gap) * 2
          }
          run(1 / 60)
          nearest = Math.min(nearest, Math.hypot(Position.x[e], Position.y[e] - Y, Position.z[e]))
        }
      }
    }
    expect(nearest).toBeGreaterThan(2)
  })

  it('ignore the camera during the scripted intro', () => {
    const { world, fish, run } = school()
    world.swimmer = { x: 0, y: Y, z: 0, speed: 9, active: false }
    run(1)
    expect(fish.every((e) => SwimmerReaction.alarm[e] === 0 && SwimmerReaction.curiosity[e] === 0)).toBe(true)
  })
})
