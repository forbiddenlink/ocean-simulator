import * as THREE from 'three'
import { pushOutOfHeroRocks } from './heroReefLayout'
import { seabedY } from './RealisticOceanFloor'

type Triple = [number, number, number]

/** A camera pose: where it is and the point it faces. */
export interface Viewpoint {
  pos: Triple
  look: Triple
}

/** The intro ends here, low between the coral banks and facing the arch. */
export const REEF_VIEW: Viewpoint = { pos: [0, -28.2, 6], look: [0.4, -27.6, -22] }

/** The composed views, in the order the Next view button visits them. */
export const VIEWPOINTS: readonly Viewpoint[] = [
  REEF_VIEW,
  // Close under the arch, looking up through it.
  { pos: [0.2, -27.8, -14.5], look: [0.7, -25.6, -30] },
  // At the foot of the kelp, looking up the stems.
  { pos: [-12, -27, 7], look: [-9, -21, -5] },
  // Above the reef in open water, where the big animals pass.
  { pos: [4, -15, 18], look: [-2, -22, -16] },
  // Just below the waves, looking up at them.
  { pos: [0, -6, 12], look: [3, 1, -6] },
]

/** Rock clearance along a glide. Less than the swimming margin, so a glide can start at a rock. */
const GLIDE_MARGIN = 0.4
const GLIDE_SAMPLES = 60

const point = new THREE.Vector3()

function isClear(path: readonly Triple[]): boolean {
  const curve = new THREE.CatmullRomCurve3(
    path.map((p) => new THREE.Vector3(...p)),
    false,
    'catmullrom',
    0.5
  )
  for (let i = 1; i < GLIDE_SAMPLES; i++) {
    curve.getPoint(i / GLIDE_SAMPLES, point)
    if (point.y < seabedY(point.x, point.z) + 0.5) return false
    if (pushOutOfHeroRocks(point, GLIDE_MARGIN)) return false
  }
  return true
}

/** The middle point of a glide, raised only as far as needed to pass over rock. */
export function glideMidpoint(from: Triple, to: Triple): Triple {
  const mid: Triple = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2]
  while (mid[1] < -2 && !isClear([from, mid, to])) mid[1] += 1
  return mid
}

/** Seconds for a glide: long trips take longer, but none drags. */
export function glideDuration(from: Triple, to: Triple): number {
  const distance = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2])
  return THREE.MathUtils.clamp(2.5 + distance * 0.12, 3, 7)
}
