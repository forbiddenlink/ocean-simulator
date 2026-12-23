import * as THREE from 'three'
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { SHELF_Y } from './constants'
import { type ProfilePoint, revolve, stepProfile, withAo } from './revolve'

/** The Astrolabe Spire, from docs/sunken-atlantis/artstyle.md section 6. All y are world heights. */
export const COURT_RADIUS = 45
/** One thick step of solid stone, high enough to read as a plinth from the edge of the shelf. */
export const COURT_RISE = 2.6
export const COURT_TOP = SHELF_Y + COURT_RISE
const BASE_RADIUS = 7.9
const BASE_TOP = COURT_TOP + 2.4

const DRUM_TOP = -23.6
const ARCADE_TOP = -18.2
const SHAFT_TOP = -10.4
export const SPIRE_TOP = -7

export const RING_CENTRE_Y = -14
const RING_WIDTH = 1.1
const RING_DEPTH = 0.5

export interface RingSpec {
  radius: number
  tilt: number
  /** Heading of the tilt at time zero. */
  phase: number
  /** Turn rate in radians per second; the slowest takes ten minutes. */
  rate: number
}

const TEN_MINUTES = (Math.PI * 2) / 600

/** Phases start with each band leaning its own way as seen from the reveal shot. */
export const RINGS: readonly RingSpec[] = [
  { radius: 11, tilt: 0.41, phase: 0.83, rate: TEN_MINUTES },
  { radius: 8, tilt: 0.71, phase: 5.63, rate: -TEN_MINUTES * 1.3 },
  { radius: 5.5, tilt: 0.66, phase: 2.19, rate: TEN_MINUTES * 1.7 },
]

const ARCADE_SIDES = 8
const ARCADE_INRADIUS = 3

/** A moulded ledge: out in two soft lips, then back in to `top.r`. */
function cornice(
  y: number,
  inner: number,
  reach: number,
  height: number,
  top: number
): ProfilePoint[] {
  const out = inner + reach
  return [
    { r: inner, y, ao: 0.45 },
    { r: inner + reach * 0.35, y: y + height * 0.12, ao: 0.6 },
    { r: inner + reach * 0.45, y: y + height * 0.38, ao: 0.7 },
    { r: out - 0.05, y: y + height * 0.5, ao: 0.8 },
    { r: out, y: y + height * 0.56 },
    { r: out, y: y + height * 0.84 },
    { r: out - 0.05, y: y + height * 0.92 },
    { r: top + 0.15, y: y + height, ao: 0.7 },
    { r: top, y: y + height, ao: 0.4 },
  ]
}

function flutedShaft(
  bottom: number,
  top: number,
  r0: number,
  r1: number,
  depth: number
): ProfilePoint[] {
  const points: ProfilePoint[] = [
    { r: r0 + 0.32, y: bottom, ao: 0.4 },
    { r: r0 + 0.36, y: bottom + 0.12, ao: 0.8 },
    { r: r0 + 0.3, y: bottom + 0.3 },
    { r: r0 + 0.1, y: bottom + 0.43, ao: 0.7 },
    // The flutes stop square on top of the moulding, so their ends read as cut, not worn.
    { r: r0, y: bottom + 0.45, flute: depth, ao: 0.55 },
  ]
  const steps = 6
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    // Entasis: the shaft swells a little before it narrows.
    const swell = Math.sin(t * Math.PI) * 0.05
    points.push({
      r: r0 + (r1 - r0) * t + swell,
      y: bottom + 0.75 + (top - bottom - 1.1) * t,
      flute: depth,
      ao: 0.85 + 0.15 * Math.sin(t * Math.PI),
    })
  }
  points.push({ r: r1, y: top - 0.2, ao: 0.8 }, { r: r1, y: top, ao: 0.5 })
  return points
}

/** Eight arched openings around a dark core, with a slim column at each corner. */
function arcade(detail: number): THREE.BufferGeometry[] {
  const bottom = DRUM_TOP + 0.7
  const height = ARCADE_TOP - bottom
  const half = ARCADE_INRADIUS * Math.tan(Math.PI / ARCADE_SIDES)
  const opening = 0.72
  const spring = height * 0.55
  const parts: THREE.BufferGeometry[] = []

  const panel = new THREE.Shape()
  panel.moveTo(-half, 0)
  panel.lineTo(half, 0)
  panel.lineTo(half, height)
  panel.lineTo(-half, height)
  panel.closePath()
  const hole = new THREE.Path()
  hole.moveTo(-opening, 0.35)
  hole.lineTo(-opening, spring)
  hole.absarc(0, spring, opening, Math.PI, 0, true)
  hole.lineTo(opening, 0.35)
  hole.closePath()
  panel.holes.push(hole)
  const slab = new THREE.ExtrudeGeometry(panel, {
    depth: 0.5,
    bevelEnabled: true,
    bevelThickness: 0.07,
    bevelSize: 0.07,
    bevelOffset: -0.07,
    bevelSegments: 2,
    curveSegments: Math.round(20 * detail),
  })
  slab.translate(0, bottom, ARCADE_INRADIUS - 0.5)

  // A raised band follows the arch, so the opening reads from far away.
  const band = new THREE.Shape()
  band.absarc(0, spring, opening + 0.26, Math.PI, 0, true)
  band.absarc(0, spring, opening + 0.04, 0, Math.PI, false)
  const archivolt = new THREE.ExtrudeGeometry(band, {
    depth: 0.1,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.03,
    bevelSegments: 2,
    curveSegments: Math.round(24 * detail),
  })
  archivolt.translate(0, bottom, ARCADE_INRADIUS + 0.05)

  const column = revolve(
    [
      { r: 0.34, y: 0, ao: 0.5 },
      { r: 0.34, y: 0.22 },
      { r: 0.24, y: 0.36, ao: 0.8 },
      { r: 0.2, y: height - 0.55 },
      { r: 0.24, y: height - 0.4 },
      { r: 0.36, y: height - 0.12 },
      { r: 0.36, y: height, ao: 0.5 },
    ],
    { segments: Math.round(16 * detail), blocks: 1, course: 1.6 }
  )
  const corner = ARCADE_INRADIUS / Math.cos(Math.PI / ARCADE_SIDES)
  column.translate(0, bottom, corner)

  for (let i = 0; i < ARCADE_SIDES; i++) {
    const angle = (i / ARCADE_SIDES) * Math.PI * 2
    parts.push(withAo(slab.clone().rotateY(angle), 0.95), withAo(archivolt.clone().rotateY(angle)))
    parts.push(column.clone().rotateY(angle + Math.PI / ARCADE_SIDES))
  }
  parts.push(
    revolve(
      [
        { r: 2.05, y: bottom, ao: 0.12 },
        { r: 2.05, y: bottom + height * 0.5, ao: 0.4 },
        { r: 2.05, y: ARCADE_TOP, ao: 0.08 },
      ],
      { segments: Math.round(32 * detail), blocks: 10, course: 0.9 }
    )
  )
  return parts
}

const LEVEL = { r: 0, y: 0 }

/** Kerb slabs have sunk and slipped a little, and about one in nine has broken away. */
function settle(angle: number, radius: number): { r: number; y: number } {
  const slab = Math.floor((angle / (Math.PI * 2)) * Math.round(radius * 1.2))
  const chance = Math.abs(Math.sin(slab * 127.1 + radius * 3.7) * 43758.5) % 1
  if (chance < 0.08) return { r: -0.22, y: -0.24 }
  return { r: (chance - 0.5) * 0.06, y: -0.07 * chance * chance }
}

/** Court and tower in one draw call. `detail` scales the segment counts, 1 on desktop. */
export function createStoneGeometry(detail: number): THREE.BufferGeometry {
  const around = (n: number) => Math.round(n * detail)
  const parts: THREE.BufferGeometry[] = []
  const kerb = COURT_RADIUS - 1.6
  parts.push(
    revolve(
      [
        // The wall runs on well below the sand, so no drift can ever show its underside.
        { r: COURT_RADIUS - 0.1, y: SHELF_Y - 1.5, ao: 0.4 },
        { r: COURT_RADIUS - 0.1, y: SHELF_Y + 0.5, ao: 0.5 },
        { r: COURT_RADIUS - 0.1, y: SHELF_Y + 1.3, ao: 0.85 },
        { r: COURT_RADIUS - 0.1, y: COURT_TOP - 0.62, ao: 0.85 },
        { r: COURT_RADIUS - 0.04, y: COURT_TOP - 0.55, ao: 0.6 },
        { r: COURT_RADIUS + 0.22, y: COURT_TOP - 0.44 },
        { r: COURT_RADIUS + 0.22, y: COURT_TOP - 0.1 },
        { r: COURT_RADIUS + 0.12, y: COURT_TOP },
        { r: kerb, y: COURT_TOP },
      ],
      {
        segments: around(224),
        blocks: Math.round(COURT_RADIUS * 2.4),
        course: 1.3,
        offset: (angle, point) =>
          point.y > COURT_TOP - 0.5 && point.r !== kerb ? settle(angle, COURT_RADIUS) : LEVEL,
      }
    )
  )
  // Radial paving in bands that narrow inwards, so the slabs keep their size towards the centre.
  const bands = [kerb, 33, 24, 16.5, 11.5, BASE_RADIUS]
  for (let i = 1; i < bands.length; i++) {
    const [r0, r1] = [bands[i - 1], bands[i]]
    const atWall = r1 === BASE_RADIUS
    parts.push(
      revolve(
        [
          { r: r0, y: COURT_TOP },
          { r: (r0 + r1) / 2, y: COURT_TOP },
          { r: r1 + (atWall ? 1.1 : 0.2), y: COURT_TOP },
          { r: r1, y: COURT_TOP, ao: atWall ? 0.3 : 1 },
        ],
        {
          segments: around(96),
          blocks: Math.round((r0 + r1) * 1.3),
          course: (r0 - r1) / Math.round((r0 - r1) / 2.6),
        }
      )
    )
  }
  parts.push(
    revolve(stepProfile([BASE_RADIUS, 7, 6.1, 5.2], COURT_TOP, 0.6, 3.6), {
      segments: around(96),
      blocks: 28,
      course: 0.75,
    }),
    revolve(flutedShaft(BASE_TOP, DRUM_TOP - 0.1, 3.3, 3.05, 0.16), {
      segments: around(240),
      flutes: around(24),
      blocks: 0,
      course: 1.15,
    }),
    revolve(cornice(DRUM_TOP - 0.1, 3.05, 0.6, 0.8, 2), {
      segments: around(96),
      blocks: 14,
      course: 4,
    }),
    ...arcade(detail),
    revolve(cornice(ARCADE_TOP, 3.1, 0.45, 0.75, 2.2), {
      segments: around(96),
      blocks: 14,
      course: 4,
    }),
    revolve(flutedShaft(ARCADE_TOP + 0.75, SHAFT_TOP, 2.1, 1.75, 0.12), {
      segments: around(200),
      flutes: around(20),
      blocks: 0,
      course: 1.05,
    }),
    revolve(cornice(SHAFT_TOP, 1.75, 0.4, 0.6, 1.4), { segments: around(72), blocks: 9, course: 4 })
  )
  return merge(parts)
}

/** Dome, spike, ring collar and lamp arms. */
export function createBronzeGeometry(detail: number): THREE.BufferGeometry {
  const around = (n: number) => Math.round(n * detail)
  const domeY = SHAFT_TOP + 0.6
  const dome: ProfilePoint[] = [
    { r: 1.62, y: domeY, ao: 0.5 },
    { r: 1.62, y: domeY + 0.14 },
    { r: 1.5, y: domeY + 0.2, ao: 0.8 },
  ]
  for (let i = 0; i <= 12; i++) {
    const a = (i / 12) * Math.PI * 0.46
    dome.push({ r: 1.44 * Math.cos(a), y: domeY + 0.24 + 1.3 * Math.sin(a) })
  }
  const spikeY = domeY + 1.5
  dome.push(
    { r: 0.2, y: spikeY + 0.02, ao: 0.7 },
    { r: 0.26, y: spikeY + 0.14 },
    { r: 0.2, y: spikeY + 0.26 },
    { r: 0.08, y: spikeY + 0.34 },
    { r: 0.015, y: SPIRE_TOP }
  )
  const collar: ProfilePoint[] = [
    { r: 1.95, y: RING_CENTRE_Y - 0.5, ao: 0.6 },
    { r: 2.2, y: RING_CENTRE_Y - 0.45 },
    { r: 2.26, y: RING_CENTRE_Y - 0.38 },
    { r: 2.26, y: RING_CENTRE_Y + 0.38 },
    { r: 2.2, y: RING_CENTRE_Y + 0.45 },
    { r: 1.95, y: RING_CENTRE_Y + 0.5, ao: 0.6 },
  ]
  const parts = [revolve(dome, { segments: around(48) }), revolve(collar, { segments: around(48) })]
  for (const lamp of LAMPS) parts.push(lampArm(lamp, detail))
  return merge(parts)
}

const LAMP_RADIUS = 4.35
const LAMP_Y = -26.2

/** Four lamps on short arms around the drum. */
export const LAMPS: readonly THREE.Vector3[] = [0.4, 1.97, 3.54, 5.11].map(
  (a) => new THREE.Vector3(Math.cos(a) * LAMP_RADIUS, LAMP_Y, Math.sin(a) * LAMP_RADIUS)
)

function lampArm(lamp: THREE.Vector3, detail: number): THREE.BufferGeometry {
  const heading = Math.atan2(lamp.z, lamp.x)
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(2.9, 0.1, 0),
    new THREE.Vector3(3.5, 0.15, 0),
    new THREE.Vector3(4.05, 0.62, 0),
    new THREE.Vector3(LAMP_RADIUS, 0.72, 0),
    new THREE.Vector3(LAMP_RADIUS, 0.4, 0),
  ])
  const arm = withAo(new THREE.TubeGeometry(curve, Math.round(20 * detail), 0.06, 8))
  const cage: THREE.BufferGeometry[] = [arm]
  const lid = revolve(
    [
      { r: 0.3, y: 0.24 },
      { r: 0.32, y: 0.28 },
      { r: 0.12, y: 0.44 },
      { r: 0.02, y: 0.5 },
    ],
    { segments: 12 }
  )
  const dish = revolve(
    [
      { r: 0.02, y: -0.42 },
      { r: 0.14, y: -0.34 },
      { r: 0.28, y: -0.26 },
      { r: 0.28, y: -0.22 },
    ],
    { segments: 12 }
  )
  cage.push(lid.translate(LAMP_RADIUS, 0, 0), dish.translate(LAMP_RADIUS, 0, 0))
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2
    const bar = withAo(new THREE.CylinderGeometry(0.018, 0.018, 0.5, 5))
    cage.push(bar.translate(LAMP_RADIUS + Math.cos(a) * 0.27, 0, Math.sin(a) * 0.27))
  }
  return merge(cage).rotateY(-heading).translate(0, LAMP_Y, 0)
}

/** One ring in its own plane, with the two spokes that carry it. */
export function createRingGeometry(radius: number, detail: number): THREE.BufferGeometry {
  const w = RING_WIDTH / 2
  const inner = radius - RING_DEPTH
  const b = 0.06
  const band = revolve(
    [
      { r: inner, y: -w + b },
      { r: inner + b, y: -w },
      { r: radius - b, y: -w },
      { r: radius, y: -w + b },
      { r: radius, y: w - b },
      { r: radius - b, y: w },
      { r: inner + b, y: w },
      { r: inner, y: w - b },
      { r: inner, y: -w + b },
    ],
    { segments: Math.round(Math.max(96, radius * 18) * detail) }
  )
  const parts = [band]
  const length = inner - 2.2 + 0.1
  for (const side of [-1, 1]) {
    const spoke = withAo(new THREE.CylinderGeometry(0.13, 0.17, length, 10))
    parts.push(spoke.rotateZ(Math.PI / 2).translate(side * (2.2 + length / 2), 0, 0))
  }
  return merge(parts)
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(
    parts.map((part) => {
      const flat = part.index ? part.toNonIndexed() : part
      return flat.getAttribute('normal') ? flat : toCreasedNormals(flat, 0.5)
    })
  )
  if (!merged) throw new Error('atlantis: spire parts have different attributes')
  return merged
}
