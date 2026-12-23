/** World numbers for the Sunken Atlantis mode, from docs/sunken-atlantis/prompt.md. Metres, +Y up. */
export const DEFAULT_SEED = 1177

export const SHELF_Y = -34

/** Swim volume. The floor side comes from shelfFloorY, not from a constant. */
export const ATLANTIS_SWIM_VOLUME = {
  minX: -260,
  maxX: 260,
  minZ: -230,
  maxZ: 290,
  ceiling: -1.5,
  clearance: 1,
} as const

export const CAMERA_FOV = 70
export const CAMERA_FOV_PORTRAIT_PHONE = 75
export const CAMERA_NEAR = 0.2
export const CAMERA_FAR = 400

/** Fixed sun, as a direction towards the sun. It never moves in this mode. */
export const SUN_DIRECTION = [-0.35, 0.86, -0.36] as const
