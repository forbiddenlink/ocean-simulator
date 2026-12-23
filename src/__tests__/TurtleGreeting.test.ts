import { describe, expect, it } from 'vitest'
import { SwimmerReaction } from '../components/Behavior'
import { Position } from '../components/Transform'
import { createGreeterTurtle } from '../core/EntityFactory'
import { createOceanWorld } from '../core/World'
import { REEF_VIEW } from '../rendering/viewpoints'
import { enhancedMovementSystem } from '../systems/EnhancedMovementSystem'
import { firaSystem } from '../systems/FIRASystem'

function openingScene() {
  const world = createOceanWorld()
  world.time.delta = 1 / 60
  const [x, y, z] = REEF_VIEW.pos
  world.swimmer = { x, y, z, speed: 0, active: true }
  const turtle = createGreeterTurtle(world)
  /** Runs the scene and returns the closest approach, and the closest while ahead of the camera. */
  const run = (seconds: number) => {
    let nearest = Number.POSITIVE_INFINITY
    let nearestAhead = Number.POSITIVE_INFINITY
    for (let i = 0; i < seconds * 60; i++) {
      world.time.elapsed += world.time.delta
      world.spatialGrid.rebuild([turtle], Position.x, Position.y, Position.z)
      firaSystem(world)
      enhancedMovementSystem(world)
      const dx = Position.x[turtle] - x
      const dy = Position.y[turtle] - y
      const dz = Position.z[turtle] - z
      const distance = Math.hypot(dx, dy, dz)
      nearest = Math.min(nearest, distance)
      if (-dz > distance * 0.8) nearestAhead = Math.min(nearestAhead, distance)
    }
    return { nearest, nearestAhead }
  }
  return { world, turtle, run }
}

describe('the greeter turtle', () => {
  it('swims over to a calm swimmer at the opening view and stays in front long enough to see', () => {
    const { run } = openingScene()
    const visit = run(45)
    expect(visit.nearestAhead).toBeLessThan(3.5)
    expect(visit.nearest).toBeGreaterThan(1.8)
  })

  it('loses interest after its visit, then comes back', () => {
    const { turtle, run } = openingScene()
    run(75)
    expect(SwimmerReaction.curiosity[turtle]).toBeLessThan(0.1)
    let returned = false
    for (let i = 0; i < 100 && !returned; i++) {
      run(1)
      returned = SwimmerReaction.curiosity[turtle] > 0.5
    }
    expect(returned).toBe(true)
  })

  it('leaves a rushing swimmer alone', () => {
    const { world, turtle, run } = openingScene()
    world.swimmer.speed = 9
    run(20)
    expect(SwimmerReaction.curiosity[turtle]).toBe(0)
  })
})
