import * as THREE from 'three'
import { causticUniforms } from '../rendering/causticLight'
import { FFTOcean } from '../rendering/FFTOcean'
import { PostProcessingPipeline } from '../rendering/PostProcessingPipeline'
import type { WaterPreset } from '../rendering/WaterMedium'
import { CAMERA_FAR, SUN_DIRECTION } from './constants'
import type { Tier } from './tier'

/** Clear lagoon water: about 285 m of visibility in green and 100 m in red. */
export const LAGOON: WaterPreset = {
  extinction: [0.03, 0.0105, 0.0085],
  // Flatter than real water, so that sand and marble keep their own colour on a 33 m floor.
  downwelling: [0.015, 0.015, 0.011],
  mediumColor: [0.018, 0.185, 0.33],
}

/** Stronger than the reef's, because the court lies 33 m down where the focus has faded. */
const CAUSTIC_INTENSITY = 1.25
/** Tier 0 has no water pass, so distance haze stands in for it. */
const HAZE_COLOR = 0x1f7f96
/** The rings creep by centimetres a second, so their shadows can lag this many frames. */
const SHADOW_INTERVAL = 30

export interface Sea {
  scene: THREE.Scene
  update(camera: THREE.PerspectiveCamera, dt: number): void
  render(camera: THREE.PerspectiveCamera, dt: number): void
  setSize(width: number, height: number): void
}

/** What a mirror would see down here: the bright window overhead, blue water, dim sand below. */
function createWaterColumnMap(): THREE.DataTexture {
  const width = 64
  const height = 32
  const data = new Float32Array(width * height * 4)
  const [sx, sy, sz] = SUN_DIRECTION
  for (let j = 0; j < height; j++) {
    const elevation = ((j + 0.5) / height - 0.5) * Math.PI
    for (let i = 0; i < width; i++) {
      const heading = ((i + 0.5) / width - 0.5) * Math.PI * 2
      const up = Math.sin(elevation)
      const flat = Math.cos(elevation)
      const toSun = Math.max(
        0,
        flat * Math.cos(heading) * sx + up * sy + flat * Math.sin(heading) * sz
      )
      const glow = 0.35 + 0.65 * Math.max(0, up) ** 1.5 + (up < 0 ? up * 0.2 : 0)
      const window_ = THREE.MathUtils.smoothstep(up, 0.6, 0.8) * 0.9 + toSun ** 24 * 5
      data.set(
        [0.16 * glow + window_ * 0.8, 0.52 * glow + window_, 0.66 * glow + window_, 1],
        (j * width + i) * 4
      )
    }
  }
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType)
  texture.mapping = THREE.EquirectangularReflectionMapping
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}

function createSun(): THREE.DirectionalLight {
  const sun = new THREE.DirectionalLight(0xfff0d6, 7.2)
  sun.position.set(...SUN_DIRECTION).multiplyScalar(90)
  sun.position.y -= 20
  sun.target.position.y = -20
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.bias = -0.0004
  sun.shadow.normalBias = 0.05
  sun.shadow.radius = 1.5
  const frustum = sun.shadow.camera
  frustum.left = frustum.bottom = -52
  frustum.right = frustum.top = 52
  frustum.near = 20
  frustum.far = 170
  return sun
}

/** The sea around the city: fixed sun, moving surface, and the shared water medium. */
export function createSea(
  renderer: THREE.WebGLRenderer,
  camera: THREE.PerspectiveCamera,
  tier: Tier
): Sea {
  const scene = new THREE.Scene()
  const sun = createSun()
  scene.add(sun, sun.target, new THREE.HemisphereLight(0xb4dce6, 0x8c8a74, 0.85))
  scene.environment = createWaterColumnMap()
  scene.environmentIntensity = 0.85

  const direction = new THREE.Vector3(...SUN_DIRECTION).normalize()
  causticUniforms.uCausticSun.value.copy(direction)
  causticUniforms.uCausticIntensity.value = CAUSTIC_INTENSITY

  renderer.info.autoReset = false
  renderer.shadowMap.enabled = true
  renderer.shadowMap.autoUpdate = false
  let frame = 0
  const step = (dt: number) => {
    causticUniforms.uCausticTime.value += dt
    if (frame++ % SHADOW_INTERVAL === 0) renderer.shadowMap.needsUpdate = true
  }

  if (tier === 0) {
    scene.background = new THREE.Color(HAZE_COLOR)
    scene.fog = new THREE.Fog(HAZE_COLOR, 5, Math.min(130, CAMERA_FAR))
    renderer.toneMapping = THREE.NeutralToneMapping
    return {
      scene,
      update: (_camera, dt) => step(dt),
      render: (view) => {
        renderer.info.reset()
        renderer.render(scene, view)
      },
      setSize: () => {},
    }
  }

  // The water pass adds nothing over open water, so the background must stay black.
  scene.background = new THREE.Color(0x000000)
  renderer.toneMapping = THREE.NoToneMapping
  // Solid surfaces fade to black at the far plane, where the water has hidden them anyway.
  // Cut off there while still lit, they left a dotted bright line across the open water.
  scene.fog = new THREE.Fog(0x000000, CAMERA_FAR * 0.8, CAMERA_FAR * 0.99)
  const surface = new FFTOcean(tier === 1 ? 128 : 256, 1000, 14, new THREE.Vector2(1, 0.35), 1.25)
  surface.updateSunDirection(direction)
  scene.add(surface.mesh)

  const pipeline = new PostProcessingPipeline(renderer, scene, camera)
  pipeline.water.setPreset(LAGOON)
  pipeline.water.setSun(direction, 1)
  pipeline.water.setShaftStrength(2.4)
  pipeline.setExposure(1.35)
  pipeline.setGrain(0)
  pipeline.setVignette(0.3, 0.35)
  pipeline.setBloomIntensity(0.55)
  pipeline.setBloomThreshold(0.75, 0.3)

  return {
    scene,
    update: (view, dt) => {
      step(dt)
      surface.update(dt)
      pipeline.water.updateCamera(view, dt)
    },
    render: (_view, dt) => {
      renderer.info.reset()
      pipeline.render(dt)
    },
    setSize: (width, height) => pipeline.setSize(width, height),
  }
}
