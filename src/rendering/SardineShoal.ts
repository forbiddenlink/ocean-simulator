import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

/** Fish in the shoal at full detail. They are one draw call, and the GPU moves them. */
const COUNT = 1500
const FISH_LENGTH = 0.38
/** Half-size of the shoal in metres, across and up. */
const REACH = 3.0
const HEIGHT = 2.7
/** The shoal wanders slowly around this point, in open water above the opening reef. */
const HOME = new THREE.Vector3(1.5, -19.6, -10)
const WANDER = new THREE.Vector3(3.5, 0.9, 2.5)
/** The fish keep this far from the visitor, so swimming in opens a hollow around the camera. */
const PERSONAL_SPACE = 3.2
/** How quickly the hollow follows the visitor. Less than instant, so the shoal closes behind. */
const FOLLOW_RATE = 2.5

/** Room for the fish that the visitor pushes outward. */
const BOUNDS = REACH * 1.2 + PERSONAL_SPACE

const SHOAL_CHUNK = `
uniform float uShoalTime;
uniform vec3 uVisitor;
attribute vec4 aFish;
varying vec3 vFish;

// Where a fish is at time t. All circle the same way, as a milling shoal does.
vec3 shoalPath(float t) {
  float ring = sqrt(max(0.0, 1.0 - 0.8 * aFish.z * aFish.z)) * aFish.y;
  float angle = aFish.x + t * (0.62 - 0.22 * aFish.y) * aFish.w;
  float breathe = 1.0 + 0.14 * sin(t * 0.35 + aFish.z * 2.2);
  vec3 p = vec3(cos(angle), 0.0, sin(angle)) * ring * ${REACH.toFixed(2)} * breathe;
  p.x *= 1.0 + 0.2 * sin(t * 0.21);
  p.y = aFish.z * ${HEIGHT.toFixed(2)} + sin(angle * 2.0 + t * 0.5) * 0.45 * (1.0 - 0.5 * abs(aFish.z));
  vec3 away = p - uVisitor;
  float gap = max(length(away), 0.001);
  float space = ${PERSONAL_SPACE.toFixed(2)};
  // Fish inside the space move to its edge, and those just outside bunch up behind them.
  float moved = gap < space * 2.0 ? space + gap * 0.5 : gap;
  return p + away / gap * (moved - gap);
}`

const POSE_CHUNK = `
vec3 shoalAt = shoalPath(uShoalTime);
vec3 shoalAhead = normalize(shoalPath(uShoalTime + 0.1) - shoalAt + vec3(0.00001, 0.0, 0.0));
vec3 shoalSide = normalize(cross(vec3(0.0, 1.0, 0.0), shoalAhead));
vec3 shoalUp = cross(shoalAhead, shoalSide);
// A roll passes through the shoal in waves, and each fish flashes as its flank meets the light.
float roll = 0.55 * sin(aFish.x * 2.0 + aFish.z * 3.0 - uShoalTime * 1.7);
mat3 shoalTurn = mat3(
  shoalSide * cos(roll) + shoalUp * sin(roll),
  shoalUp * cos(roll) - shoalSide * sin(roll),
  shoalAhead
);`

/** One low-detail fish, 1 m long, nose at +Z, back at +Y. */
function createSardineGeometry(): THREE.BufferGeometry {
  const body = new THREE.SphereGeometry(0.5, 8, 9)
  body.rotateX(Math.PI / 2)
  body.scale(0.13, 0.24, 0.84)
  body.translate(0, 0, 0.08)
  // The forked tail, then the fin on the back. Points are [y, z].
  const sheets = [
    [0, -0.3, 0.13, -0.5, 0, -0.41],
    [0, -0.3, 0, -0.41, -0.13, -0.5],
    [0.1, 0.12, 0.17, 0, 0.09, -0.04],
  ]
  const fins = new THREE.BufferGeometry()
  const points = sheets.flatMap(([a, b, c, d, e, f]) => [0, a, b, 0, c, d, 0, e, f])
  fins.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
  const normals = points.map((_, i) => (i % 3 === 0 ? 1 : 0))
  fins.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  body.deleteAttribute('uv')
  const flatBody = body.toNonIndexed()
  const merged = mergeGeometries([flatBody, fins], false)
  for (const part of [body, flatBody, fins]) part.dispose()
  return merged
}

function createMaterial(uniforms: Record<string, THREE.IUniform>): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    roughness: 0.28,
    metalness: 0.2,
    side: THREE.DoubleSide,
  })
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${SHOAL_CHUNK}`)
      .replace(
        '#include <beginnormal_vertex>',
        `${POSE_CHUNK}
vec3 objectNormal = shoalTurn * normal;`
      )
      .replace(
        '#include <begin_vertex>',
        `vFish = position;
vec3 swim = position;
swim.x += sin(uShoalTime * 11.0 * aFish.w + aFish.x * 7.0 + position.z * 5.0) * 0.09 * (0.5 - position.z);
vec3 transformed = shoalAt + shoalTurn * swim * ${FISH_LENGTH.toFixed(2)} * (0.8 + 0.4 * fract(aFish.w * 37.0));`
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFish;')
      .replace(
        '#include <color_fragment>',
        `// Blue-green back, bright silver flank, a row of dark spots, a gill edge and an eye.
{
  float back = smoothstep(0.015, 0.05, vFish.y);
  vec3 fish = mix(vec3(0.86, 0.92, 0.94), vec3(0.06, 0.2, 0.27), back);
  vec2 spot = vec2((fract(vFish.z * 14.0) - 0.5) / 14.0, vFish.y - 0.012);
  fish *= 1.0 - 0.7 * smoothstep(0.014, 0.007, length(spot)) * step(-0.2, vFish.z) * step(vFish.z, 0.26);
  fish *= 1.0 - 0.45 * smoothstep(0.012, 0.0, abs(vFish.z - 0.31 + vFish.y * vFish.y * 9.0));
  float eye = length(vec2(vFish.z - 0.405, vFish.y - 0.014));
  fish = mix(fish, vec3(0.85, 0.82, 0.6), smoothstep(0.029, 0.024, eye));
  fish = mix(fish, vec3(0.01), smoothstep(0.018, 0.014, eye));
  if (vFish.z < -0.33) fish = vec3(0.2, 0.28, 0.3);
  diffuseColor.rgb = fish;
}`
      )
  }
  material.customProgramCacheKey = () => 'sardine-shoal'
  return material
}

/** A dense shoal of sardines that circles over the reef and opens around the visitor. */
export class SardineShoal {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.MeshStandardMaterial>
  private readonly time = { value: 0 }
  /** Where the hollow is, relative to the shoal. */
  private readonly visitor = { value: new THREE.Vector3(0, 0, 1000) }
  private readonly followed = new THREE.Vector3()
  private hasVisitor = false

  constructor(scene: THREE.Scene, detail = 1) {
    const count = Math.round(COUNT * detail)
    const fish = createSardineGeometry()
    const geometry = new THREE.InstancedBufferGeometry()
    geometry.setAttribute('position', fish.attributes.position)
    geometry.setAttribute('normal', fish.attributes.normal)
    geometry.instanceCount = count
    const seeds = new Float32Array(count * 4)
    for (let i = 0; i < count; i++) {
      seeds[i * 4] = Math.random() * Math.PI * 2
      // Fewer in the middle, so the shoal reads as a turning ring from above and below.
      seeds[i * 4 + 1] = Math.sqrt(0.08 + 0.92 * Math.random())
      // Fewer toward the top and bottom, and a few stragglers, so the shoal has a loose edge.
      seeds[i * 4 + 2] = (Math.random() + Math.random() + Math.random()) / 1.5 - 1
      seeds[i * 4 + 3] = 0.9 + Math.random() * 0.2
    }
    geometry.setAttribute('aFish', new THREE.InstancedBufferAttribute(seeds, 4))
    // The GPU places the fish, so three.js cannot measure the shoal.
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), BOUNDS)
    geometry.boundingBox = new THREE.Box3(
      new THREE.Vector3(-REACH, -HEIGHT, -REACH),
      new THREE.Vector3(REACH, HEIGHT, REACH)
    )

    this.mesh = new THREE.Mesh(
      geometry,
      createMaterial({ uShoalTime: this.time, uVisitor: this.visitor })
    )
    this.mesh.name = 'sardineShoal'
    this.mesh.userData.kind = 'sardine'
    this.wander()
    scene.add(this.mesh)
  }

  /** The middle of the hollow, relative to the shoal. */
  get visitorOffset(): THREE.Vector3 {
    return this.visitor.value
  }

  update(dt: number, visitor: THREE.Vector3): void {
    if (dt <= 0) return
    this.time.value += dt
    this.wander()
    if (this.hasVisitor) this.followed.lerp(visitor, 1 - Math.exp(-FOLLOW_RATE * dt))
    else this.followed.copy(visitor)
    this.hasVisitor = true
    this.visitor.value.subVectors(this.followed, this.mesh.position)
  }

  private wander(): void {
    const t = this.time.value
    this.mesh.position.set(
      HOME.x + Math.sin(t * 0.07) * WANDER.x,
      HOME.y + Math.sin(t * 0.11 + 1) * WANDER.y,
      HOME.z + Math.sin(t * 0.053 + 2) * WANDER.z
    )
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
    this.mesh.removeFromParent()
  }
}
