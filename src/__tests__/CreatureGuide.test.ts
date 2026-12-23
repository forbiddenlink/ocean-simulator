import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { creatureFact, EXTRA_LIFE_FACTS } from '../creatures/creatureFacts'
import { PICK_RANGE, pickCreature } from '../creatures/pickCreature'
import { ExtraOceanLife } from '../rendering/ExtraOceanLife'
import { HERO_ROCKS } from '../rendering/heroReefLayout'
import { seabedY } from '../rendering/RealisticOceanFloor'

const origin = { x: 0, y: -10, z: 40 }
const ahead = { x: 0, y: 0, z: -1 }
const at = (x: number, distance: number, radius = 0.5) => ({
  x,
  y: origin.y,
  z: origin.z - distance,
  radius,
})

describe('pickCreature', () => {
  it('takes the nearest animal the click lands on', () => {
    const near = at(0.2, 5)
    expect(pickCreature(origin, ahead, [at(0, 12), near])).toBe(near)
  })

  it('prefers a direct hit behind a near miss', () => {
    const hit = at(0, 12)
    expect(pickCreature(origin, ahead, [at(0.55, 5), hit])).toBe(hit)
  })

  it('reaches a small far animal just off the click', () => {
    const tiny = at(0.3, 20, 0.05)
    expect(pickCreature(origin, ahead, [tiny])).toBe(tiny)
  })

  it('ignores animals behind the camera, out of range or well off the click', () => {
    const targets = [at(0, -5), at(0, PICK_RANGE + 1), at(3, 10)]
    expect(pickCreature(origin, ahead, targets)).toBeUndefined()
  })

  it('does not see through a hero rock', () => {
    const rock = HERO_ROCKS[2]
    const y = seabedY(rock.x, rock.z) + 0.5
    const from = { x: rock.x, y, z: rock.z + 6 }
    const hidden = { x: rock.x, y, z: rock.z - 6, radius: 0.5 }
    expect(pickCreature(from, ahead, [hidden])).toBeUndefined()
  })
})

describe('creature facts', () => {
  it('covers every simulated type and fish species', () => {
    for (let type = 0; type <= 9; type++) expect(creatureFact(type, 0)).toBeDefined()
    expect(new Set([0, 1, 2, 3].map((v) => creatureFact(0, v)?.name)).size).toBe(4)
  })

  it('covers every ambient reef animal', () => {
    const { group } = new ExtraOceanLife(new THREE.Scene(), -30)
    const kinds = new Set(group.children.map((c) => c.userData.kind as string))
    expect(kinds.size).toBeGreaterThan(0)
    for (const kind of kinds) expect(EXTRA_LIFE_FACTS[kind], kind).toBeDefined()
  })
})
