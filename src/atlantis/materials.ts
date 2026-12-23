import * as THREE from 'three'
import { applyCaustics } from '../rendering/causticLight'
import { LAMPS } from './spire'

/** Warm lamplight, about 2800 K. */
export const LAMP_COLOR = 0xffb566
/** It reaches at most 8 m, so it never competes with the sun. */
const LAMP_REACH = 8

const linear = (hex: number): string => {
  const c = new THREE.Color(hex)
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`
}

const NOISE_GLSL = /* glsl */ `
  varying vec3 vObj;
  varying vec3 vWorldN;
  varying vec2 vBlock;
  varying float vAo;

  float atlHash(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float atlNoise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(atlHash(i), atlHash(i + vec3(1, 0, 0)), f.x),
          mix(atlHash(i + vec3(0, 1, 0)), atlHash(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(atlHash(i + vec3(0, 0, 1)), atlHash(i + vec3(1, 0, 1)), f.x),
          mix(atlHash(i + vec3(0, 1, 1)), atlHash(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }
  float atlFbm(vec3 p) {
    return atlNoise(p) * 0.52 + atlNoise(p * 2.07 + 11.3) * 0.28 + atlNoise(p * 4.3 + 5.1) * 0.2;
  }
  // The shared caustic net at one scale reads as tiling on a wide court. Two nets at odds with
  // each other, under slow broad bars of light, leave threads that open, close and wander.
  float atlCaustic(vec2 p, float t) {
    vec2 bend = vec2(atlNoise(vec3(p * 0.21, t * 0.05)), atlNoise(vec3(p * 0.21 + 31.0, t * 0.05))) - 0.5;
    p += bend * 4.5;
    float a = wm_caustic(p * 0.62, t * 0.8);
    float b = wm_caustic(mat2(0.8, 0.6, -0.6, 0.8) * p * 0.43 + 17.0, t * 0.7);
    float bars = atlNoise(vec3(dot(p, vec2(0.8, 0.6)) * 0.16 + t * 0.06, dot(p, vec2(-0.6, 0.8)) * 0.05, t * 0.04));
    return (sqrt(a * b) * 0.95 + (a + b) * 0.2) * mix(0.15, 1.7, smoothstep(0.36, 0.62, bars));
  }
  // Tilts the normal by the slope of a height in metres, from screen derivatives.
  vec3 atlBump(vec3 n, vec3 viewPos, float h) {
    vec3 sx = dFdx(viewPos);
    vec3 sy = dFdy(viewPos);
    vec3 r1 = cross(sy, n);
    vec3 r2 = cross(n, sx);
    float det = dot(sx, r1);
    vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
    return normalize(abs(det) * n - grad);
  }
  // 1 on a line of half width w (same units as x), filtered to the pixel.
  float atlLine(float x, float w, float px) {
    float d = abs(fract(x - 0.5) - 0.5);
    return (1.0 - smoothstep(w, w + px, d)) * clamp(w / max(px, 1e-4) * 2.0, 0.0, 1.0);
  }
`

const VERTEX_DECLARATIONS = /* glsl */ `#include <common>
attribute float ao;
varying vec3 vObj;
varying vec3 vWorldN;
varying vec2 vBlock;
varying float vAo;`

const VERTEX_BODY = /* glsl */ `#include <begin_vertex>
vObj = position;
vAo = ao;
vBlock = uv;
vWorldN = normalize(mat3(modelMatrix) * objectNormal);`

/** Baked contact darkening: strongest on sky light, gentler on the sun. */
const AO_BODY = /* glsl */ `
reflectedLight.indirectDiffuse *= vAo;
reflectedLight.indirectSpecular *= vAo;
reflectedLight.directDiffuse *= mix(0.45, 1.0, vAo);
reflectedLight.directSpecular *= vAo;`

/** Lamplight, worked out here so that the sun's caustics do not ripple through it. */
const LAMP_BODY = /* glsl */ `
#ifdef ATL_LAMPLIT
{
  vec3 lampPos[${LAMPS.length}];
  ${LAMPS.map((l, i) => `lampPos[${i}] = vec3(${l.x.toFixed(3)}, ${l.y.toFixed(3)}, ${l.z.toFixed(3)});`).join('\n  ')}
  for (int i = 0; i < ${LAMPS.length}; i++) {
    vec3 toLamp = lampPos[i] - vCausticPos;
    float d = length(toLamp);
    float reach = clamp(1.0 - d / ${LAMP_REACH.toFixed(1)}, 0.0, 1.0);
    float facing = 0.25 + 0.75 * max(dot(normalize(vWorldN), toLamp / d), 0.0);
    reflectedLight.directDiffuse += diffuseColor.rgb * ${linear(LAMP_COLOR)} * facing * reach * reach * 4.5 / (0.6 + d * d);
  }
}
#endif`

interface Surface {
  /** Runs after the base colour; may set surfRough, surfMetal and surfHeight. */
  body: string
  defines?: Record<string, string>
  /** Share of the caustic light an upward face shows. */
  caustic?: number
}

function patch(material: THREE.MeshStandardMaterial, key: string, surface: Surface): void {
  material.defines = { ...material.defines, ...surface.defines }
  material.onBeforeCompile = (shader) => {
    applyCaustics(shader)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', VERTEX_DECLARATIONS)
      .replace('#include <begin_vertex>', VERTEX_BODY)
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `${NOISE_GLSL}\nvoid main() {`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float surfRough = roughness;
float surfMetal = metalness;
float surfHeight = 0.0;
{
  vec3 p = vCausticPos;
  vec3 wn = normalize(vWorldN);
  float px = length(fwidth(p));
  ${surface.body}
}`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = surfRough;'
      )
      .replace(
        '#include <metalnessmap_fragment>',
        '#include <metalnessmap_fragment>\nmetalnessFactor = surfMetal;'
      )
      .replace(
        '#include <normal_fragment_maps>',
        '#include <normal_fragment_maps>\nnormal = atlBump(normal, -vViewPosition, surfHeight);'
      )
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>\n${AO_BODY}\n${LAMP_BODY}`)
      .replace('wm_caustic(entry, uCausticTime)', 'atlCaustic(entry, uCausticTime)')
      .replace(
        'focus * aa * uCausticIntensity;',
        'focus * aa * uCausticIntensity * mix(0.3, 1.0, smoothstep(0.0, 0.6, vWorldN.y)) * ' +
          `${(surface.caustic ?? 1).toFixed(2)};`
      )
  }
  material.customProgramCacheKey = () => `atlantis-${key}`
}

const SAND = 0xc9bc98

/** Pale dressed stone: block joints, soft veins, growth low down and sand on the treads. */
export function createMarble(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: 0xf4e3c6, roughness: 0.55 })
  patch(material, 'marble', {
    defines: { ATL_LAMPLIT: '' },
    // Gentler than full, so shadows and steps stay readable under the net.
    caustic: 0.72,
    body: /* glsl */ `
  vec2 cell = vec2(vBlock.x + 0.25 + 0.5 * mod(floor(vBlock.y), 2.0), vBlock.y);
  vec2 cellPx = fwidth(vBlock);
  float joint = max(atlLine(cell.x, 0.007, cellPx.x), atlLine(cell.y, 0.012, cellPx.y));
  float tone = atlHash(vec3(floor(cell), 3.0));
  float broad = atlFbm(p * 0.33);
  float fine = atlFbm(p * 3.1);
  float fineKept = 1.0 - smoothstep(0.05, 0.3, px);

  // Long and slanted, because round veins read as scribble. The paving is worn plain.
  vec3 grain = vec3(dot(p, vec3(0.74, 0.55, 0.39)), dot(p, vec3(-0.6, 0.8, 0.0)), dot(p, vec3(-0.31, -0.23, 0.92)));
  float vein = 1.0 - abs(atlNoise(grain * vec3(1.5, 0.22, 0.3) + (fine - 0.5) * 0.5) * 2.0 - 1.0);
  vein = smoothstep(0.78, 0.97, vein) * smoothstep(0.28, 0.5, broad) * (1.0 - smoothstep(0.5, 0.9, wn.y));
  diffuseColor.rgb *= 0.86 + 0.2 * tone;
  diffuseColor.rgb = mix(diffuseColor.rgb, ${linear(0x5f7378)}, vein * 0.7);
  diffuseColor.rgb *= mix(1.0, 0.82 + 0.36 * fine, fineKept);

  // Growth climbs from the floor and hangs in streaks under ledges, thicker out of the sun.
  float low = 1.0 - smoothstep(-33.0, -16.0, p.y);
  float shade = 0.5 - 0.5 * dot(wn, uCausticSun);
  float side = 1.0 - abs(wn.y);
  float streak = atlNoise(vec3(p.x * 2.6, p.y * 0.22, p.z * 2.6));
  float growth = smoothstep(0.6, 0.92, broad * 0.55 + streak * 0.35 * side + low * 0.32 + shade * 0.16 + (1.0 - vAo) * 0.16);
  vec3 moss = mix(${linear(0x7c8a5a)}, ${linear(0x4b5a3a)}, fine);
  diffuseColor.rgb = mix(diffuseColor.rgb, moss, growth * 0.6);

  // Coral crust: sparse pads, only on the lower tower.
  float pad = smoothstep(0.7, 0.76, atlNoise(p * 1.15 + 40.0)) * smoothstep(0.45, 0.6, fine) * low * side;
  vec3 crust = mix(${linear(0xc9788a)}, ${linear(0xd4a24c)}, step(0.5, atlNoise(p * 0.21 + 9.0)));
  diffuseColor.rgb = mix(diffuseColor.rgb, crust * (0.55 + 0.6 * fine), pad * 0.4);

  // Sand settles on treads, deepest in the inner corners.
  float flat_ = smoothstep(0.75, 0.97, wn.y);
  // The current sweeps the open paving clean; grains thin out at the edge instead of ending in a line.
  float drift = atlFbm(vec3(p.x, 0.0, p.z) * 0.24 + 7.0) + (1.0 - vAo) * 0.4 + (fine - 0.5) * 0.3;
  float sand = flat_ * smoothstep(0.62, 0.78, drift);
  diffuseColor.rgb = mix(diffuseColor.rgb, ${linear(SAND)} * (0.8 + 0.3 * fine), sand);

  // Broad stains keep the court from reading as one bright disc.
  float stain = atlFbm(vec3(p.x, 0.0, p.z) * 0.085 + 21.0);
  diffuseColor.rgb *= mix(1.0, mix(0.5, 0.88, smoothstep(0.25, 0.75, stain)), flat_ * low);

  // The court is a dial: two dark inlaid bands, with a ray between them for each hour.
  float fromAxis = length(p.xz);
  float paving = flat_ * smoothstep(8.4, 8.6, fromAxis) * (1.0 - smoothstep(42.0, 43.0, fromAxis));
  float soft = max(px * 0.7, 0.03);
  float bandsIn = 1.0 - smoothstep(0.55 - soft, 0.55 + soft, abs(fromAxis - 15.2));
  float bandsOut = 1.0 - smoothstep(0.8 - soft, 0.8 + soft, abs(fromAxis - 30.0));
  float hour = abs(fract(atan(p.z, p.x) * ${(12 / Math.PI).toFixed(5)} + 0.5) - 0.5) * fromAxis * ${(Math.PI / 12).toFixed(5)};
  float rays = (1.0 - smoothstep(0.16 - soft * 0.5, 0.16 + soft, hour)) * step(15.2, fromAxis) * step(fromAxis, 30.0);
  float inlay = paving * max(max(bandsIn, bandsOut), rays) * (1.0 - sand) * (0.7 + 0.3 * tone);
  diffuseColor.rgb *= mix(1.0, 0.7, paving);
  diffuseColor.rgb = mix(diffuseColor.rgb, ${linear(0x3f6a68)} * (0.6 + 0.5 * fine), inlay * 0.8);

  float cut = joint * (1.0 - sand);
  diffuseColor.rgb *= 1.0 - 0.5 * cut;
  surfRough = mix(mix(0.5 + 0.2 * fine, 0.95, growth), 1.0, sand);
  surfHeight = (fine * 0.018 + growth * 0.02 * fine + pad * 0.05 - cut * 0.02) * fineKept;`,
  })
  return material
}

/** Bronze gone green: metal shows where water rubs it, verdigris fills everything else. */
export function createBronze(engraved: boolean): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    // Paler than the bible's bronze, because the water takes the red out of it.
    color: engraved ? 0xa87c40 : 0x8a6a3a,
    roughness: 0.42,
    metalness: 1,
  })
  patch(material, engraved ? 'bronze-ring' : 'bronze', {
    defines: engraved ? { ATL_ENGRAVED: '' } : { ATL_LAMPLIT: '' },
    body: /* glsl */ `
  vec3 q = vObj;
  float broad = atlFbm(q * 0.55 + 3.0);
  float fine = atlFbm(q * 4.2);
  float fineKept = 1.0 - smoothstep(0.05, 0.3, px);
  float groove = 0.0;
  #ifdef ATL_ENGRAVED
  {
    // A graduated scale: a tick each degree, longer each five, longest each fifteen.
    float radius = length(q.xz);
    float deg = degrees(atan(q.z, q.x));
    float degPx = degrees(px / radius);
    float across = q.y / 0.55;
    float one = atlLine(deg, 0.09, degPx) * step(-0.62, across) * step(across, -0.2);
    float five = atlLine(deg / 5.0, 0.026, degPx / 5.0) * step(-0.62, across) * step(across, 0.12);
    float fifteen = atlLine(deg / 15.0, 0.012, degPx / 15.0) * step(-0.62, across) * step(across, 0.62);
    float rails = max(atlLine((across + 0.66) * 0.5, 0.012, px * 1.25), atlLine((across - 0.66) * 0.5, 0.012, px * 1.25));
    groove = max(max(one, five), max(fifteen, rails));
  }
  #endif
  // The rings turn, so they stay mostly clean metal; the fixed fittings have gone green.
  #ifdef ATL_ENGRAVED
  float worn = smoothstep(0.2, 0.34, broad * 0.7 + fine * 0.3);
  #else
  float worn = smoothstep(0.42, 0.62, broad * 0.7 + fine * 0.3 + (vAo - 1.0) * 0.3);
  #endif
  float green = clamp(1.0 - worn + groove * 0.7, 0.0, 1.0);
  vec3 patina = mix(${linear(0x3e9a86)}, ${linear(0x8cc4a8)}, smoothstep(0.45, 0.75, fine));
  patina = mix(patina, ${linear(0x24463f)}, smoothstep(0.55, 0.3, atlFbm(q * 1.7 + 20.0)) * 0.7);
  diffuseColor.rgb = mix(diffuseColor.rgb * (0.8 + 0.5 * fine), patina, green * 0.9);
  diffuseColor.rgb *= 1.0 - 0.72 * groove;
  surfMetal = 1.0 - green * 0.92;
  surfRough = mix(0.36 + 0.2 * fine, 0.88, green);
  surfHeight = (green * fine * 0.02 - groove * 0.025) * fineKept;`,
  })
  return material
}

/** Rippled sand. `courtRadius` darkens and smooths the floor where it meets the court. */
export function createSand(courtRadius: number): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: SAND, roughness: 1 })
  patch(material, 'sand', {
    caustic: 0.6,
    body: /* glsl */ `
  float edge = abs(length(p.xz) - ${courtRadius.toFixed(1)});
  float broad = atlFbm(vec3(p.x, 0.0, p.z) * 0.055);
  float fine = atlFbm(vec3(p.x, 0.0, p.z) * 2.4);
  vec2 bent = p.xz + (vec2(atlNoise(vec3(p.xz * 0.16, 1.0)), atlNoise(vec3(p.xz * 0.16, 8.0))) - 0.5) * 7.0;
  float ripple = sin(dot(bent, vec2(0.83, 0.55)) * 7.5);
  ripple = 0.5 + 0.5 * ripple * (0.6 + 0.4 * sin(dot(bent, vec2(-0.3, 0.7)) * 1.3));
  float kept = 1.0 - smoothstep(0.08, 0.35, px);
  // Slumped sand against the wall is smooth; ripples only form on the open floor.
  float patchy = smoothstep(0.35, 0.6, broad) * smoothstep(5.0, 16.0, edge);
  diffuseColor.rgb *= 0.52 + 0.34 * broad;
  diffuseColor.rgb *= mix(1.0, 0.84 + 0.22 * ripple, kept * patchy);
  diffuseColor.rgb *= mix(1.0, 0.88 + 0.24 * fine, kept);
  // Rubble and weed litter in the hollows.
  float litter = smoothstep(0.6, 0.72, atlFbm(vec3(p.x, 4.0, p.z) * 0.42)) * smoothstep(0.42, 0.58, fine);
  litter *= 1.0 - smoothstep(0.1, 0.4, px);
  diffuseColor.rgb = mix(diffuseColor.rgb, ${linear(0x6a6a48)}, litter * 0.55);
  diffuseColor.rgb *= 1.0 - 0.3 * exp(-edge * 1.4) * (1.0 - vAo);
  surfHeight = (ripple * 0.035 * patchy + fine * 0.012 + litter * 0.03) * kept;`,
  })
  return material
}
