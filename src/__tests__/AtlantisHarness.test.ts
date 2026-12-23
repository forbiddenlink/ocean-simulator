import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { FrameRecorder } from '../atlantis/bench'
import { ATLANTIS_SWIM_VOLUME, SHELF_Y } from '../atlantis/constants'
import { SwimHarness } from '../atlantis/harness'
import { PathMetrics } from '../atlantis/metrics'
import { createPlaceholderWorld } from '../atlantis/placeholder'
import { mulberry32 } from '../atlantis/prng'
import { shelfFloorY } from '../atlantis/shelf'
import { SHOTS } from '../atlantis/shots'
import { clampToSwimVolume } from '../rendering/CameraController'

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

describe('shelf floor', () => {
  it('is flat under the city, climbs the reef wall and drops past the edge', () => {
    expect(shelfFloorY(0, 0)).toBe(SHELF_Y)
    expect(shelfFloorY(0, -170)).toBe(SHELF_Y)
    expect(shelfFloorY(0, -240)).toBe(-6)
    expect(shelfFloorY(0, 200)).toBe(SHELF_Y)
    expect(shelfFloorY(0, 260)).toBe(-120)
  })
})

describe('atlantis swim volume', () => {
  it('keeps 10,000 random positions inside and at least 1 m above the floor', () => {
    const random = mulberry32(1177)
    const between = (min: number, max: number) => min + (max - min) * random()
    const position = new THREE.Vector3()
    const v = ATLANTIS_SWIM_VOLUME
    for (let i = 0; i < 10_000; i++) {
      position.set(between(-500, 500), between(-200, 50), between(-500, 500))
      clampToSwimVolume(position, v, shelfFloorY)
      expect(position.x >= v.minX && position.x <= v.maxX).toBe(true)
      expect(position.z >= v.minZ && position.z <= v.maxZ).toBe(true)
      expect(position.y).toBeLessThanOrEqual(v.ceiling)
      expect(position.y - shelfFloorY(position.x, position.z)).toBeGreaterThanOrEqual(1 - 1e-9)
    }
  })
})

describe('swim harness', () => {
  const create = () => {
    const camera = new THREE.PerspectiveCamera()
    return { camera, harness: new SwimHarness(camera) }
  }

  it('lands on each of the six review shots and holds still there', () => {
    const { camera, harness } = create()
    const direction = new THREE.Vector3()
    for (const shot of SHOTS) {
      harness.goToShot(shot.key)
      for (let i = 0; i < 30; i++) harness.update(1 / 60)
      expect(camera.position.toArray()).toEqual(shot.position)
      const wanted = new THREE.Vector3(...shot.lookAt).sub(camera.position).normalize()
      expect(camera.getWorldDirection(direction).dot(wanted)).toBeCloseTo(1, 6)
    }
  })

  it('swims where it looks and turns right on a positive turn', () => {
    const { camera, harness } = create()
    harness.setPose([0, -20, 0], [0, -20, -10])
    harness.input.forward = true
    for (let i = 0; i < 180; i++) harness.update(1 / 60)
    expect(camera.position.z).toBeLessThan(-15)
    harness.input.forward = false

    harness.setPose([0, -20, 0], [0, -20, -10])
    harness.input.turn = Math.PI / 2
    harness.update(1 / 60)
    expect(camera.getWorldDirection(new THREE.Vector3()).x).toBeCloseTo(1, 5)
  })

  it('hands control back when the player moves during the flythrough', () => {
    const { harness } = create()
    harness.playFlythrough()
    harness.update(1 / 60)
    expect(harness.flying).toBe(true)
    harness.input.forward = true
    harness.update(1 / 60)
    expect(harness.flying).toBe(false)
    expect(harness.flightCompleted).toBe(false)
  })

  it('builds no vectors, matrices or quaternions over 600 frames', () => {
    const { camera, harness } = create()
    const metrics = new PathMetrics()
    const recorder = new FrameRecorder()
    const frame = () => {
      harness.update(1 / 60)
      metrics.sample(camera, 1 / 60)
      recorder.record(16.7, harness.flightSeconds, 2, 1000)
    }
    harness.playFlythrough()

    built.count = 0
    for (let i = 0; i < 300; i++) frame()
    harness.input.forward = true
    harness.input.up = true
    for (let i = 0; i < 300; i++) {
      harness.input.turn = 0.01
      harness.input.tilt = 0.002
      frame()
    }
    expect(built.count).toBe(0)

    // The counter does see construction, so the zero above means something.
    new THREE.Vector3()
    expect(built.count).toBe(1)
  })
})

describe('frame recorder', () => {
  it('reports percentiles and the worst counts per second of path', () => {
    const recorder = new FrameRecorder()
    for (let i = 1; i <= 100; i++) recorder.record(i, i / 100, i, i * 10)
    const summary = recorder.summary()
    expect(summary).toMatchObject({ frames: 100, p50: 50, p95: 95, p99: 99, max: 100 })
    expect(summary.drawCallsPerSecond[0]).toBe(99)
    expect(summary.drawCallsPerSecond[1]).toBe(100)
    const times: number[] = [1]
    recorder.copyTimesTo(times)
    expect(times).toHaveLength(100)
  })
})

describe('atlantis draw-call budget', () => {
  // Visible draw-call limit per tier, from docs/sunken-atlantis/prompt.md.
  const DRAW_CALLS = [50, 90, 160, 220]
  const TRIANGLES = [150_000, 350_000, 1_200_000, 1_800_000]

  it('keeps the placeholder world far inside every tier', () => {
    let meshes = 0
    let triangles = 0
    const materials = new Set<THREE.Material>()
    createPlaceholderWorld().traverse((object) => {
      const mesh = object as THREE.InstancedMesh
      if (!mesh.isMesh) return
      meshes++
      materials.add(mesh.material as THREE.Material)
      const indices = mesh.geometry.index?.count ?? mesh.geometry.getAttribute('position').count
      triangles += (indices / 3) * (mesh.isInstancedMesh ? mesh.count : 1)
    })

    expect(meshes).toBeLessThanOrEqual(4)
    expect(materials.size).toBeLessThanOrEqual(4)
    for (let tier = 0; tier < 4; tier++) {
      expect(meshes).toBeLessThan(DRAW_CALLS[tier])
      expect(triangles).toBeLessThan(TRIANGLES[tier])
    }
  })
})
