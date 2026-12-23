import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { SHELF_Y } from './constants'
import { type CoralSite, createCoralGeometry } from './coral'
import { createKelpGeometry, createKelpMaterial, type Holdfast } from './kelp'
import { createBronze, createMarble, createSand, LAMP_COLOR } from './materials'
import { mulberry32 } from './prng'
import { withAo } from './revolve'
import { shelfFloorY } from './shelf'
import {
  COURT_RADIUS,
  COURT_TOP,
  createBronzeGeometry,
  createRingGeometry,
  createStoneGeometry,
  LAMPS,
  RING_CENTRE_Y,
  RINGS,
} from './spire'
import type { Tier } from './tier'

/** Share of the full segment counts each tier builds. */
const DETAIL: Record<Tier, number> = { 0: 0.4, 1: 0.55, 2: 0.85, 3: 1 }
/** Fixed, because the Spire is a landmark: only relics and rubble change with the shared seed. */
const KELP_SEED = 41
const CORAL_SEED = 77

/** Radius and height above the court of the ledges kelp can grip: the court and tiers one and two. */
const LEDGES = [
  [8.7, 0],
  [7.45, 0.6],
  [6.55, 1.2],
] as const

/** Uneven stands by heading in degrees. Several ribbons share each grip, and every grip is on stone. */
function kelpHoldfasts(): Holdfast[] {
  const random = mulberry32(KELP_SEED)
  const stands = [
    // heading, half width, grips, shortest, tallest
    // The current runs along +x, so the thick growth sits in the lee, behind the tower.
    [322, 22, 7, 5, 13],
    [285, 9, 3, 4, 8],
    [178, 12, 4, 4, 9],
    [128, 5, 2, 3, 5],
  ] as const
  return stands.flatMap(([heading, width, grips, minHeight, maxHeight]) =>
    Array.from({ length: grips }, () => {
      const angle = THREE.MathUtils.degToRad(heading + (random() + random() - 1) * width)
      const [ledge, up] = LEDGES[Math.floor(random() * LEDGES.length)]
      const r = ledge + (random() - 0.5) * 0.3
      return {
        position: new THREE.Vector3(Math.cos(angle) * r, COURT_TOP + up, Math.sin(angle) * r),
        spread: 0.22,
        stipes: 5 + Math.floor(random() * 5),
        minHeight,
        maxHeight,
      }
    })
  )
}

/** A few colonies, each in a joint that shelters it: a step corner or the foot of the drum. */
function coralSites(): CoralSite[] {
  const random = mulberry32(CORAL_SEED)
  const joints = [
    // heading, radius and height of the joint above the court, half length
    [0.62, 7.0, 0.6, 0.75],
    [0.72, 6.1, 1.2, 0.6],
    [1.95, 6.1, 1.2, 0.8],
    [3.75, 7.0, 0.6, 0.8],
    [3.9, 5.2, 1.8, 0.6],
    [5.4, 7.9, 0, 0.7],
    [0.5, 3.66, 2.4, 0.6],
    [2.05, 3.66, 2.4, 0.7],
    [4.3, 3.66, 2.4, 0.6],
  ] as const
  return joints.map(([heading, r, up, size]) => {
    const angle = heading + (random() - 0.5) * 0.1
    const x = Math.cos(angle)
    const z = Math.sin(angle)
    return {
      position: new THREE.Vector3(x * (r + 0.05), COURT_TOP + up + 0.05, z * (r + 0.05)),
      normal: new THREE.Vector3(x, 1, z).normalize(),
      size,
    }
  })
}

export interface AtlantisWorld {
  group: THREE.Group
  /** Turns the rings to the given time in seconds. */
  update(time: number): void
}

const BED_INNER = COURT_RADIUS - 5
const BED_OUTER = 62

/** Height of the sand banked against the court wall, from the wall out to the open floor. */
export function sandBedY(x: number, z: number): number {
  const r = Math.hypot(x, z)
  const angle = Math.atan2(z, x)
  // Drifts pile up in the lee and thin out where the current scours the wall.
  const lee = 0.5 + 0.5 * Math.cos(angle)
  const uneven = 0.5 * Math.sin(angle * 5 + 1.3) + 0.35 * Math.sin(angle * 11 + 0.4)
  // Two big drifts have climbed the wall and spill a little way over the edge of the paving.
  const drift = (heading: number, width: number) =>
    Math.exp(-(((angle - heading) / width) ** 2)) * (0.85 + 0.15 * Math.sin(angle * 23))
  const bank = 1.1 + 0.4 * lee + 0.5 * uneven + 2.5 * drift(1.9, 0.26) + 2.1 * drift(0.5, 0.22)
  const away = Math.min(1, Math.max(0, (r - COURT_RADIUS) / (BED_OUTER - 1 - COURT_RADIUS)))
  const roll = 0.12 * Math.sin(x * 0.61 + 1.4 * Math.sin(z * 0.43)) * (1 - away)
  const inside = Math.max(0, COURT_RADIUS - r)
  return SHELF_Y - 0.15 + (bank + roll) * (1 - away) ** 2.4 - 0.1 * inside - 0.03 * inside ** 2
}

/** One ring of sand banked against the wall, darkest in the corner where the two meet. */
function createSandBed(detail: number): THREE.BufferGeometry {
  const bed = new THREE.RingGeometry(
    BED_INNER,
    BED_OUTER,
    Math.round(192 * detail),
    Math.round(26 * detail)
  )
  bed.rotateX(-Math.PI / 2)
  const position = bed.getAttribute('position')
  for (let i = 0; i < position.count; i++) {
    position.setY(i, sandBedY(position.getX(i), position.getZ(i)))
  }
  bed.computeVertexNormals()
  const flat = withAo(bed)
  const points = flat.getAttribute('position')
  const ao = flat.getAttribute('ao')
  for (let i = 0; i < points.count; i++) {
    const away = Math.abs(Math.hypot(points.getX(i), points.getZ(i)) - COURT_RADIUS) / 2.4
    // Sand that has climbed clear of the wall lies in the open light.
    const below = Math.min(1, Math.max(0, COURT_TOP - points.getY(i)))
    ao.setX(i, 1 - 0.6 * below * (1 - Math.min(1, away)))
  }
  return flat
}

function createShelf(detail: number): THREE.BufferGeometry {
  // 5 m cells from x -300..300 and z -260..320, past the swim volume on every side.
  const plane = new THREE.PlaneGeometry(600, 580, 120, 116)
  plane.rotateX(-Math.PI / 2)
  plane.translate(0, 0, 30)
  const position = plane.getAttribute('position')
  for (let i = 0; i < position.count; i++) {
    position.setY(i, shelfFloorY(position.getX(i), position.getZ(i)))
  }
  plane.computeVertexNormals()
  const merged = mergeGeometries([withAo(plane), createSandBed(detail)])
  if (!merged) throw new Error('atlantis: shelf parts have different attributes')
  return merged
}

/** Everything solid that exists so far: the shelf and the Astrolabe Spire on its court. */
export function createAtlantisWorld(tier: Tier): AtlantisWorld {
  const detail = DETAIL[tier]
  const group = new THREE.Group()
  const add = (name: string, geometry: THREE.BufferGeometry, material: THREE.Material) => {
    const mesh = new THREE.Mesh(geometry, material)
    mesh.name = name
    mesh.castShadow = name !== 'shelf'
    mesh.receiveShadow = true
    group.add(mesh)
    return mesh
  }
  add('shelf', createShelf(detail), createSand(COURT_RADIUS))
  add('spire-stone', createStoneGeometry(detail), createMarble())
  add('spire-bronze', createBronzeGeometry(detail), createBronze(false))

  const engraved = createBronze(true)
  const rings = RINGS.map((spec, i) => {
    const mesh = add(`ring-${i}`, createRingGeometry(spec.radius, detail), engraved)
    mesh.position.y = RING_CENTRE_Y
    mesh.rotation.order = 'YXZ'
    mesh.rotation.x = spec.tilt
    return mesh
  })
  const growth = mergeGeometries([
    createKelpGeometry(kelpHoldfasts(), KELP_SEED, detail),
    createCoralGeometry(coralSites(), CORAL_SEED, detail),
  ])
  if (!growth) throw new Error('atlantis: kelp and coral have different attributes')
  growth.computeBoundingSphere()
  // The sway moves kelp tips by up to about a metre and a half.
  if (growth.boundingSphere) growth.boundingSphere.radius += 1.5
  add('kelp', growth, createKelpMaterial())

  const flames = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.17, 12, 8),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(LAMP_COLOR).multiply(new THREE.Color(34, 15, 7)),
    }),
    LAMPS.length
  )
  flames.name = 'lamps'
  const matrix = new THREE.Matrix4()
  LAMPS.forEach((lamp, i) => {
    flames.setMatrixAt(i, matrix.makeTranslation(lamp))
  })
  group.add(flames)

  const update = (time: number) => {
    for (let i = 0; i < rings.length; i++)
      rings[i].rotation.y = RINGS[i].phase + RINGS[i].rate * time
  }
  update(0)
  return { group, update }
}
