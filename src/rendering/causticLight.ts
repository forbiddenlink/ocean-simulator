import * as THREE from 'three'
import { CAUSTIC_GLSL } from './WaterMedium'

/** Shared by every material that takes caustics; RenderingEngine keeps it current. */
export const causticUniforms = {
  uCausticTime: { value: 0 },
  uCausticSun: { value: new THREE.Vector3(0.2, 0.95, 0.2).normalize() },
  uCausticIntensity: { value: 0.9 },
}

/**
 * Lets the surface-focused sunlight that ripples over the sand also ripple over a standard
 * lit material, so rocks and corals sit in the same light as the floor around them.
 */
export function applyCaustics(shader: THREE.WebGLProgramParametersWithUniforms): void {
  Object.assign(shader.uniforms, causticUniforms)
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vCausticPos;')
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
{
  vec4 causticWorld = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  causticWorld = instanceMatrix * causticWorld;
#endif
  vCausticPos = (modelMatrix * causticWorld).xyz;
}`
    )
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
varying vec3 vCausticPos;
uniform float uCausticTime;
uniform vec3 uCausticSun;
uniform float uCausticIntensity;
${CAUSTIC_GLSL}`
    )
    .replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
{
  vec2 entry = wm_surfaceEntry(vCausticPos, uCausticSun);
  // Same focus and anti-aliasing falloff as the sand shader.
  float focus = exp(-max(-vCausticPos.y - 4.0, 0.0) * 0.035);
  float aa = 1.0 - smoothstep(0.08, 0.35, length(fwidth(entry)) * 0.62);
  float amount = focus * aa * uCausticIntensity;
  reflectedLight.directDiffuse *= mix(1.0, 0.33 + wm_caustic(entry, uCausticTime) * 2.4, amount);
}`
    )
}

/** Adds caustics to a material that has no shader patch of its own. */
export function withCaustics<T extends THREE.Material>(material: T): T {
  material.onBeforeCompile = applyCaustics
  material.customProgramCacheKey = () => 'caustic-lit'
  return material
}
