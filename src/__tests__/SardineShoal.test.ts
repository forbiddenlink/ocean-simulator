import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { EXTRA_LIFE_FACTS } from '../creatures/creatureFacts'
import { pushOutOfHeroRocks } from '../rendering/heroReefLayout'
import { SardineShoal } from '../rendering/SardineShoal'

function meshes(scene: THREE.Scene): THREE.Mesh[] {
  const found: THREE.Mesh[] = []
  scene.traverse((object) => {
    if ((object as THREE.Mesh).isMesh) found.push(object as THREE.Mesh)
  })
  return found
}

describe('sardine shoal', () => {
  it('draws the whole shoal in one mesh, with fewer fish on light devices', () => {
    const scene = new THREE.Scene()
    const full = new SardineShoal(scene)
    expect(meshes(scene)).toHaveLength(1)
    const light = new SardineShoal(new THREE.Scene(), 0.5)
    expect(light.mesh.geometry.instanceCount).toBe(full.mesh.geometry.instanceCount / 2)
  })

  it('wanders in open water, clear of the rocks and the surface', () => {
    const shoal = new SardineShoal(new THREE.Scene())
    const visitor = new THREE.Vector3(0, -28, 6)
    const box = shoal.mesh.geometry.boundingBox as THREE.Box3
    const lowest = new THREE.Vector3()
    for (let t = 0; t < 600; t++) {
      shoal.update(1, visitor)
      const { position } = shoal.mesh
      expect(position.y + box.max.y).toBeLessThan(-10)
      lowest.set(position.x, position.y + box.min.y, position.z)
      expect(pushOutOfHeroRocks(lowest, 0)).toBe(false)
    }
  })

  it('moves the hollow to the visitor, but not at once', () => {
    const shoal = new SardineShoal(new THREE.Scene())
    const hollow = shoal.visitorOffset
    const visitor = new THREE.Vector3(0, -28, 6)
    shoal.update(1 / 60, visitor)
    visitor.copy(shoal.mesh.position)
    shoal.update(1 / 60, visitor)
    expect(hollow.length()).toBeGreaterThan(5)
    for (let i = 0; i < 180; i++) shoal.update(1 / 60, visitor)
    expect(hollow.length()).toBeLessThan(1)
  })

  it('has something to say when clicked', () => {
    const shoal = new SardineShoal(new THREE.Scene())
    expect(EXTRA_LIFE_FACTS[shoal.mesh.userData.kind as string]).toBeDefined()
  })

  it('leaves the scene when disposed', () => {
    const scene = new THREE.Scene()
    new SardineShoal(scene).dispose()
    expect(meshes(scene)).toHaveLength(0)
  })
})
