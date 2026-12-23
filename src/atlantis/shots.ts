import data from '../../docs/sunken-atlantis/review-shots.json'

export type Vec3 = [number, number, number]

export interface Shot {
  key: number
  position: Vec3
  lookAt: Vec3
}

/** Seed the review shots were framed for. */
export const SHOT_SEED: number = data.seed

export const SHOTS = data.shots as unknown as Shot[]

const keyframes = data.flyThrough.keyframes as unknown as Array<{
  t: number
  position: Vec3
  lookAt: Vec3
}>

/** The scripted flythrough in the shape CameraController.playCinematic takes. */
export const FLYTHROUGH = {
  duration: data.flyThrough.durationSeconds,
  times: keyframes.map((k) => k.t),
  path: keyframes.map((k) => ({ pos: k.position, look: k.lookAt })),
  peakSpeed: data.flyThrough.peakSpeedMetresPerSecond,
  maxYawRate: data.flyThrough.maxYawDegreesPerSecond,
}
