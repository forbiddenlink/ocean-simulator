import type * as THREE from 'three'
import { seabedY } from './RealisticOceanFloor'

/**
 * Where the opening reef stands: two rocky banks beside a sand channel that runs away from
 * the opening camera (toward -Z) to a stone arch. Positions are fixed, so the first view is
 * always the composed one. Everything that needs to know about the rocks (corals, kelp,
 * boulders, the camera, fish) reads this file.
 */
export interface HeroRock {
  x: number
  z: number
  /** Half-size across and up, in metres. */
  radius: number
  height: number
  yaw: number
  variant: 0 | 1 | 2
}

export const HERO_ROCKS: readonly HeroRock[] = [
  // Foreground, close on both sides of the opening camera.
  { x: -5.4, z: -1.5, radius: 2.7, height: 1.5, yaw: 0.4, variant: 0 },
  { x: 5.7, z: -3, radius: 2.8, height: 1.8, yaw: 2.1, variant: 1 },
  // Middle ground, stepping up as the channel recedes.
  { x: -6.9, z: -7.5, radius: 3.3, height: 2.9, yaw: 1.3, variant: 2 },
  { x: 6.6, z: -9.5, radius: 3.1, height: 2.5, yaw: 4.4, variant: 0 },
  { x: -4.9, z: -13, radius: 2.2, height: 1.4, yaw: 5.2, variant: 1 },
  { x: 4.9, z: -15, radius: 2, height: 1.3, yaw: 3.3, variant: 2 },
  { x: -11.5, z: -4, radius: 3, height: 2.3, yaw: 2.7, variant: 1 },
  { x: 11.8, z: -5.5, radius: 3.2, height: 2.6, yaw: 0.9, variant: 2 },
  // Background walls that hold the arch.
  { x: -9.5, z: -16.5, radius: 4.1, height: 5, yaw: 0.2, variant: 0 },
  { x: 9.6, z: -17.5, radius: 4, height: 4.6, yaw: 1.9, variant: 1 },
  { x: -8.2, z: -25, radius: 4.4, height: 6.6, yaw: 3.8, variant: 1 },
  { x: 9.4, z: -26, radius: 4.6, height: 7.4, yaw: 5.6, variant: 0 },
]

/** The swim-through arch at the end of the channel, opening along Z. */
export const HERO_ARCH = { x: 0.6, z: -24, span: 5.2, tube: 1.6 } as const

/** The large anemone by the opening camera that the clownfish live in. Height is to its tentacle tips. */
export const HOST_ANEMONE = { x: -1.9, z: -0.6, radius: 0.72, height: 0.95 } as const

/** Kelp that frames the opening view. */
export const HERO_KELP: ReadonlyArray<{ x: number; z: number }> = [
  { x: -8.6, z: 0.5 },
  { x: -9.8, z: -2.2 },
  { x: -8.9, z: -4.6 },
  { x: 9.2, z: -0.8 },
  { x: 10.4, z: -3 },
  { x: 9.4, z: -6.4 },
  { x: -13, z: -9.5 },
  { x: -14.2, z: -12.5 },
  { x: 13.4, z: -10.5 },
  { x: 14.6, z: -14 },
  { x: -14.5, z: -20 },
  { x: 15, z: -21.5 },
]

/**
 * Moves the x of a randomly placed boulder or kelp plant sideways out of the hero reef, so
 * nothing random blocks the composed view.
 */
export function clearOfHero(x: number, z: number): number {
  const inside = Math.abs(x) < 14 && z > -31 && z < 13
  return inside ? x + (x < 0 ? -28 : 28) : x
}

interface Ellipsoid {
  x: number
  y: number
  z: number
  radius: number
  height: number
}

let colliders: readonly Ellipsoid[] | undefined

/** Built on first use: the seabed module imports this one, so it is not ready at load. */
const buildColliders = (): readonly Ellipsoid[] => [
  ...HERO_ROCKS.map((r) => ({
    x: r.x,
    y: seabedY(r.x, r.z),
    z: r.z,
    radius: r.radius,
    height: r.height,
  })),
  ...Array.from({ length: 9 }, (_, i) => {
    const a = (i / 8) * Math.PI
    return {
      x: HERO_ARCH.x + Math.cos(a) * HERO_ARCH.span,
      y: heroArchBaseY() + Math.sin(a) * HERO_ARCH.span,
      z: HERO_ARCH.z,
      radius: HERO_ARCH.tube,
      height: HERO_ARCH.tube,
    }
  }),
]

/** World Y of the arch's feet, slightly buried. */
export function heroArchBaseY(): number {
  return seabedY(HERO_ARCH.x, HERO_ARCH.z) - 0.4
}

/** Moves a point that is inside a hero rock out to its surface plus `margin`. */
export function pushOutOfHeroRocks(
  p: Pick<THREE.Vector3, 'x' | 'y' | 'z'>,
  margin: number
): boolean {
  if (Math.abs(p.x) > 20 || p.z > 6 || p.z < -36) return false
  let moved = false
  colliders ??= buildColliders()
  for (const c of colliders) {
    const dx = p.x - c.x
    const dy = p.y - c.y
    const dz = p.z - c.z
    const r = c.radius + margin
    const h = c.height + margin
    const d = Math.sqrt((dx * dx + dz * dz) / (r * r) + (dy * dy) / (h * h))
    if (d >= 1) continue
    moved = true
    if (d < 1e-3) {
      p.y = c.y + h
      continue
    }
    p.x = c.x + dx / d
    p.y = c.y + dy / d
    p.z = c.z + dz / d
  }
  return moved
}
