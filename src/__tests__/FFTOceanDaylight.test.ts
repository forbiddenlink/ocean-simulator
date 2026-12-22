import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { FFTOcean } from '../rendering/FFTOcean'

function oceanMaterial(ocean: FFTOcean): THREE.ShaderMaterial {
  return ocean.mesh.material as THREE.ShaderMaterial
}

describe('FFTOcean daylight', () => {
  // Small grid: the test only reads uniforms and shader text.
  const ocean = new FFTOcean(16, 100)

  it('starts in full daylight', () => {
    expect(oceanMaterial(ocean).uniforms.daylight.value).toBe(1)
  })

  it('takes the sun strength and clamps it to 0..1', () => {
    ocean.setDaylight(0.4)
    expect(oceanMaterial(ocean).uniforms.daylight.value).toBeCloseTo(0.4)
    ocean.setDaylight(-1)
    expect(oceanMaterial(ocean).uniforms.daylight.value).toBe(0)
    ocean.setDaylight(3)
    expect(oceanMaterial(ocean).uniforms.daylight.value).toBe(1)
  })

  it('dims the underside seen from below with the daylight', () => {
    // The underside is lit only by the sky through the surface, so at night it must go
    // dark with the water below the horizon, or a bright band ends in a hard line.
    const shader = oceanMaterial(ocean).fragmentShader
    const underside = shader.slice(shader.indexOf('if (!gl_FrontFacing)'))
    expect(underside).toMatch(/belowColor \*= [^;]*daylight/)
  })

  it('shapes the window from below with the waves, not a drawn circle', () => {
    // The window edge used to be a fixed ring with a sine grid over it, which showed as a
    // hard circle and a dotted rim. The edge has to come from Fresnel at each wave.
    const shader = oceanMaterial(ocean).fragmentShader
    const start = shader.indexOf('if (!gl_FrontFacing)')
    const underside = shader.slice(start, shader.indexOf('vec3 R = reflect(-V, N);', start))
    expect(underside).toMatch(/surfaceSlope\(/)
    expect(underside).toMatch(/fresnelWaterToAir\(/)
    expect(shader).not.toMatch(/edgeRing/)
  })

  describe('seen from above', () => {
    // From the surface the sea is 30 m deep. Real water that deep hides the floor, so the
    // top face is opaque; before, blending let the floor and fish show as if through glass.
    const shader = oceanMaterial(ocean).fragmentShader
    const top = shader.slice(shader.lastIndexOf('vec3 R = reflect(-V, N);'))

    it('is opaque', () => {
      expect(top).toMatch(/gl_FragColor = vec4\([^,]+, 1\.0\)/)
    })

    it('hazes toward the horizon sky, not the underwater blue', () => {
      expect(top).toMatch(/fogColor = sampleSky\(/)
    })

    it('dims with the daylight', () => {
      expect(top).toMatch(/finalColor \*= [^;]*daylight/)
    })
  })
})

