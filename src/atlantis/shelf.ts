import { SHELF_Y } from './constants'

/** The reef wall climbs from the plateau between these two z values. */
const WALL_FOOT_Z = -170
const WALL_TOP_Z = -240
const WALL_TOP_Y = -6
/** The shelf drops into open water between these two z values. */
const EDGE_Z = 200
const DROP_Z = 260
const DROP_Y = -120

function ramp(from: number, to: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)))
  return t * t * (3 - 2 * t)
}

/** Seabed height of the Atlantis shelf: a plateau, a reef wall to the north, a drop to the south. */
export function shelfFloorY(x: number, z: number): number {
  if (z < WALL_FOOT_Z) {
    // An uneven crest, because a level one draws a ruled line across the distance.
    const top =
      WALL_TOP_Y -
      7 * Math.sin(x * 0.021) ** 2 -
      4 * Math.sin(x * 0.057) ** 2 -
      1.2 * Math.sin(x * 0.11) ** 2
    // Spurs and gullies run down the face, so it is not one smooth ramp.
    const gully = 14 * Math.sin(x * 0.083) ** 2
    // A low shoulder stands in front of the wall, so the distance fades in two layers.
    const shoulder = 5 + 7 * Math.sin(x * 0.034 + 1.3) ** 2
    return (
      SHELF_Y +
      shoulder * ramp(WALL_FOOT_Z, WALL_FOOT_Z - 16, z) +
      (top - SHELF_Y - shoulder) * ramp(WALL_FOOT_Z - 22 - gully, WALL_TOP_Z, z)
    )
  }
  return SHELF_Y + (DROP_Y - SHELF_Y) * ramp(EDGE_Z, DROP_Z, z)
}
