import { SCHOOL_FISH_MODEL_PATHS } from '../creatures/CreatureModelLoader'
import { HERO_ARCH, HOST_ANEMONE } from '../rendering/heroReefLayout'
import { seabedY } from '../rendering/RealisticOceanFloor'

type Triple = [number, number, number]

/** Something to look at: a creature placed in open water, or named objects of the real scene. */
export type Subject = {
  target: Triple
  /** Camera distance. Fixed, so a model that changes size changes the picture. */
  distance: number
} & ({ creature: string } | { objects: readonly string[] })

/** Open water, clear of the floor. */
const OPEN_WATER: Triple = [0, -14, 0]

const creature = (key: string, distance: number): Subject => ({
  creature: key,
  target: OPEN_WATER,
  distance,
})

const onFloor = (x: number, z: number, height: number): Triple => [x, seabedY(x, z) + height, z]

const hostAnemone = onFloor(HOST_ANEMONE.x, HOST_ANEMONE.z, HOST_ANEMONE.height * 0.8)

export const SUBJECTS: Record<string, Subject> = {
  shark: creature('shark', 3),
  dolphin: creature('dolphin', 2.4),
  ray: creature('ray', 3.2),
  turtle: creature('turtle', 1.8),
  whale: creature('whale', 6),
  ...Object.fromEntries(
    Object.keys(SCHOOL_FISH_MODEL_PATHS).map((key) => [`fish-${key}`, creature(`fish-${key}`, 1.8)])
  ),
  kelp: { objects: ['kelpBlades', 'kelpHoldfasts'], target: onFloor(-9.1, -2.1, 5), distance: 13 },
  reef: {
    objects: ['heroReef', 'reefProps'],
    target: onFloor(HERO_ARCH.x, -10, 2),
    distance: 14,
  },
  anemones: { objects: ['seaAnemones'], target: hostAnemone, distance: 3.5 },
  clownfish: { objects: ['clownfish', 'seaAnemones'], target: hostAnemone, distance: 2.2 },
  sardines: { objects: ['sardineShoal'], target: [1.5, -19.6, -10], distance: 12 },
}

/** Camera direction from the subject. Creatures face -X, so `side` shows their left flank. */
export const VIEWS: Record<string, Triple> = {
  side: [0, 0.12, 1],
  front: [-1, 0.12, 0.25],
  top: [0, 1, 0.02],
  angle: [-0.7, 0.35, 0.8],
}
