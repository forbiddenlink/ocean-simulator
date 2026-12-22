import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { ATLANTIS_SWIM_VOLUME } from '../atlantis/constants'
import { PathMetrics } from '../atlantis/metrics'
import { shelfFloorY } from '../atlantis/shelf'
import { FLYTHROUGH } from '../atlantis/shots'
import { CameraController } from '../rendering/CameraController'
import { createKeyframeTiming } from '../rendering/cinematicTiming'

describe('keyframe timing', () => {
  it('reaches each keyframe at its time and never runs backwards', () => {
    const timing = createKeyframeTiming(FLYTHROUGH.times)
    const last = FLYTHROUGH.times.length - 1
    for (const [i, t] of FLYTHROUGH.times.entries()) expect(timing(t)).toBeCloseTo(i / last, 9)
    let previous = 0
    for (let t = 0; t <= FLYTHROUGH.duration; t += 0.05) {
      const u = timing(t)
      expect(u).toBeGreaterThanOrEqual(previous)
      previous = u
    }
  })
})

describe('atlantis flythrough', () => {
  it('runs 60 s inside the swim volume within the speed and yaw limits', () => {
    const camera = new THREE.PerspectiveCamera()
    const controller = new CameraController(camera, { attachInput: false })
    const metrics = new PathMetrics()
    controller.playCinematic(FLYTHROUGH.path, FLYTHROUGH.duration, false, FLYTHROUGH.times)

    let clearance = Number.POSITIVE_INFINITY
    let frames = 0
    while (controller.isCinematic() && frames < 10_000) {
      const dt = frames === 0 ? 0 : 1 / 60
      controller.update(dt)
      metrics.sample(camera, dt)
      const { x, y, z } = camera.position
      clearance = Math.min(clearance, y - shelfFloorY(x, z))
      expect(Math.abs(x)).toBeLessThanOrEqual(ATLANTIS_SWIM_VOLUME.maxX)
      expect(z).toBeLessThanOrEqual(ATLANTIS_SWIM_VOLUME.maxZ)
      expect(y).toBeLessThanOrEqual(ATLANTIS_SWIM_VOLUME.ceiling)
      frames++
    }

    console.log(
      `flythrough: ${(frames / 60).toFixed(1)} s, peak ${metrics.peakSpeed.toFixed(1)} m/s, yaw ${metrics.peakYawRate.toFixed(1)} deg/s, floor clearance ${clearance.toFixed(2)} m`
    )
    expect(frames / 60).toBeCloseTo(60, 0)
    expect(metrics.peakSpeed).toBeLessThanOrEqual(FLYTHROUGH.peakSpeed)
    expect(metrics.peakYawRate).toBeLessThanOrEqual(FLYTHROUGH.maxYawRate)
    expect(clearance).toBeGreaterThanOrEqual(ATLANTIS_SWIM_VOLUME.clearance)
  })
})
