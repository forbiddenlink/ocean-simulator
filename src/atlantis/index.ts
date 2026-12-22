import * as THREE from 'three'
import { CAMERA_FAR, CAMERA_FOV, CAMERA_NEAR } from './constants'
import { dismissLoadingCard, titleLoadingCard } from './loading'
import { parseParams } from './params'
import { createSea } from './sea'
import { detectTier, readTierSignals, TIER_SETTINGS } from './tier'

/** Entry point of the Sunken Atlantis mode, loaded only for ?mode=atlantis. */
export function startAtlantis(canvas: HTMLCanvasElement): void {
  titleLoadingCard()
  const params = parseParams(window.location.search)
  const tier = params.tier === 'auto' ? detectTier(readTierSignals()) : params.tier
  const settings = TIER_SETTINGS[tier]

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: settings.antialias })
  const scene = createSea()
  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, CAMERA_NEAR, CAMERA_FAR)
  camera.position.set(40, -14, 230)
  camera.lookAt(0, -18, 0)

  const resize = () => {
    camera.aspect = window.innerWidth / window.innerHeight
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(
      Math.min(window.devicePixelRatio, settings.dprCap) * settings.renderScale
    )
    renderer.setSize(window.innerWidth, window.innerHeight)
  }
  resize()
  window.addEventListener('resize', resize)

  renderer.setAnimationLoop(() => renderer.render(scene, camera))
  requestAnimationFrame(() => requestAnimationFrame(() => void dismissLoadingCard()))
}
