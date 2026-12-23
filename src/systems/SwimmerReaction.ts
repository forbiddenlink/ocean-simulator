import { SwimmerReaction } from '../components/Behavior';
import { CreatureType } from '../components/Biology';
import { Position, Scale, Velocity } from '../components/Transform';
import type { OceanWorld } from '../core/World';

/** Below this speed (m/s) the swimmer counts as calm and curious animals approach. */
const CALM_SPEED = 1.5;
/** Above this speed the swimmer startles fish. Sits between cruising and rushing. */
export const RUSH_SPEED = 5.5;
const STARTLE_DISTANCE = 8;
const PERSONAL_SPACE = 1.6;
/** Extra metres that a fish keeps for each step of scale above 1, so a big one never fills the view. */
const ROOM_PER_SCALE = 1.2;
const FLEE_SPEED = 6;
const ALARM_SECONDS = 2.5;

/** How near each curious type comes, from how far, and one in how many does so. */
const CURIOUS: Record<number, { ring: number; spread: number; range: number; oneIn: number }> = {
  0: { ring: 2.2, spread: 2.5, range: 10, oneIn: 3 }, // fish
  2: { ring: 5, spread: 2, range: 16, oneIn: 2 }, // dolphin
  5: { ring: 3.5, spread: 1, range: 12, oneIn: 2 }, // turtle
};

/** A greeter comes from this far, stays about this long, then keeps to itself for a while. */
const GREET_RANGE = 60;
const GREET_DISTANCE = 2.9;
const VISIT_SECONDS = 25;
const REST_SECONDS = 60;

/** Runs a greeter's visit clock. Returns true while it wants to be with the swimmer. */
function wantsToGreet(eid: number, distance: number, dt: number): boolean {
  let clock = SwimmerReaction.visitClock[eid] || 0;
  if (clock < 0) clock = Math.min(0, clock + dt);
  else if (distance < 6) clock += dt;
  if (clock > VISIT_SECONDS) clock = -REST_SECONDS;
  SwimmerReaction.visitClock[eid] = clock;
  return clock >= 0;
}

/** Swim to a spot ahead of the visitor, then drift from side to side there, in plain view. */
function swimInFront(world: OceanWorld, eid: number, curiosity: number, dt: number): void {
  const { swimmer, swimmerFacing: facing } = world;
  const side = Math.sin((SwimmerReaction.visitClock[eid] || 0) * 0.4) * 1.7;
  const toX = swimmer.x + facing.x * GREET_DISTANCE - facing.z * side - Position.x[eid];
  const toY = swimmer.y + 0.05 - Position.y[eid];
  const toZ = swimmer.z + facing.z * GREET_DISTANCE + facing.x * side - Position.z[eid];
  const gap = Math.max(0.01, Math.hypot(toX, toY, toZ));
  const pace = Math.min(1.5, gap) / gap;
  const turn = Math.min(1, 2 * curiosity * dt);
  Velocity.x[eid] += (toX * pace - Velocity.x[eid]) * turn;
  Velocity.y[eid] += (toY * pace - Velocity.y[eid]) * turn;
  Velocity.z[eid] += (toZ * pace - Velocity.z[eid]) * turn;
}

/** Alarm passes between neighbours a little weaker each time, so a scare crosses a school and fades. */
export function catchAlarm(eid: number, neighbourAlarm: number, dt: number): void {
  const caught = neighbourAlarm * 0.85;
  const alarm = SwimmerReaction.alarm[eid] || 0;
  if (caught > 0.3 && caught > alarm) {
    SwimmerReaction.alarm[eid] = alarm + (caught - alarm) * Math.min(1, 8 * dt);
  }
}

/** 0 when the animal ignores the swimmer, up to 1 when the swimmer is all it attends to. */
export function swimmerFocus(eid: number): number {
  return Math.max(SwimmerReaction.alarm[eid] || 0, SwimmerReaction.curiosity[eid] || 0);
}

/** Fish scatter from a rushing swimmer; some animals come to look at a calm one. */
export function reactToSwimmer(world: OceanWorld, eid: number, dt: number): void {
  const kind = CURIOUS[CreatureType.type[eid]];
  if (!kind) return;
  const { swimmer } = world;
  const isFish = CreatureType.type[eid] === 0;

  const extraRoom = isFish ? Math.max(0, (Scale.x[eid] || 1) - 1) * ROOM_PER_SCALE : 0;

  let alarm = Math.max(0, (SwimmerReaction.alarm[eid] || 0) - dt / ALARM_SECONDS);
  let curiosity = SwimmerReaction.curiosity[eid] || 0;

  const dx = swimmer.x - Position.x[eid];
  const dy = swimmer.y - Position.y[eid];
  const dz = swimmer.z - Position.z[eid];
  const distance = Math.max(0.01, Math.hypot(dx, dy, dz));

  if (isFish && swimmer.active && swimmer.speed > RUSH_SPEED && distance < STARTLE_DISTANCE) alarm = 1;

  const greeter = CreatureType.type[eid] === 5 && SwimmerReaction.greets[eid] === 1;
  const drawn = greeter
    ? wantsToGreet(eid, distance, dt) && distance < GREET_RANGE
    : distance < kind.range && eid % kind.oneIn === 0;
  const interested =
    swimmer.active &&
    swimmer.speed < CALM_SPEED &&
    alarm < 0.1 &&
    drawn;
  // Interest builds slowly and drops quickly.
  curiosity += ((interested ? 1 : 0) - curiosity) * Math.min(1, (interested ? 0.8 : 3) * dt);

  SwimmerReaction.alarm[eid] = alarm;
  SwimmerReaction.curiosity[eid] = curiosity;

  if (alarm > 0.05) {
    const turn = Math.min(1, 6 * alarm * dt);
    const flee = -FLEE_SPEED * alarm;
    Velocity.x[eid] += ((dx / distance) * flee - Velocity.x[eid]) * turn;
    Velocity.y[eid] += ((dy / distance) * flee * 0.4 - Velocity.y[eid]) * turn;
    Velocity.z[eid] += ((dz / distance) * flee - Velocity.z[eid]) * turn;
  } else if (greeter && curiosity > 0.05) {
    swimInFront(world, eid, curiosity, dt);
  } else if (curiosity > 0.05) {
    // Swim in to a ring around the swimmer and circle there. Each animal keeps its own ring and height.
    const ring = kind.ring + extraRoom + ((eid * 0.61) % 1) * kind.spread;
    const approach = Math.max(-1, Math.min(1, distance - ring));
    const circle = eid % 4 < 2 ? 0.5 : -0.5;
    const height = dy + (((eid * 0.37) % 1) - 0.5) * 2;
    const turn = Math.min(1, 3 * curiosity * dt);
    Velocity.x[eid] += ((dx * approach - dz * circle) / distance - Velocity.x[eid]) * turn;
    Velocity.y[eid] += (Math.max(-0.6, Math.min(0.6, height)) - Velocity.y[eid]) * turn;
    Velocity.z[eid] += ((dz * approach + dx * circle) / distance - Velocity.z[eid]) * turn;
  }

  // At any speed, fish part to let the swimmer through. They do so for the intro camera too.
  const room = PERSONAL_SPACE + extraRoom;
  if (isFish && distance < room) {
    // Limit the speed toward the swimmer, down to zero and then outward, and turn what is removed
    // sideways. A plain push loses to the swimming burst, which adds speed every frame.
    const inward = (Velocity.x[eid] * dx + Velocity.y[eid] * dy + Velocity.z[eid] * dz) / distance;
    const excess = inward - (distance - room * 0.8) * 3;
    if (excess > 0) {
      const side = Velocity.z[eid] * dx - Velocity.x[eid] * dz < 0 ? -0.7 : 0.7;
      Velocity.x[eid] -= ((dx + dz * side) / distance) * excess;
      Velocity.y[eid] -= (dy / distance) * excess;
      Velocity.z[eid] -= ((dz - dx * side) / distance) * excess;
    }
  }
}
