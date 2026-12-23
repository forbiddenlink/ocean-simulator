import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { createSeaPatch, FFTOcean, SHELTERED_HEIGHT } from '../rendering/FFTOcean'
import { FoamSystem } from '../rendering/FoamSystem'

const SIZE = 1000
const SEGMENTS = 256

describe('the sea seen from above', () => {
  const patch = createSeaPatch(SIZE, SEGMENTS)
  const position = patch.attributes.position as THREE.BufferAttribute
  const uv = patch.attributes.uv as THREE.BufferAttribute

  it('has mesh points close together where visitors swim', () => {
    // An even grid puts them 3.9 m apart, which showed as straight folds in the water.
    const middle = (SEGMENTS / 2) * (SEGMENTS + 1) + SEGMENTS / 2
    expect(position.getX(middle + 1) - position.getX(middle)).toBeLessThan(0.6)
  })

  it('still reaches the horizon', () => {
    patch.computeBoundingBox()
    expect(patch.boundingBox?.min.x).toBeCloseTo(-SIZE / 2)
    expect(patch.boundingBox?.max.z).toBeCloseTo(SIZE / 2)
  })

  it('keeps the wave maps in place under the moved points', () => {
    let worst = 0
    for (let i = 0; i < position.count; i++) {
      worst = Math.max(
        worst,
        Math.abs(uv.getX(i) - (0.5 + position.getX(i) / SIZE)),
        Math.abs(uv.getY(i) - (0.5 - position.getZ(i) / SIZE))
      )
    }
    expect(worst).toBeLessThan(1e-5)
  })

  it('floats the foam at the height of the water', () => {
    const scene = new THREE.Scene()
    new FoamSystem(scene, 100)
    const foam = (scene.children[0] as THREE.Mesh).material as THREE.ShaderMaterial
    const water = new FFTOcean(16, 100).mesh.material as THREE.ShaderMaterial
    expect(foam.vertexShader).toContain(`h * ${SHELTERED_HEIGHT.toFixed(2)}`)
    expect(water.vertexShader).toContain(`displacedPosition.y *= ${SHELTERED_HEIGHT.toFixed(2)}`)
  })
})
