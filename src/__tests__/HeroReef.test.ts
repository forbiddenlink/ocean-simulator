import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { SchoolLeader } from '../components/Behavior'
import { CreatureType, Species } from '../components/Biology'
import { Position, Velocity } from '../components/Transform'
import * as EntityFactory from '../core/EntityFactory'
import { createOceanWorld } from '../core/World'
import { HeroReef } from '../rendering/HeroReef'
import { clearOfHero, HERO_ROCKS, pushOutOfHeroRocks } from '../rendering/heroReefLayout'
import { seabedY } from '../rendering/RealisticOceanFloor'
import { enhancedMovementSystem } from '../systems/EnhancedMovementSystem'
import { createHuntingSystem, TargetMemory } from '../systems/HuntingSystem'

function run(world: ReturnType<typeof createOceanWorld>, seconds: number): void {
  world.time.delta = 1 / 60
  for (let i = 0; i < seconds * 60; i++) enhancedMovementSystem(world)
}

describe('opening reef layout', () => {
  it('leaves the channel in front of the camera open', () => {
    for (let z = 6; z > -22; z -= 1) {
      const p = { x: 0, y: seabedY(0, z) + 1.5, z }
      expect(pushOutOfHeroRocks(p, 0.5)).toBe(false)
    }
  })

  it('moves a point inside a rock out of it', () => {
    for (const rock of HERO_ROCKS) {
      const p = { x: rock.x, y: seabedY(rock.x, rock.z) + 0.3, z: rock.z }
      expect(pushOutOfHeroRocks(p, 0.5)).toBe(true)
      expect(clearOfHero(rock.x, rock.z)).not.toBe(rock.x)
    }
  })

  it('adds the rocks and the arch to the scene', () => {
    const scene = new THREE.Scene()
    new HeroReef(scene)
    const names: string[] = []
    scene.traverse((o) => names.push(o.name))
    expect(names).toContain('heroArch')
    expect(names.some((n) => n.startsWith('heroRock_'))).toBe(true)
  })
})

describe('reef residents', () => {
  function resident() {
    const world = createOceanWorld()
    const eid = EntityFactory.createFish(world, 2.5, -26.5, -9, 1)
    SchoolLeader.homeX[eid] = 2.5
    SchoolLeader.homeZ[eid] = -9
    SchoolLeader.homeRange[eid] = 2.6
    return { world, eid }
  }

  it('returns to its patch and its own depth after being carried off', () => {
    const { world, eid } = resident()
    Position.x[eid] = 12
    Position.y[eid] = -18
    Position.z[eid] = 5
    run(world, 40)
    expect(Math.hypot(Position.x[eid] - 2.5, Position.z[eid] + 9)).toBeLessThan(8)
    expect(Math.abs(Position.y[eid] - Species.depthPreference[eid])).toBeLessThan(2)
  })

  it('does not bolt when a shark passes, but other fish do', () => {
    const { world, eid } = resident()
    const roamer = EntityFactory.createFish(world, 2.5, -26.5, -8, 1)
    const shark = EntityFactory.createShark(world, 3.5, -26.5, -9)
    expect(CreatureType.isPredator[shark]).toBe(1)
    world.time.delta = 1 / 60
    createHuntingSystem(world)(world)
    expect(TargetMemory.huntingMode[roamer]).toBe(3)
    expect(TargetMemory.huntingMode[eid]).not.toBe(3)
  })

  it('never lets a fish sink into the sand', () => {
    const world = createOceanWorld()
    const eid = EntityFactory.createFish(world, 0, -29, 2, 1)
    Position.y[eid] = -40
    Velocity.y[eid] = -3
    run(world, 0.1)
    expect(Position.y[eid]).toBeGreaterThan(seabedY(Position.x[eid], Position.z[eid]))
  })
})
