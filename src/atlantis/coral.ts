import * as THREE from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { mulberry32 } from './prng'

/** Where a colony grips, and the way out of the stone there. */
export interface CoralSite {
  position: THREE.Vector3
  normal: THREE.Vector3
  /** Half length of the whole colony along the stone, in metres. */
  size: number
}

// Redder than the art palette, because the water takes the red out on the way to the eye.
const PALETTE = [0xb8787a, 0xa87468, 0x986a74].map((hex) => new THREE.Color(hex))

/**
 * Knobbly coral colonies in one geometry. It carries the same attributes as the kelp, with no
 * sway, so both can share a draw call.
 */
export function createCoralGeometry(
  sites: readonly CoralSite[],
  seed: number,
  detail: number
): THREE.BufferGeometry {
  const random = mulberry32(seed)
  const ball = new THREE.IcosahedronGeometry(1, detail > 0.6 ? 2 : detail > 0.5 ? 1 : 0)
  ball.deleteAttribute('uv')
  ball.deleteAttribute('normal')
  const knob = mergeVertices(ball)
  const source = knob.getAttribute('position')
  const triangles = knob.getIndex()
  if (!triangles) throw new Error('atlantis: coral knob has no index')

  const position: number[] = []
  const color: number[] = []
  const index: number[] = []
  const side = new THREE.Vector3()
  const up = new THREE.Vector3()
  const centre = new THREE.Vector3()
  const local = new THREE.Vector3()
  const shade = new THREE.Color()
  for (const { position: root, normal, size } of sites) {
    side.set(-normal.z, 0, normal.x)
    if (side.lengthSq() < 0.01) side.set(1, 0, 0)
    side.normalize()
    up.crossVectors(normal, side)
    const tint = PALETTE[Math.floor(random() * PALETTE.length)]
    const knobs = Math.round((34 + random() * 12) * Math.min(1, 0.2 + detail * 0.8))
    for (let k = 0; k < knobs; k++) {
      const angle = random() * Math.PI * 2
      const away = Math.sqrt(random())
      // Biggest in the middle, so a colony swells out of the stone and thins to its rim.
      // Two thirds are crust that spreads along the joint; the rest are stubby fingers on top.
      const crust = k % 3 !== 0
      const radius =
        size * (0.24 - 0.12 * away) * (crust ? 0.9 + random() * 0.7 : 0.4 + random() * 0.3)
      centre
        .copy(root)
        .addScaledVector(side, Math.cos(angle) * away * size)
        .addScaledVector(up, Math.sin(angle) * away * size * 0.42)
        .addScaledVector(normal, crust ? 0 : radius * 1.5)
      const phase = random() * 20
      const first = position.length / 3
      for (let i = 0; i < source.count; i++) {
        local.fromBufferAttribute(source, i)
        const lump =
          1 + 0.34 * Math.sin(local.x * 7 + phase) * Math.sin(local.y * 7 + local.z * 6 + phase)
        const out = local.dot(normal)
        // Pressed flat, so neighbours run together into a crust.
        local.addScaledVector(normal, (crust ? -0.55 : 1.1) * out)
        position.push(
          centre.x + local.x * radius * lump,
          centre.y + local.y * radius * lump,
          centre.z + local.z * radius * lump
        )
        // Dark where it meets the stone, pale at the growing tips.
        shade.copy(tint).multiplyScalar(crust ? 0.55 + 0.25 * out : 0.7 + 0.35 * out)
        color.push(shade.r, shade.g, shade.b)
      }
      for (let i = 0; i < triangles.count; i++) index.push(first + triangles.getX(i))
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3))
  geometry.setAttribute(
    'sway',
    new THREE.Float32BufferAttribute(new Float32Array(position.length), 3)
  )
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}
