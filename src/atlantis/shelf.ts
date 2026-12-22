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
export function shelfFloorY(_x: number, z: number): number {
  if (z < WALL_FOOT_Z) return SHELF_Y + (WALL_TOP_Y - SHELF_Y) * ramp(WALL_FOOT_Z, WALL_TOP_Z, z)
  return SHELF_Y + (DROP_Y - SHELF_Y) * ramp(EDGE_Z, DROP_Z, z)
}
