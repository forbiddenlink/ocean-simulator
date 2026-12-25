import type * as THREE from 'three'
import type { RenderingEngine } from './RenderingEngine'

export type LookPresetName = 'tropical-clear' | 'inky-cinematic' | 'bioluminescent'

// Full art-direction preset: every knob that controls the look lives here so a
// preset switch is a single cohesive move (water + post FX + lights + exposure +
// time of day). timeOfDay is frozen per preset, which stops the scene silently
// drifting through the ~50s day/night cycle and makes each look reproducible.
// The water itself is physical (WaterMedium); presets only choose how clear it is,
// how strong the shafts are and what colour the sunlit water column scatters.
export type LookPreset = {
  // Water medium
  waterDensity: number
  shaftStrength: number
  mediumHex: number
  // Post FX
  bloomIntensity: number
  bloomThreshold: number
  exposure: number
  vignetteOffset: number
  vignetteDarkness: number
  chromaX: number
  chromaY: number
  // Lighting
  ambientIntensity: number
  sunIntensity: number
  hemiIntensity: number
  fillIntensity: number
  // Time of day (0 = midnight, 0.5 = noon) — frozen so the look holds.
  timeOfDay: number
}

export const LOOK_PRESETS: Record<LookPresetName, LookPreset> = {
  // Bright, clear tropical water: long visibility, turquoise column.
  'tropical-clear': {
    waterDensity: 0.6,
    shaftStrength: 0.9,
    mediumHex: 0x2fa6c4,
    bloomIntensity: 0.6,
    bloomThreshold: 0.8,
    exposure: 1.1,
    vignetteOffset: 0.4,
    vignetteDarkness: 0.28,
    chromaX: 0,
    chromaY: 0,
    ambientIntensity: 0.25,
    sunIntensity: 2.6,
    hemiIntensity: 0.45,
    fillIntensity: 0.1,
    timeOfDay: 0.5,
  },
  // CINEMATIC DEEP — signature look: blue-green depth, strong contrast, distance
  // dissolving into navy, highlights reserved for shafts and caustics.
  'inky-cinematic': {
    waterDensity: 0.7,
    shaftStrength: 1.3,
    mediumHex: 0x1c7aa6,
    bloomIntensity: 0.75,
    bloomThreshold: 0.85,
    exposure: 1.6,
    vignetteOffset: 0.25,
    vignetteDarkness: 0.5,
    chromaX: 0,
    chromaY: 0,
    // Pale sand bounces a lot of light back up, so fill is strong.
    ambientIntensity: 1.1,
    sunIntensity: 2.4,
    hemiIntensity: 3.6,
    fillIntensity: 3.0,
    timeOfDay: 0.5,
  },
  // BIOLUMINESCENT — midnight dive: the sun is gone, so the medium scatters almost
  // nothing and the only light is living. Bloom lifts so glows bleed like biolume.
  bioluminescent: {
    waterDensity: 1.4,
    shaftStrength: 0.0,
    mediumHex: 0x0a3550,
    bloomIntensity: 1.6,
    bloomThreshold: 0.25,
    exposure: 1.15,
    vignetteOffset: 0.16,
    vignetteDarkness: 0.82,
    chromaX: 0,
    chromaY: 0,
    ambientIntensity: 0.03,
    sunIntensity: 0.08,
    hemiIntensity: 0.03,
    fillIntensity: 0.12,
    timeOfDay: 0.02,
  },
}

export function applyLook(engine: RenderingEngine, preset: LookPresetName): void {
  const p = LOOK_PRESETS[preset]
  const pp = engine.postProcessing

  // Water + post FX
  pp.water.setDensity(p.waterDensity)
  pp.water.setShaftStrength(p.shaftStrength)
  pp.water.setMediumColor(p.mediumHex)
  pp.setBloomIntensity(p.bloomIntensity)
  pp.setBloomThreshold(p.bloomThreshold, 0.7)
  pp.setVignette(p.vignetteOffset, p.vignetteDarkness)
  pp.setChromaticAberration(p.chromaX, p.chromaY)
  pp.setExposure(p.exposure)

  // Lighting — all four lights, so the preset actually controls contrast.
  const ambientLight = engine.scene.children.find((child) => child.type === 'AmbientLight') as
    | THREE.AmbientLight
    | undefined
  if (ambientLight) ambientLight.intensity = p.ambientIntensity
  engine.getSunLight().intensity = p.sunIntensity
  engine.getHemiLight().intensity = p.hemiIntensity
  engine.getFillLight().intensity = p.fillIntensity

  // Freeze time of day for this look (also stops the auto day/night drift). Midnight
  // in the bioluminescent preset makes the day/night loop dim the sun and drive the
  // bioluminescence/jelly glow to full — the whole point of the mode.
  const hdri = engine.getHDRIEnvironment()
  if (hdri) {
    hdri.setAnimating(false)
    hdri.setTimeOfDay(p.timeOfDay)
  }
}
