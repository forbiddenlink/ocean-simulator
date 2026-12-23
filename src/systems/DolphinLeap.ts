import { query } from 'bitecs'
import { CreatureType } from '../components/Biology'
import { Position, Velocity } from '../components/Transform'
import type { OceanWorld } from '../core/World'

const DOLPHIN = 2
const GRAVITY = 9.81
/** Upward speed at the surface. Gives a leap about 2.4 m high. */
const LAUNCH_SPEED = 6.9
const FORWARD_SPEED = 4.8
/** How quickly the run-up turns a dolphin toward its launch speed, per second. */
const RUN_UP_TURN = 4
/** A run-up that has not reached the surface by now is given up. */
const RUN_UP_SECONDS = 5
/** A run-up starts between these heights: deep enough to gain speed, near enough to arrive. */
const DEEPEST_START = -11
const SHALLOWEST_START = -3
/** Past this distance from the middle, a leap turns inward, so none carries a dolphin out of range. */
const TURN_IN_RANGE = 25
const REST_SECONDS = 22
const POD_RANGE = 14
/** Podmates follow the first dolphin within this many seconds. */
const POD_DELAY = 1.6

const SWIMMING = 0
const RUN_UP = 1
const AIRBORNE = 2
const DIVING = 3

const phase: number[] = []
/** Seconds until the next leap while swimming, seconds spent once a run-up has begun. */
const clock: number[] = []
/** World each entry belongs to, so a reused entity id starts fresh in a new world. */
const owner: (OceanWorld | undefined)[] = []
/** Level velocity the leap is aimed at, then the one it left the water with. */
const aimX: number[] = []
const aimZ: number[] = []

function rest(eid: number): void {
  phase[eid] = SWIMMING
  clock[eid] = REST_SECONDS * (0.6 + Math.random())
}

/** Aims the leap the way the dolphin is already going, bent toward the middle when far out. */
function aim(eid: number): void {
  const out = Math.max(0.01, Math.hypot(Position.x[eid], Position.z[eid]))
  const inward = Math.min(1.5, Math.max(0, (out - TURN_IN_RANGE) / 12))
  const speed = Math.max(0.01, Math.hypot(Velocity.x[eid], Velocity.z[eid]))
  const x = Velocity.x[eid] / speed - (Position.x[eid] / out) * inward
  const z = Velocity.z[eid] / speed - (Position.z[eid] / out) * inward
  const length = Math.max(0.01, Math.hypot(x, z))
  aimX[eid] = (x / length) * FORWARD_SPEED
  aimZ[eid] = (z / length) * FORWARD_SPEED
}

/** The first dolphin of a pod to leap calls its neighbours, so they go up one after another. */
function callPod(world: OceanWorld, leader: number): void {
  for (const eid of query(world, [Position, Velocity])) {
    if (eid === leader || CreatureType.type[eid] !== DOLPHIN || phase[eid] !== SWIMMING) continue
    const gap = Math.hypot(
      Position.x[eid] - Position.x[leader],
      Position.y[eid] - Position.y[leader],
      Position.z[eid] - Position.z[leader]
    )
    if (gap < POD_RANGE) clock[eid] = Math.min(clock[eid], 0.2 + Math.random() * POD_DELAY)
  }
}

function splash(world: OceanWorld, eid: number, strength: number): void {
  world.splashes.push({ x: Position.x[eid], z: Position.z[eid], strength })
}

/** True from the start of the run-up until the dolphin is swimming normally again. */
export function isLeaping(eid: number): boolean {
  return CreatureType.type[eid] === DOLPHIN && (phase[eid] || SWIMMING) !== SWIMMING
}

/**
 * Now and then a dolphin swims up, leaves the water in an arc and dives back in. Runs after every
 * other force, because it owns the velocity for the length of the leap.
 */
export function leapFromWater(world: OceanWorld, eid: number, busy: boolean, dt: number): void {
  if (owner[eid] !== world) {
    owner[eid] = world
    phase[eid] = SWIMMING
    clock[eid] = REST_SECONDS * Math.random()
  }

  if (phase[eid] === SWIMMING) {
    clock[eid] -= dt
    const y = Position.y[eid]
    if (clock[eid] > 0 || busy || y < DEEPEST_START || y > SHALLOWEST_START) return
    aim(eid)
    phase[eid] = RUN_UP
    clock[eid] = 0
    callPod(world, eid)
  }

  if (phase[eid] === RUN_UP) {
    clock[eid] += dt
    if (clock[eid] > RUN_UP_SECONDS) {
      rest(eid)
      return
    }
    const turn = Math.min(1, RUN_UP_TURN * dt)
    Velocity.x[eid] += (aimX[eid] - Velocity.x[eid]) * turn
    Velocity.y[eid] += (LAUNCH_SPEED - Velocity.y[eid]) * turn
    Velocity.z[eid] += (aimZ[eid] - Velocity.z[eid]) * turn
    if (Position.y[eid] < 0) return
    phase[eid] = AIRBORNE
    clock[eid] = Math.min(Velocity.y[eid], LAUNCH_SPEED)
    aimX[eid] = Velocity.x[eid]
    aimZ[eid] = Velocity.z[eid]
    splash(world, eid, 0.5)
  }

  if (phase[eid] === AIRBORNE) {
    // In the air only gravity acts, so drag and the school's pull are replaced here.
    clock[eid] -= GRAVITY * dt
    Velocity.x[eid] = aimX[eid]
    Velocity.y[eid] = clock[eid]
    Velocity.z[eid] = aimZ[eid]
    if (Position.y[eid] > 0 || clock[eid] > 0) return
    phase[eid] = DIVING
    splash(world, eid, 1)
  }

  // The water takes the speed out of the dive.
  clock[eid] += (0 - clock[eid]) * Math.min(1, 1.8 * dt)
  Velocity.y[eid] = clock[eid]
  if (clock[eid] > -1) rest(eid)
}
