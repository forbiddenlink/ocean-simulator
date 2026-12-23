import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { HOST_ANEMONE } from './heroReefLayout'
import { seabedY } from './RealisticOceanFloor'

/** Body length of each fish in metres. The first is the female, the largest of the group. */
const LENGTHS = [0.42, 0.32, 0.25] as const
/** They dive into the tentacles when the visitor is this close, or rushes past within RUSH_RANGE. */
const SHY_RANGE = 1.7
const RUSH_RANGE = 9
const RUSH_SPEED = 3
const HIDE_RATE = 5
const RETURN_RATE = 0.6

const BODY = 0
const FIN = 1
const EYE = 2

const _next = new THREE.Vector3()
const _step = new THREE.Vector3()
const _matrix = new THREE.Matrix4()
const _turn = new THREE.Quaternion()
const _origin = new THREE.Vector3()
const UP = new THREE.Vector3(0, 1, 0)

/** Tags every vertex with the part it belongs to and how near it is to that part's outer edge. */
function tagPart(geometry: THREE.BufferGeometry, part: number, edges?: number[]) {
  const count = geometry.attributes.position.count
  const data = new Float32Array(count * 2)
  for (let i = 0; i < count; i++) {
    data[i * 2] = part
    data[i * 2 + 1] = edges?.[i] ?? 0
  }
  geometry.setAttribute('aPart', new THREE.BufferAttribute(data, 2))
  geometry.deleteAttribute('uv')
  return geometry.index ? geometry.toNonIndexed() : geometry
}

/** A flat fin fanned out from its root line. Points are [rootY, rootZ, tipY, tipZ]. */
function fin(rays: ReadonlyArray<readonly [number, number, number, number]>) {
  const steps = 4
  const positions: number[] = []
  const edges: number[] = []
  const index: number[] = []
  for (const [rootY, rootZ, tipY, tipZ] of rays) {
    for (let s = 0; s <= steps; s++) {
      const t = s / steps
      positions.push(0, rootY + (tipY - rootY) * t, rootZ + (tipZ - rootZ) * t)
      edges.push(t)
    }
  }
  const row = steps + 1
  for (let r = 0; r < rays.length - 1; r++) {
    for (let s = 0; s < steps; s++) {
      const a = r * row + s
      index.push(a, a + 1, a + row, a + 1, a + row + 1, a + row)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return tagPart(geometry, FIN, edges)
}

/** A clownfish one metre long, nose at +Z, back at +Y. */
export function createClownfishGeometry(): THREE.BufferGeometry {
  const body = new THREE.SphereGeometry(0.5, 20, 28)
  body.rotateX(Math.PI / 2)
  const position = body.attributes.position
  for (let i = 0; i < position.count; i++) {
    const z = position.getZ(i)
    // Deepest just behind the head, narrowing to the base of the tail.
    const along = z + 0.5
    const taper = THREE.MathUtils.lerp(0.42, 1, THREE.MathUtils.smoothstep(along, 0, 0.55))
    position.setXYZ(
      i,
      position.getX(i) * 0.34 * taper,
      position.getY(i) * 0.52 * taper,
      z * 0.8 + 0.1
    )
  }
  body.computeVertexNormals()

  const tail = fin([
    [0.05, -0.27, 0.12, -0.44],
    [0.03, -0.28, 0.09, -0.49],
    [0, -0.29, 0, -0.5],
    [-0.03, -0.28, -0.09, -0.49],
    [-0.05, -0.27, -0.12, -0.44],
  ])
  const dorsal = fin([
    [0.22, 0.26, 0.25, 0.22],
    [0.23, 0.18, 0.31, 0.11],
    [0.22, 0.08, 0.31, 0.01],
    [0.19, -0.02, 0.28, -0.1],
    [0.13, -0.12, 0.25, -0.21],
    [0.08, -0.19, 0.15, -0.26],
  ])
  const anal = fin([
    [-0.17, 0.02, -0.25, -0.05],
    [-0.13, -0.08, -0.24, -0.15],
    [-0.08, -0.17, -0.15, -0.23],
  ])
  const parts = [tagPart(body, BODY), tail, dorsal, anal]
  for (const side of [-1, 1]) {
    const pectoral = fin([
      [0.03, 0, 0.08, -0.12],
      [0, 0, 0.02, -0.18],
      [-0.03, 0, -0.07, -0.16],
      [-0.05, 0.01, -0.11, -0.09],
    ])
    pectoral.rotateY(side * -0.7)
    pectoral.translate(side * 0.14, -0.04, 0.2)
    const eye = new THREE.SphereGeometry(0.03, 10, 8)
    eye.scale(0.5, 1, 1)
    eye.translate(side * 0.107, 0.045, 0.4)
    parts.push(pectoral, tagPart(eye, EYE))
  }
  const merged = mergeGeometries(parts, false)
  for (const part of parts) part.dispose()
  return merged
}

function createMaterial(phase: number, time: { value: number }): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.5, side: THREE.DoubleSide })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFishTime = time
    shader.uniforms.uFishPhase = { value: phase }
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uFishTime;
uniform float uFishPhase;
attribute vec2 aPart;
varying vec3 vFish;
varying vec2 vPart;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vFish = position;
vPart = aPart;
{
  float back = clamp(0.35 - position.z, 0.0, 0.85);
  transformed.x += sin(uFishTime * 8.0 + uFishPhase + position.z * 4.0) * 0.13 * back * back;
}`
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vFish;
varying vec2 vPart;

// White band centred at c: x is the white, y is the band with its black outline.
vec2 fishBand(float z, float c, float halfWidth) {
  float d = abs(z - c);
  float aa = max(fwidth(z), 0.002);
  return vec2(
    1.0 - smoothstep(halfWidth - aa, halfWidth + aa, d),
    1.0 - smoothstep(halfWidth + 0.016 - aa, halfWidth + 0.016 + aa, d)
  );
}`
      )
      .replace(
        '#include <color_fragment>',
        `{
  vec3 orange = mix(vec3(0.95, 0.2, 0.015), vec3(1.0, 0.34, 0.04), smoothstep(0.1, -0.2, vFish.y));
  vec3 white = vec3(0.92, 0.94, 0.95);
  vec3 black = vec3(0.012);
  vec3 fish = orange;
  if (vPart.x < 0.5) {
    // The middle band bulges forward, as on the real fish.
    float bulge = 0.05 * (1.0 - smoothstep(0.0, 0.14, abs(vFish.y)));
    vec2 head = fishBand(vFish.z + vFish.y * 0.12, 0.29, 0.034);
    vec2 middle = fishBand(vFish.z - bulge, 0.03, 0.045);
    vec2 tail = fishBand(vFish.z, -0.225, 0.022);
    fish = mix(fish, black, max(head.y, max(middle.y, tail.y)));
    fish = mix(fish, white, max(head.x, max(middle.x, tail.x)));
  } else if (vPart.x < 1.5) {
    fish = mix(orange, black, smoothstep(0.68, 0.8, vPart.y));
  } else {
    fish = black;
  }
  diffuseColor.rgb = fish;
}`
      )
  }
  material.customProgramCacheKey = () => 'clownfish'
  return material
}

interface Fish {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
  phase: number
}

/**
 * A family of clownfish that lives in the anemone by the opening view. They hover over the
 * tentacles, dive in when the visitor rushes or comes too close, and drift out again after.
 */
export class Clownfish {
  readonly group = new THREE.Group()
  private readonly fish: Fish[] = []
  private readonly time = { value: 0 }
  private readonly home = new THREE.Vector3()
  private readonly lastVisitor = new THREE.Vector3()
  private hasVisitor = false
  /** 0 = out over the tentacles, 1 = tucked in among them. */
  private hiding = 0

  constructor(scene: THREE.Scene) {
    this.group.name = 'clownfish'
    this.home.set(
      HOST_ANEMONE.x,
      seabedY(HOST_ANEMONE.x, HOST_ANEMONE.z) + HOST_ANEMONE.height,
      HOST_ANEMONE.z
    )
    const geometry = createClownfishGeometry()
    LENGTHS.forEach((length, i) => {
      const phase = i * 2.1
      const mesh = new THREE.Mesh(geometry, createMaterial(phase, this.time))
      mesh.scale.setScalar(length)
      mesh.castShadow = true
      mesh.userData.kind = 'clownfish'
      this.place(mesh.position, phase, i)
      this.group.add(mesh)
      this.fish.push({ mesh, phase })
    })
    scene.add(this.group)
  }

  get hidden(): number {
    return this.hiding
  }

  update(dt: number, visitor: THREE.Vector3): void {
    if (dt <= 0) return
    this.time.value += dt

    const speed = this.hasVisitor ? this.lastVisitor.distanceTo(visitor) / dt : 0
    this.lastVisitor.copy(visitor)
    this.hasVisitor = true
    const distance = visitor.distanceTo(this.home)
    const scared = distance < SHY_RANGE || (distance < RUSH_RANGE && speed > RUSH_SPEED)
    const rate = scared ? HIDE_RATE : RETURN_RATE
    this.hiding += ((scared ? 1 : 0) - this.hiding) * (1 - Math.exp(-rate * dt))

    for (let i = 0; i < this.fish.length; i++) {
      const { mesh, phase } = this.fish[i]
      this.place(_next, phase, i)
      _step.subVectors(_next, mesh.position)
      mesh.position.copy(_next)
      // Keep the body close to level: they pitch only slightly as they rise and sink.
      _step.y *= 0.35
      if (_step.lengthSq() < 1e-10) continue
      _matrix.lookAt(_step, _origin, UP)
      _turn.setFromRotationMatrix(_matrix)
      mesh.quaternion.slerp(_turn, 1 - Math.exp(-4 * dt))
    }
  }

  /** Where a fish is now: a slow wandering loop over the tentacles, drawn in as it hides. */
  private place(out: THREE.Vector3, phase: number, i: number): void {
    const t = this.time.value
    const out01 = 1 - this.hiding
    const reach = (0.5 + i * 0.1) * (0.35 + 0.65 * out01)
    out.set(
      this.home.x + Math.sin(t * 0.55 + phase) * reach + Math.sin(t * 1.3 + phase * 2) * 0.06,
      this.home.y +
        THREE.MathUtils.lerp(-0.08, 0.2 + i * 0.07, out01) +
        Math.sin(t * 0.8 + phase * 1.7) * 0.07 * out01,
      this.home.z + Math.cos(t * 0.43 + phase * 1.4) * reach * 0.8
    )
  }

  dispose(): void {
    this.fish[0].mesh.geometry.dispose()
    for (const { mesh } of this.fish) mesh.material.dispose()
    this.group.removeFromParent()
  }
}
