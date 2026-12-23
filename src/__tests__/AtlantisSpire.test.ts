import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_SEED, SHELF_Y } from '../atlantis/constants'
import { createKelpGeometry } from '../atlantis/kelp'
import { ACTIVE_RELICS, selectRelics } from '../atlantis/relics'
import { SHOT_SEED } from '../atlantis/shots'
import { SPIRE_TOP } from '../atlantis/spire'
import type { Tier } from '../atlantis/tier'
import { createAtlantisWorld, sandBedY } from '../atlantis/world'

/** Counts every vector, matrix and quaternion built by the code under test. */
const built = vi.hoisted(() => ({ count: 0 }))
vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>()
  const counted = <T extends new (...args: any[]) => object>(Base: T): T =>
    class extends Base {
      constructor(...args: any[]) {
        super(...args)
        built.count++
      }
    }
  return {
    ...actual,
    Vector3: counted(actual.Vector3),
    Matrix4: counted(actual.Matrix4),
    Quaternion: counted(actual.Quaternion),
  }
})

const ids = (seed: number) =>
  selectRelics(seed)
    .map((relic) => relic.id)
    .sort()

describe('relic seed', () => {
  it('freezes the first seed from 1000 that hides the five relics in the review shots', () => {
    const wanted = ['S2', 'S3', 'S4', 'S6', 'S8']
    let seed = 1000
    while (seed < 5000 && ids(seed).join() !== wanted.join()) seed++
    expect(seed).toBe(1107)
    expect(DEFAULT_SEED).toBe(1107)
    expect(SHOT_SEED).toBe(1107)
  })

  it('always hides five different relics', () => {
    for (let seed = 0; seed < 500; seed++) expect(new Set(ids(seed)).size).toBe(ACTIVE_RELICS)
  })
})

describe('spire world', () => {
  // Per-tier limits from docs/sunken-atlantis/prompt.md. The Spire may take half of each,
  // because the city, the reef and the fish still have to fit beside it.
  const DRAW_CALLS = [50, 90, 160, 220]
  const TRIANGLES = [150_000, 350_000, 1_200_000, 1_800_000]

  it.each([0, 1, 2, 3] as Tier[])('stays inside half the budget on tier %i', (tier) => {
    let meshes = 0
    let triangles = 0
    createAtlantisWorld(tier).group.traverse((object) => {
      const mesh = object as THREE.InstancedMesh
      if (!mesh.isMesh) return
      meshes++
      const indices = mesh.geometry.index?.count ?? mesh.geometry.getAttribute('position').count
      triangles += (indices / 3) * (mesh.isInstancedMesh ? mesh.count : 1)
    })
    expect(meshes).toBeLessThan(DRAW_CALLS[tier] / 2)
    expect(triangles).toBeLessThan(TRIANGLES[tier] / 2)
  })

  it('turns the rings without building objects', () => {
    const world = createAtlantisWorld(0)
    const ring = world.group.getObjectByName('ring-0') as THREE.Object3D
    const before = ring.rotation.y
    built.count = 0
    for (let i = 1; i <= 600; i++) world.update(i / 60)
    expect(built.count).toBe(0)
    expect(ring.rotation.y).not.toBe(before)
  })

  it('has no broken vertices and keeps the tower below its height', () => {
    createAtlantisWorld(1).group.traverse((object) => {
      const mesh = object as THREE.Mesh
      if (!mesh.isMesh) return
      for (const name of ['position', 'normal']) {
        expect(Array.from(mesh.geometry.getAttribute(name).array).every(Number.isFinite)).toBe(true)
      }
      if (mesh.name !== 'spire-stone') return
      mesh.geometry.computeBoundingBox()
      expect(mesh.geometry.boundingBox?.max.y).toBeLessThanOrEqual(SPIRE_TOP)
    })
  })

  it('sinks the rim of the sand bed under the shelf all the way round', () => {
    for (let i = 0; i < 720; i++) {
      const angle = (i / 720) * Math.PI * 2
      for (const r of [62, 62.000001]) {
        expect(sandBedY(r * Math.cos(angle), r * Math.sin(angle))).toBeLessThan(SHELF_Y)
      }
    }
  })

  it('grows the same kelp from the same seed', () => {
    const at = {
      position: new THREE.Vector3(8, -32, 0),
      spread: 0.8,
      stipes: 3,
      minHeight: 4,
      maxHeight: 9,
    }
    const points = (seed: number) =>
      createKelpGeometry([at], seed, 0.5).getAttribute('position').array
    expect(points(7)).toEqual(points(7))
    expect(points(7)).not.toEqual(points(8))
  })
})
