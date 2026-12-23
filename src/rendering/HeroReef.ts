import * as THREE from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { applyCaustics } from './causticLight'
import { HERO_ARCH, HERO_ROCKS, heroArchBaseY } from './heroReefLayout'
import { applyBoulderSurface, seabedY } from './RealisticOceanFloor'
import { mulberry32, REEF_PROP_PATHS, type ReefPropInstance } from './ReefProps'

/** Coral colours as they read under water, by kind of growth. */
const PALETTES: Record<string, readonly number[]> = {
  staghorn: [0xb58ae0, 0xe0a860, 0x7fb4e8, 0xe88fb0],
  pocillopora: [0xf07aa0, 0xc77ae8, 0xf0a070, 0xe8d070],
  brainRose: [0x9ac070, 0xd8b060, 0x70b8a0],
  brainPlatygyra: [0xffffff, 0xd8ffb0, 0xffd8a0],
  tubeSponge: [0xffc840, 0xff9050, 0xc080f0],
  organPipe: [0xffffff, 0xffb0a0],
  elkhorn: [0xffffff, 0xffd8a0],
  barrelSponge: [0xffffff, 0xf0a8c8],
}

/** How often each kind grows and its size in metres. Bigger kinds are rarer. */
const GROWTH: ReadonlyArray<{ key: string; weight: number; size: [number, number] }> = [
  { key: 'pocillopora', weight: 28, size: [0.61, 1.59] },
  { key: 'staghorn', weight: 24, size: [0.94, 2.17] },
  { key: 'brainRose', weight: 13, size: [0.81, 2.03] },
  { key: 'tubeSponge', weight: 12, size: [0.68, 1.59] },
  { key: 'organPipe', weight: 9, size: [0.54, 1.3] },
  { key: 'elkhorn', weight: 7, size: [1.89, 3.48] },
  { key: 'brainPlatygyra', weight: 5, size: [1.35, 2.61] },
  { key: 'barrelSponge', weight: 2, size: [1.49, 2.46] },
]
const TOTAL_WEIGHT = GROWTH.reduce((sum, g) => sum + g.weight, 0)

function hash3(x: number, y: number, z: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453
  return s - Math.floor(s)
}

function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const iz = Math.floor(z)
  const ease = (t: number): number => t * t * (3 - 2 * t)
  const fx = ease(x - ix)
  const fy = ease(y - iy)
  const fz = ease(z - iz)
  const lerp = THREE.MathUtils.lerp
  const edge = (dy: number, dz: number): number =>
    lerp(hash3(ix, iy + dy, iz + dz), hash3(ix + 1, iy + dy, iz + dz), fx)
  return lerp(lerp(edge(0, 0), edge(1, 0), fy), lerp(edge(0, 1), edge(1, 1), fy), fz)
}

/** Sharp-crested noise, 0 to 1: reads as cracks and ridges, not as soft lumps. */
function ridged(x: number, y: number, z: number): number {
  let sum = 0
  let amp = 0.55
  let f = 1
  for (let i = 0; i < 4; i++) {
    sum += amp * (1 - Math.abs(noise3(x * f + i * 7.3, y * f, z * f) * 2 - 1))
    amp *= 0.5
    f *= 2.1
  }
  return sum
}

/** A weathered reef rock of unit half-size: ridged sides with stepped ledges. */
function rockGeometry(variant: number): THREE.BufferGeometry {
  const source = new THREE.IcosahedronGeometry(1, 20)
  source.deleteAttribute('uv')
  source.deleteAttribute('normal')
  const geometry = mergeVertices(source)
  const o = variant * 19.7
  const position = geometry.attributes.position
  const p = new THREE.Vector3()
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i)
    const mass = noise3(p.x * 1.3 + o, p.y * 1.3, p.z * 1.3) - 0.5
    const crag = ridged(p.x * 1.7 + o, p.y * 2.6, p.z * 1.7) - 0.6
    p.multiplyScalar(1 + mass * 0.55 + crag * 0.42)
    // Pull the surface toward ledges: flat shelves are where corals settle.
    const step = 0.3
    const level = Math.round(p.y / step) * step
    p.y = THREE.MathUtils.lerp(p.y, level, 0.55)
    position.setXYZ(i, p.x, p.y, p.z)
  }
  geometry.computeVertexNormals()
  return geometry
}

function archGeometry(): THREE.BufferGeometry {
  const source = new THREE.TorusGeometry(HERO_ARCH.span, HERO_ARCH.tube, 28, 90, Math.PI)
  source.deleteAttribute('uv')
  const normal = source.attributes.normal
  const position = source.attributes.position
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i)
    const y = position.getY(i)
    const z = position.getZ(i)
    const mass = noise3(x * 0.45 + 4, y * 0.45, z * 0.45) - 0.5
    const crag = ridged(x * 0.6, y * 0.9 + 9, z * 0.6) - 0.6
    // Thicker feet, thinner crown.
    const foot = 1 - Math.min(1, Math.max(0, y) / HERO_ARCH.span)
    const push = mass * 1.5 + crag * 1.3 + foot * 0.7
    position.setXYZ(
      i,
      x + normal.getX(i) * push,
      y + normal.getY(i) * push * 0.8,
      z + normal.getZ(i) * push
    )
  }
  source.deleteAttribute('normal')
  const geometry = mergeVertices(source)
  geometry.computeVertexNormals()
  return geometry
}

/**
 * The composed reef in front of the opening camera. The rocks are built here; the corals on
 * them are scanned models, so this only decides where each grows and ReefProps draws them
 * together with the rest of the reef.
 */
export class HeroReef {
  readonly group = new THREE.Group()
  readonly corals: Record<string, ReefPropInstance[]>
  private readonly material: THREE.MeshStandardMaterial

  /** `density` scales the coral count; phones use less than 1. */
  constructor(scene: THREE.Scene, density = 1, seed = 11) {
    this.group.name = 'heroReef'
    this.material = new THREE.MeshStandardMaterial({ color: 0x8d8474, roughness: 0.9 })
    this.material.onBeforeCompile = (shader) => {
      applyBoulderSurface(shader, 0.55)
      applyCaustics(shader)
    }
    this.material.customProgramCacheKey = () => 'hero-rock'

    const matrix = new THREE.Matrix4()
    const surfaces: Array<{ geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; z: number }> = []
    for (const variant of [0, 1, 2] as const) {
      const rocks = HERO_ROCKS.filter((r) => r.variant === variant)
      const geometry = rockGeometry(variant)
      const mesh = new THREE.InstancedMesh(geometry, this.material, rocks.length)
      rocks.forEach((rock, i) => {
        matrix.compose(
          new THREE.Vector3(rock.x, seabedY(rock.x, rock.z), rock.z),
          new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rock.yaw),
          new THREE.Vector3(rock.radius, rock.height, rock.radius)
        )
        mesh.setMatrixAt(i, matrix)
        surfaces.push({ geometry, matrix: matrix.clone(), z: rock.z })
      })
      mesh.computeBoundingSphere()
      this.add(mesh, `heroRock_${variant}`)
    }

    const arch = new THREE.Mesh(archGeometry(), this.material)
    arch.position.set(HERO_ARCH.x, heroArchBaseY(), HERO_ARCH.z)
    arch.updateMatrixWorld()
    this.add(arch, 'heroArch')
    surfaces.push({ geometry: arch.geometry, matrix: arch.matrixWorld.clone(), z: HERO_ARCH.z })

    this.corals = HeroReef.growCorals(surfaces, density, mulberry32(seed))
    scene.add(this.group)
  }

  private add(mesh: THREE.Mesh, name: string): void {
    mesh.name = name
    mesh.castShadow = true
    mesh.receiveShadow = true
    this.group.add(mesh)
  }

  /** Settles corals on the up-facing rock, densest near the opening camera. */
  private static growCorals(
    surfaces: ReadonlyArray<{ geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; z: number }>,
    density: number,
    random: () => number
  ): Record<string, ReefPropInstance[]> {
    const corals: Record<string, ReefPropInstance[]> = {}
    const placed: Array<{ point: THREE.Vector3; size: number }> = []
    const up = new THREE.Vector3(0, 1, 0)
    const normalMatrix = new THREE.Matrix3()
    for (const { geometry, matrix, z } of surfaces) {
      normalMatrix.getNormalMatrix(matrix)
      const { position, normal } = geometry.attributes
      const target = Math.round((z > -6 ? 52 : z > -16 ? 36 : 24) * density)
      let grown = 0
      for (let attempt = 0; attempt < target * 12 && grown < target; attempt++) {
        const v = Math.floor(random() * position.count)
        const n = new THREE.Vector3().fromBufferAttribute(normal, v).applyMatrix3(normalMatrix)
        n.normalize()
        if (n.y < 0.2) continue
        const point = new THREE.Vector3().fromBufferAttribute(position, v).applyMatrix4(matrix)
        if (point.y < seabedY(point.x, point.z) + 0.15) continue
        const kind = HeroReef.pickKind(random)
        const size = THREE.MathUtils.lerp(kind.size[0], kind.size[1], random() ** 1.6)
        if (placed.some((c) => c.point.distanceTo(point) < (c.size + size) * 0.32)) continue
        placed.push({ point, size })
        grown++

        // Corals grow toward the light, leaning a little out from the rock.
        const lean = up.clone().lerp(n, 0.45).normalize()
        const turn = new THREE.Quaternion().setFromUnitVectors(up, lean)
        turn.multiply(new THREE.Quaternion().setFromAxisAngle(up, random() * Math.PI * 2))
        const base = point.addScaledVector(lean, -size * 0.12)
        const palette = PALETTES[kind.key]
        const color = new THREE.Color(palette[Math.floor(random() * palette.length)])
        color.multiplyScalar(1.35 + random() * 0.5)
        corals[kind.key] ??= []
        corals[kind.key].push({
          matrix: new THREE.Matrix4().compose(base, turn, new THREE.Vector3().setScalar(size)),
          color,
        })
      }
    }
    return corals
  }

  private static pickKind(random: () => number): (typeof GROWTH)[number] {
    let r = random() * TOTAL_WEIGHT
    for (const kind of GROWTH) {
      r -= kind.weight
      if (r <= 0 && kind.key in REEF_PROP_PATHS) return kind
    }
    return GROWTH[0]
  }

  dispose(): void {
    for (const child of this.group.children) {
      const mesh = child as THREE.Mesh
      mesh.geometry.dispose()
      if (mesh instanceof THREE.InstancedMesh) mesh.dispose()
    }
    this.material.dispose()
    this.group.removeFromParent()
  }
}
