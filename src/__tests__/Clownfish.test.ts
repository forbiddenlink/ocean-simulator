import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { EXTRA_LIFE_FACTS } from '../creatures/creatureFacts'
import { Clownfish } from '../rendering/Clownfish'
import { HERO_ROCKS, HOST_ANEMONE } from '../rendering/heroReefLayout'
import { seabedY } from '../rendering/RealisticOceanFloor'
import { REEF_VIEW } from '../rendering/viewpoints'

const DT = 1 / 60
const top = seabedY(HOST_ANEMONE.x, HOST_ANEMONE.z) + HOST_ANEMONE.height

function swim(family: Clownfish, seconds: number, visitor: THREE.Vector3, velocity = 0) {
  for (let t = 0; t < seconds; t += DT) {
    visitor.x += velocity * DT
    family.update(DT, visitor)
  }
}

describe('clownfish', () => {
  it('hover over their anemone while the visitor watches calmly', () => {
    const family = new Clownfish(new THREE.Scene())
    const visitor = new THREE.Vector3(...REEF_VIEW.pos)
    for (let i = 0; i < 60; i++) {
      swim(family, 1, visitor)
      for (const fish of family.group.children) {
        const away = Math.hypot(fish.position.x - HOST_ANEMONE.x, fish.position.z - HOST_ANEMONE.z)
        expect(away).toBeLessThan(1)
        expect(fish.position.y).toBeGreaterThan(top)
        expect(fish.position.y).toBeLessThan(top + 0.6)
      }
    }
  })

  it('dive in when the visitor rushes past, then come back out', () => {
    const family = new Clownfish(new THREE.Scene())
    const visitor = new THREE.Vector3(...REEF_VIEW.pos)
    swim(family, 1, visitor)
    swim(family, 1, visitor, 4)
    expect(family.hidden).toBeGreaterThan(0.9)
    for (const fish of family.group.children) expect(fish.position.y).toBeLessThan(top + 0.03)
    swim(family, 8, visitor)
    expect(family.hidden).toBeLessThan(0.05)
  })

  it('face the way they swim', () => {
    const family = new Clownfish(new THREE.Scene())
    const visitor = new THREE.Vector3(...REEF_VIEW.pos)
    swim(family, 5, visitor)
    const fish = family.group.children[0]
    const before = fish.position.clone()
    family.update(DT, visitor)
    const heading = fish.position.clone().sub(before).setY(0).normalize()
    const nose = new THREE.Vector3(0, 0, 1).applyQuaternion(fish.quaternion).setY(0).normalize()
    expect(nose.dot(heading)).toBeGreaterThan(0.8)
  })

  it('live clear of the hero rocks and have a fact to show', () => {
    for (const rock of HERO_ROCKS) {
      const gap = Math.hypot(rock.x - HOST_ANEMONE.x, rock.z - HOST_ANEMONE.z)
      expect(gap).toBeGreaterThan(rock.radius + HOST_ANEMONE.radius)
    }
    const family = new Clownfish(new THREE.Scene())
    for (const fish of family.group.children) {
      expect(EXTRA_LIFE_FACTS[fish.userData.kind as string]).toBeDefined()
    }
  })
})
