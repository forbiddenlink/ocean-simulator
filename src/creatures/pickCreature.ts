import { pushOutOfHeroRocks } from '../rendering/heroReefLayout'

interface Vec3 {
  x: number
  y: number
  z: number
}

/** An animal that a click can land on, as a sphere. */
export interface PickTarget extends Vec3 {
  radius: number
}

/** Farther than this an animal is a shape in the haze, not something to read about. */
export const PICK_RANGE = 25
/** Extra reach per metre of distance (about 1.1 degrees), so small far animals can be hit. */
const ANGULAR_SLACK = 0.02
const ROCK_STEP = 0.5

const sample = { x: 0, y: 0, z: 0 }

function behindRock(origin: Vec3, dir: Vec3, distance: number): boolean {
  for (let t = ROCK_STEP; t < distance; t += ROCK_STEP) {
    sample.x = origin.x + dir.x * t
    sample.y = origin.y + dir.y * t
    sample.z = origin.z + dir.z * t
    if (pushOutOfHeroRocks(sample, 0)) return true
  }
  return false
}

/**
 * The animal under a click, or undefined. `dir` must be a unit vector. A direct hit wins over
 * a near miss, the closest direct hit wins over ones behind it, and rock hides what is behind.
 */
export function pickCreature<T extends PickTarget>(
  origin: Vec3,
  dir: Vec3,
  targets: Iterable<T>
): T | undefined {
  let best: T | undefined
  let bestRank = Number.POSITIVE_INFINITY
  for (const target of targets) {
    const x = target.x - origin.x
    const y = target.y - origin.y
    const z = target.z - origin.z
    const along = x * dir.x + y * dir.y + z * dir.z
    if (along <= 0 || along > PICK_RANGE) continue
    const miss = Math.sqrt(Math.max(0, x * x + y * y + z * z - along * along))
    if (miss > target.radius + along * ANGULAR_SLACK) continue
    const rank = miss <= target.radius ? along : PICK_RANGE + miss
    if (rank >= bestRank || behindRock(origin, dir, along - target.radius)) continue
    best = target
    bestRank = rank
  }
  return best
}
