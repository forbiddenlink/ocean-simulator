import { mulberry32 } from './prng'
import type { Vec3 } from './shots'

export interface RelicSocket {
  id: string
  position: Vec3
}

/** The nine fixed places a relic can wait, from docs/sunken-atlantis/prompt.md. */
export const RELIC_SOCKETS: readonly RelicSocket[] = [
  { id: 'S1', position: [0, -30, -4] },
  { id: 'S2', position: [0, -26, -122] },
  { id: 'S3', position: [-118, -30, -8] },
  { id: 'S4', position: [128, -31, 22] },
  { id: 'S5', position: [-30, -30, 118] },
  { id: 'S6', position: [34, -29, 180] },
  { id: 'S7', position: [-150, -31, 165] },
  { id: 'S8', position: [95, -24, -70] },
  { id: 'S9', position: [-70, -27, -90] },
]

export const ACTIVE_RELICS = 5
const MIN_SPACING = 60

function distance(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

/** The five sockets a seed activates: shuffled, then taken while they keep 60 m apart. */
export function selectRelics(seed: number): RelicSocket[] {
  const random = mulberry32(seed)
  const order = [...RELIC_SOCKETS]
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const swap = order[i]
    order[i] = order[j]
    order[j] = swap
  }
  const taken: RelicSocket[] = []
  for (const socket of order) {
    if (taken.length === ACTIVE_RELICS) break
    if (taken.every((other) => distance(other.position, socket.position) >= MIN_SPACING)) {
      taken.push(socket)
    }
  }
  return taken.length === ACTIVE_RELICS ? taken : order.slice(0, ACTIVE_RELICS)
}
