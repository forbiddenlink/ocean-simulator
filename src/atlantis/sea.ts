import * as THREE from 'three'
import { CAMERA_FAR, SUN_DIRECTION } from './constants'

/** Placeholder water colour. The real water preset is slice 3. */
const SEA_COLOR = 0x14566e

/** The empty sea: background, distance haze and the fixed sun. */
export function createSea(): THREE.Scene {
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(SEA_COLOR)
  scene.fog = new THREE.Fog(SEA_COLOR, 30, CAMERA_FAR)
  const sun = new THREE.DirectionalLight(0xdff4ff, 2)
  sun.position.set(...SUN_DIRECTION)
  scene.add(sun, new THREE.HemisphereLight(0x9fd4e8, 0x1a3a44, 1.2))
  return scene
}
