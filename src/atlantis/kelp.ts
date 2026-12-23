import * as THREE from 'three'
import { applyCaustics } from '../rendering/causticLight'
import { mulberry32 } from './prng'

export interface Holdfast {
  position: THREE.Vector3
  /** Radius the stipes are spread over. */
  spread: number
  stipes: number
  minHeight: number
  maxHeight: number
}

// Browner than the art palette, because the water takes the red out on the way to the eye.
const YOUNG = new THREE.Color(0x8f7a30)
const OLD = new THREE.Color(0x5a4d22)
/** One sway takes eight seconds. */
const SWAY_RATE = (Math.PI * 2) / 8

/** Grows vertices into plain arrays, so one draw call holds every plant. */
class PlantBuilder {
  readonly position: number[] = []
  readonly normal: number[] = []
  readonly color: number[] = []
  /** x: metres above the holdfast, y: phase of the plant, z: distance out along a blade. */
  readonly sway: number[] = []
  readonly index: number[] = []

  vertex(
    p: THREE.Vector3,
    n: THREE.Vector3,
    c: THREE.Color,
    height: number,
    phase: number,
    out: number
  ): number {
    this.position.push(p.x, p.y, p.z)
    this.normal.push(n.x, n.y, n.z)
    this.color.push(c.r, c.g, c.b)
    this.sway.push(height, phase, out)
    return this.position.length / 3 - 1
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.index.push(a, b, c, b, d, c)
  }
}

const point = new THREE.Vector3()
const normal = new THREE.Vector3()
const shade = new THREE.Color()
const rib = new THREE.Color()
const centre = new THREE.Vector3()
const ahead = new THREE.Vector3()
const behind = new THREE.Vector3()
const across = new THREE.Vector3()

/**
 * One plant: a short stem that opens into a single long ribbon, ruffled at the edges and drawn
 * out to a point, streaming with the current along +x.
 */
function addRibbon(
  plant: PlantBuilder,
  root: THREE.Vector3,
  height: number,
  random: () => number,
  detail: number
): void {
  const phase = random() * Math.PI * 2
  // The whole stand streams one way, each ribbon by its own amount.
  const lean = (random() - 0.5) * 1.3
  const bow = height * (0.22 + random() * 0.34)
  const wander = 0.25 + random() * 0.4
  const width = 0.13 + height * (0.012 + random() * 0.009)
  const facing = random() * Math.PI
  const turn = (random() - 0.5) * 3.4
  const tone = random()
  const steps = Math.max(6, Math.round((7 + height * 1.5) * detail))
  const spine = (t: number, target: THREE.Vector3) =>
    target.set(
      root.x + Math.cos(lean) * bow * t ** 1.7 + Math.sin(t * height * 0.6 + phase) * wander * t,
      root.y + height * t * (1 - 0.14 * t * t),
      root.z + Math.sin(lean) * bow * t ** 1.7 + Math.cos(t * height * 0.5 + phase) * wander * t
    )

  let previous = -1
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    spine(t, centre)
    spine(Math.min(1, t + 0.02), ahead)
      .sub(spine(Math.max(0, t - 0.02), behind))
      .normalize()
    const angle = facing + turn * t
    across.set(Math.cos(angle), 0, Math.sin(angle))
    across.addScaledVector(ahead, -across.dot(ahead)).normalize()
    normal.crossVectors(across, ahead).normalize()
    // Stem for the first tenth, widest at a third of the way, then a long taper.
    const open = THREE.MathUtils.smoothstep(t, 0.03, 0.3)
    const half = 0.025 + width * open * (1 - t) ** 0.55
    shade
      .copy(OLD)
      .lerp(YOUNG, 0.2 + 0.75 * t + tone * 0.2)
      .multiplyScalar(0.8 + tone * 0.45)
    const first = plant.position.length / 3
    for (const edge of [-1, 0, 1]) {
      // The edges ripple against each other while the midrib stays flat.
      const ruffle =
        edge * edge * open * 0.32 * width * Math.sin(t * height * 3.1 + edge * 1.3 + phase)
      point
        .copy(centre)
        .addScaledVector(across, half * edge)
        .addScaledVector(normal, ruffle)
      if (edge === 0) rib.copy(shade).multiplyScalar(0.72)
      plant.vertex(point, normal, edge === 0 ? rib : shade, height * t, phase, 0)
    }
    if (previous >= 0) {
      plant.quad(previous, previous + 1, first, first + 1)
      plant.quad(previous + 1, previous + 2, first + 1, first + 2)
    }
    previous = first
  }
}

/** The knot of root fingers that grips the stone. */
function addGrip(
  plant: PlantBuilder,
  base: THREE.Vector3,
  spread: number,
  random: () => number,
  fingers: number
): void {
  shade.copy(OLD).lerp(YOUNG, 0.35)
  for (let i = 0; i < fingers; i++) {
    const angle = (i / fingers) * Math.PI * 2 + random() * 0.4
    const reach = spread * (0.7 + random() * 0.7)
    const outX = Math.cos(angle)
    const outZ = Math.sin(angle)
    let previous = -1
    for (let k = 0; k <= 4; k++) {
      const s = k / 4
      const radius = 0.09 * (1.1 - 0.8 * s)
      const y = base.y + 0.28 * (1 - s) ** 1.6 + radius * 0.4
      let first = -1
      for (let j = 0; j <= 4; j++) {
        const turn = (j / 4) * Math.PI * 2
        normal.set(-outZ * Math.cos(turn), Math.sin(turn), outX * Math.cos(turn))
        point
          .set(base.x + outX * reach * s, y, base.z + outZ * reach * s)
          .addScaledVector(normal, radius)
        const id = plant.vertex(point, normal, shade, 0, 0, 0)
        if (j === 0) first = id
      }
      if (previous >= 0) {
        for (let j = 0; j < 4; j++)
          plant.quad(previous + j, previous + j + 1, first + j, first + j + 1)
      }
      previous = first
    }
  }
}

/** Giant kelp for the given holdfasts, all in one geometry. The same seed grows the same plants. */
export function createKelpGeometry(
  holdfasts: readonly Holdfast[],
  seed: number,
  detail: number
): THREE.BufferGeometry {
  const random = mulberry32(seed)
  const plant = new PlantBuilder()
  const root = new THREE.Vector3()
  for (const { position, spread, stipes, minHeight, maxHeight } of holdfasts) {
    for (let i = 0; i < stipes; i++) {
      const angle = random() * Math.PI * 2
      const away = Math.sqrt(random()) * spread
      root.set(position.x + Math.cos(angle) * away, position.y, position.z + Math.sin(angle) * away)
      if (i === 0) addGrip(plant, position, 0.5, random, Math.round(8 * detail))
      addRibbon(plant, root, minHeight + (maxHeight - minHeight) * random(), random, detail)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(plant.position, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(plant.normal, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(plant.color, 3))
  geometry.setAttribute('sway', new THREE.Float32BufferAttribute(plant.sway, 3))
  geometry.setIndex(plant.index)
  // The sway moves tips by up to about a metre and a half.
  geometry.computeBoundingSphere()
  if (geometry.boundingSphere) geometry.boundingSphere.radius += 1.5
  return geometry
}

/** Kelp that sways as one body, taller parts later and further, and glows where sun is behind it. */
export function createKelpMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.6,
    side: THREE.DoubleSide,
  })
  material.onBeforeCompile = (shader) => {
    applyCaustics(shader)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec3 sway;\nuniform float uCausticTime;'
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
{
  float swing = uCausticTime * ${SWAY_RATE.toFixed(4)} - sway.x * 0.16 + sway.y * 0.35;
  float bend = 0.011 * sway.x * sway.x / (1.0 + 0.06 * sway.x);
  transformed.x += bend * (0.45 + sin(swing));
  transformed.z += bend * 0.55 * sin(swing * 0.73 + sway.y);
  transformed.y += sway.z * 0.16 * sin(uCausticTime * 1.3 + sway.x * 1.7 + sway.y);
}`
      )
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.0, 0.8, 0.35) * 0.22;`
    )
  }
  material.customProgramCacheKey = () => 'atlantis-kelp'
  return material
}
