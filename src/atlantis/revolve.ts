import * as THREE from 'three'
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

/** One point of a turned profile. */
export interface ProfilePoint {
  r: number
  y: number
  /** Contact darkening baked at this height: 1 open, 0 fully occluded. */
  ao?: number
  /** Depth of the flutes cut here, in metres. */
  flute?: number
}

export interface RevolveOptions {
  segments: number
  flutes?: number
  /** Stone blocks around the circumference, 0 for one solid drum; written to uv.x in block units. */
  blocks?: number
  /** Height (or tread depth) of one course along the profile, in metres. */
  course?: number
  /** Shifts the surface outwards or upwards per angle, for drifted sand. */
  offset?: (angle: number, point: ProfilePoint) => { r: number; y: number }
}

/** Edges sharper than this stay sharp; the small bevels in every profile catch the light. */
const CREASE_ANGLE = 0.55

/**
 * Turns a profile around the Y axis. List the points from the bottom outside upwards so that
 * the faces point outwards.
 */
export function revolve(profile: ProfilePoint[], options: RevolveOptions): THREE.BufferGeometry {
  const { segments, flutes = 0, blocks = 1, course = 1, offset } = options
  const positions: number[] = []
  const uvs: number[] = []
  const ao: number[] = []
  const indices: number[] = []
  let along = 0
  profile.forEach((point, row) => {
    const previous = profile[Math.max(0, row - 1)]
    along += Math.hypot(point.r - previous.r, point.y - previous.y)
    for (let i = 0; i <= segments; i++) {
      const angle = (i / segments) * Math.PI * 2
      const s = flutes ? ((i / segments) * flutes * 2) % 2 : 0
      const cut = point.flute ? point.flute * Math.sqrt(Math.max(0, 1 - ((s - 1) / 0.86) ** 2)) : 0
      const moved = offset?.(angle, point)
      const r = Math.max(0, point.r - cut + (moved?.r ?? 0))
      positions.push(Math.cos(angle) * r, point.y + (moved?.y ?? 0), Math.sin(angle) * r)
      uvs.push((i / segments) * blocks, along / course)
      ao.push((point.ao ?? 1) * (point.flute ? 1 - (0.45 * cut) / point.flute : 1))
      if (row === profile.length - 1 || i === segments) continue
      const a = row * (segments + 1) + i
      const b = a + segments + 1
      indices.push(a, b, a + 1, b, b + 1, a + 1)
    }
  })
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setAttribute('ao', new THREE.Float32BufferAttribute(ao, 1))
  geometry.setIndex(indices)
  return toCreasedNormals(geometry, CREASE_ANGLE)
}

/** Profile of concentric steps climbing inwards, each edge bevelled and each inner corner dark. */
export function stepProfile(
  radii: number[],
  bottom: number,
  rise: number,
  innerRadius: number
): ProfilePoint[] {
  const bevel = Math.min(0.06, rise * 0.2)
  const points: ProfilePoint[] = []
  radii.forEach((r, i) => {
    const low = bottom + i * rise
    const next = radii[i + 1] ?? innerRadius
    points.push(
      { r, y: low, ao: 0.35 },
      { r, y: low + Math.min(0.25, rise * 0.5), ao: 0.85 },
      { r, y: low + rise - bevel },
      { r: r - bevel, y: low + rise },
      { r: Math.max(next + 0.5, (r + next) / 2), y: low + rise },
      { r: next + 0.12, y: low + rise, ao: 0.6 },
      { r: next, y: low + rise, ao: 0.35 }
    )
  })
  return points
}

/** Gives a geometry from another generator the attributes the Atlantis materials read. */
export function withAo(geometry: THREE.BufferGeometry, ao = 1): THREE.BufferGeometry {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry
  const count = flat.getAttribute('position').count
  flat.setAttribute('ao', new THREE.Float32BufferAttribute(new Float32Array(count).fill(ao), 1))
  return flat
}
