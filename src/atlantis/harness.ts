import * as THREE from 'three'
import { CameraController, clampToSwimVolume } from '../rendering/CameraController'
import { ATLANTIS_SWIM_VOLUME } from './constants'
import { shelfFloorY } from './shelf'
import { FLYTHROUGH, SHOTS, type Vec3 } from './shots'

export const SWIM_SPEED = 8
export const SPRINT_SPEED = 24
/** Velocity time constant, so starting and stopping feel like water. */
const EASE_SECONDS = 0.35
/** Within this distance of an edge the water pushes the swimmer back. */
const EDGE_MARGIN = 10
const EDGE_PUSH = 6
const PITCH_LIMIT = Math.PI / 2 - 0.01

/** What the keyboard, mouse and touch listeners write and the update loop reads. */
export interface SwimInput {
  forward: boolean
  back: boolean
  left: boolean
  right: boolean
  up: boolean
  down: boolean
  sprint: boolean
  /** Touch stick, each axis in [-1, 1]. */
  stickForward: number
  stickStrafe: number
  touchUp: boolean
  touchDown: boolean
  /** Radians to turn right and to look down, consumed by the next update. */
  turn: number
  tilt: number
}

export function createSwimInput(): SwimInput {
  return {
    forward: false,
    back: false,
    left: false,
    right: false,
    up: false,
    down: false,
    sprint: false,
    stickForward: 0,
    stickStrafe: 0,
    touchUp: false,
    touchDown: false,
    turn: 0,
    tilt: 0,
  }
}

function hasIntent(input: SwimInput): boolean {
  return (
    input.forward ||
    input.back ||
    input.left ||
    input.right ||
    input.up ||
    input.down ||
    input.touchUp ||
    input.touchDown ||
    input.stickForward !== 0 ||
    input.stickStrafe !== 0 ||
    input.turn !== 0 ||
    input.tilt !== 0
  )
}

/** Camera motion for the mode: free swimming, review shots and the scripted flythrough. */
export class SwimHarness {
  public readonly input = createSwimInput()
  /** Seconds into the current flythrough. */
  public flightSeconds = 0
  /** True when the last flythrough reached its end rather than being interrupted. */
  public flightCompleted = false
  private yaw = 0
  private pitch = 0
  private readonly camera: THREE.PerspectiveCamera
  private readonly controller: CameraController
  private readonly velocity = new THREE.Vector3()
  private readonly wanted = new THREE.Vector3()
  private readonly scratch = new THREE.Vector3()

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera
    this.controller = new CameraController(camera, { attachInput: false })
  }

  public get flying(): boolean {
    return this.controller.isCinematic()
  }

  public setPose(position: Vec3, lookAt: Vec3): void {
    if (this.flying) this.controller.stopCinematic()
    this.velocity.set(0, 0, 0)
    this.camera.position.set(position[0], position[1], position[2])
    this.scratch.set(lookAt[0], lookAt[1], lookAt[2])
    this.camera.lookAt(this.scratch)
    this.readHeading()
  }

  /** Jumps to review shot 1 to 6. */
  public goToShot(key: number): void {
    const shot = SHOTS.find((s) => s.key === key)
    if (shot) this.setPose(shot.position, shot.lookAt)
  }

  public playFlythrough(): void {
    this.flightSeconds = 0
    this.flightCompleted = false
    this.velocity.set(0, 0, 0)
    this.input.turn = 0
    this.input.tilt = 0
    this.controller.playCinematic(FLYTHROUGH.path, FLYTHROUGH.duration, false, FLYTHROUGH.times)
    this.controller.update(0)
    this.readHeading()
  }

  public update(dt: number): void {
    const input = this.input
    if (this.flying) {
      if (!hasIntent(input)) {
        this.flightSeconds += dt
        this.controller.update(dt)
        this.flightCompleted = !this.flying
        this.readHeading()
        return
      }
      this.controller.stopCinematic()
    }

    this.yaw -= input.turn
    this.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.pitch + input.tilt))
    input.turn = 0
    input.tilt = 0

    const sinYaw = Math.sin(this.yaw)
    const cosYaw = Math.cos(this.yaw)
    const cosPitch = Math.cos(this.pitch)
    const sinPitch = Math.sin(this.pitch)

    const ahead = (input.forward ? 1 : 0) - (input.back ? 1 : 0) + input.stickForward
    const side = (input.right ? 1 : 0) - (input.left ? 1 : 0) + input.stickStrafe
    const rise = (input.up || input.touchUp ? 1 : 0) - (input.down || input.touchDown ? 1 : 0)

    // Forward is (sin yaw cos pitch, -sin pitch, cos yaw cos pitch); right is (-cos yaw, 0, sin yaw).
    const wanted = this.wanted.set(
      sinYaw * cosPitch * ahead - cosYaw * side,
      -sinPitch * ahead + rise,
      cosYaw * cosPitch * ahead + sinYaw * side
    )
    const length = wanted.length()
    if (length > 0) {
      wanted.multiplyScalar(
        ((input.sprint ? SPRINT_SPEED : SWIM_SPEED) * Math.min(1, length)) / length
      )
    }
    const { position } = this.camera
    wanted.x += edgePush(position.x, ATLANTIS_SWIM_VOLUME.minX, ATLANTIS_SWIM_VOLUME.maxX)
    wanted.z += edgePush(position.z, ATLANTIS_SWIM_VOLUME.minZ, ATLANTIS_SWIM_VOLUME.maxZ)

    this.velocity.lerp(wanted, 1 - Math.exp(-dt / EASE_SECONDS))
    position.addScaledVector(this.velocity, dt)
    clampToSwimVolume(position, ATLANTIS_SWIM_VOLUME, shelfFloorY)

    this.scratch.set(sinYaw * cosPitch, -sinPitch, cosYaw * cosPitch).add(position)
    this.camera.lookAt(this.scratch)
  }

  private readHeading(): void {
    this.camera.getWorldDirection(this.scratch)
    this.yaw = Math.atan2(this.scratch.x, this.scratch.z)
    this.pitch = Math.asin(-Math.max(-1, Math.min(1, this.scratch.y)))
  }
}

/** Inward drift speed near either end of an axis. */
function edgePush(value: number, min: number, max: number): number {
  if (value < min + EDGE_MARGIN) return (EDGE_PUSH * (min + EDGE_MARGIN - value)) / EDGE_MARGIN
  if (value > max - EDGE_MARGIN) return (-EDGE_PUSH * (value - max + EDGE_MARGIN)) / EDGE_MARGIN
  return 0
}
