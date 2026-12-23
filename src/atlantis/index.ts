import * as THREE from 'three'
import { DynamicResolution } from '../rendering/DynamicResolution'
import { FrameRecorder } from './bench'
import { CAMERA_FAR, CAMERA_FOV, CAMERA_FOV_PORTRAIT_PHONE, CAMERA_NEAR } from './constants'
import { attachDesktopControls } from './controls'
import { SwimHarness } from './harness'
import { createHud } from './hud'
import { dismissLoadingCard, titleLoadingCard } from './loading'
import { PathMetrics } from './metrics'
import { parseParams } from './params'
import { createSea } from './sea'
import type { Vec3 } from './shots'
import { detectTier, readTierSignals, TIER_SETTINGS, type Tier, TierWarmup } from './tier'
import { attachTouchLook } from './touch'
import { createAtlantisWorld } from './world'

export interface WorldKit {
  ready: Promise<void>
  setCamera(camera: { position: Vec3; lookAt: Vec3; fov: number }): void
  playFlythrough(): Promise<void>
  frameTimes: number[]
}

declare global {
  interface Window {
    __worldKit?: WorldKit
  }
}

/** Longest step the camera takes in one frame, after a stall or a hidden tab. */
const MAX_STEP_SECONDS = 0.1
const STATS_INTERVAL_MS = 500
const BENCHMARK_LAPS = 2

/** Entry point of the Sunken Atlantis mode, loaded only for ?mode=atlantis. */
export function startAtlantis(canvas: HTMLCanvasElement): void {
  titleLoadingCard()
  const params = parseParams(window.location.search)
  const signals = readTierSignals()
  let tier: Tier = params.tier === 'auto' ? detectTier(signals) : params.tier
  let warmup = params.tier === 'auto' ? new TierWarmup() : null

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: tier === 0 })
  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, CAMERA_NEAR, CAMERA_FAR)
  const world = createAtlantisWorld(tier)
  const sea = createSea(renderer, camera, tier)
  sea.scene.add(world.group)
  let time = 0
  const harness = new SwimHarness(camera)
  harness.goToShot(params.shot ?? 1)

  let resolution = new DynamicResolution({ targetMs: TIER_SETTINGS[tier].targetMs })
  /** Set by the review harness; null means the default for the screen shape. */
  let fixedFov: number | null = null

  const applyView = () => {
    const width = window.innerWidth
    const height = window.innerHeight
    const settings = TIER_SETTINGS[tier]
    const budget = Math.sqrt(settings.maxPixels / Math.max(1, width * height))
    camera.aspect = width / height
    camera.fov =
      fixedFov ?? (signals.coarsePointer && height > width ? CAMERA_FOV_PORTRAIT_PHONE : CAMERA_FOV)
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(
      Math.min(window.devicePixelRatio, settings.dprCap, budget) *
        settings.renderScale *
        resolution.scale
    )
    renderer.setSize(width, height)
    sea.setSize(width, height)
  }
  // Changes resolution and frame target only. Geometry and passes stay as built for the starting
  // tier, because rebuilding them mid-swim would freeze the picture.
  const setTier = (next: Tier) => {
    tier = next
    resolution = new DynamicResolution({ targetMs: TIER_SETTINGS[tier].targetMs })
    applyView()
  }
  applyView()
  window.addEventListener('resize', applyView)

  const recorder = new FrameRecorder()
  const metrics = new PathMetrics()
  const frameTimes: number[] = []
  let lapsLeft = 0
  let benchmarking = false
  let finishFlight: ((completed: boolean) => void) | null = null

  const startLap = () => {
    metrics.reset()
    harness.playFlythrough()
  }
  const fly = (laps: number) => {
    finishFlight?.(false)
    finishFlight = null
    warmup = null
    recorder.reset()
    frameTimes.length = 0
    lapsLeft = laps
    benchmarking = laps === BENCHMARK_LAPS
    startLap()
  }
  const endFlight = (completed: boolean) => {
    recorder.copyTimesTo(frameTimes)
    if (benchmarking) {
      const speed = metrics.peakSpeed.toFixed(1)
      const yaw = metrics.peakYawRate.toFixed(1)
      console.log(
        `[atlantis bench] ${completed ? 'complete' : 'interrupted'}, tier ${tier}, peak ${speed} m/s, yaw ${yaw} deg/s`,
        JSON.stringify(recorder.summary())
      )
    }
    lapsLeft = 0
    benchmarking = false
    finishFlight?.(completed)
    finishFlight = null
  }

  const touch = signals.coarsePointer || navigator.maxTouchPoints > 0
  const hud = createHud({
    input: harness.input,
    touch,
    dev: params.dev,
    cycleQuality: () => {
      warmup = null
      setTier(((tier + 3) % 4) as Tier)
    },
  })
  attachDesktopControls(canvas, harness.input, {
    shot: (key) => harness.goToShot(key),
    toggleHud: hud.toggle,
    flythrough: params.dev ? () => fly(1) : undefined,
    benchmark: params.dev ? () => fly(BENCHMARK_LAPS) : undefined,
  })
  attachTouchLook(canvas, harness.input)

  let last = 0
  let statsAt = 0
  renderer.setAnimationLoop((now: number) => {
    const ms = last ? now - last : 0
    last = now
    const dt = Math.min(ms / 1000, MAX_STEP_SECONDS)
    const flying = lapsLeft > 0
    harness.update(dt)
    time += dt
    world.update(time)
    sea.update(camera, dt)
    sea.render(camera, dt)
    if (ms === 0) return

    const { calls, triangles } = renderer.info.render
    if (flying) {
      metrics.sample(camera, dt)
      recorder.record(ms, harness.flightSeconds, calls, triangles)
      if (!harness.flying) {
        lapsLeft--
        if (harness.flightCompleted && lapsLeft > 0) startLap()
        else endFlight(harness.flightCompleted)
      }
    }
    const next = warmup?.addFrame(ms, tier) ?? null
    if (next !== null) {
      warmup = null
      if (next !== tier) setTier(next)
    }
    if (resolution.addFrameDelta(ms)) applyView()
    if (params.dev && now - statsAt > STATS_INTERVAL_MS) {
      statsAt = now
      const { x, y, z } = camera.position
      hud.setStats(
        `tier ${tier}  ${ms.toFixed(1)} ms\ndraw calls ${calls}  triangles ${triangles}\n` +
          `x ${x.toFixed(1)}  y ${y.toFixed(1)}  z ${z.toFixed(1)}\nF flythrough  B benchmark`
      )
    }
  })

  const ready = new Promise<void>((resolve) => {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => void dismissLoadingCard().then(resolve))
    )
  })

  if (params.dev) {
    window.__worldKit = {
      ready,
      frameTimes,
      setCamera: ({ position, lookAt, fov }) => {
        if (lapsLeft > 0) endFlight(false)
        harness.setPose(position, lookAt)
        fixedFov = fov
        applyView()
      },
      playFlythrough: () =>
        new Promise<void>((resolve, reject) => {
          fly(1)
          finishFlight = (completed) =>
            completed ? resolve() : reject(new Error('flythrough interrupted'))
        }),
    }
  }
}
