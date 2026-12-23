import { entityExists, query } from 'bitecs'
import * as THREE from 'three'
import { CreatureType, Size } from '../components/Biology'
import { Position, Scale } from '../components/Transform'
import type { OceanWorld } from '../core/World'
import { type CreatureFact, creatureFact, EXTRA_LIFE_FACTS } from './creatureFacts'
import { PICK_RANGE, type PickTarget, pickCreature } from './pickCreature'

/** Body length in metres at scale 1 for the types drawn from a fixed-length model. */
const MODEL_LENGTH: Readonly<Record<number, number>> = { 1: 2, 2: 1.5, 4: 2.2, 5: 1.15, 9: 5 }
/** Share of the body length used as the click radius: bodies are longer than they are tall. */
const RADIUS_SHARE = 0.4
/** The card closes once its animal is this far away, or out of view for this long. */
const LOSE_RANGE = PICK_RANGE * 1.6
const LOSE_VIEW_MS = 8000

interface Target extends PickTarget {
  fact: CreatureFact
  /** Entity, or the reef animal and the centre of its body relative to it. */
  eid?: number
  object?: THREE.Object3D
  offset?: THREE.Vector3
}

/** Where to draw the marker, in CSS pixels. */
export interface Marker {
  x: number
  y: number
  size: number
}

export interface CreatureCardView {
  showCreature(fact: CreatureFact): void
  hideCreature(): void
  placeMarker(marker: Marker | null): void
}

const ray = new THREE.Vector3()
const projected = new THREE.Vector3()
const box = new THREE.Box3()
const size = new THREE.Vector3()

/** Lets the visitor click an animal to read about it, and follows that animal while they do. */
export class CreatureGuide {
  private selected: Target | null = null
  private lastSeenMs = 0

  private readonly world: OceanWorld
  private readonly camera: THREE.PerspectiveCamera
  private readonly reefAnimals: () => readonly THREE.Object3D[]
  private readonly view: CreatureCardView

  constructor(
    world: OceanWorld,
    camera: THREE.PerspectiveCamera,
    reefAnimals: () => readonly THREE.Object3D[],
    view: CreatureCardView
  ) {
    this.world = world
    this.camera = camera
    this.reefAnimals = reefAnimals
    this.view = view
  }

  /** Select the animal at a screen point, or clear the selection when there is none. */
  select(x: number, y: number): void {
    ray
      .set((x / window.innerWidth) * 2 - 1, 1 - (y / window.innerHeight) * 2, 0.5)
      .unproject(this.camera)
      .sub(this.camera.position)
      .normalize()
    const hit = pickCreature(this.camera.position, ray, this.targets())
    if (!hit) {
      this.clear()
      return
    }
    this.selected = hit
    this.lastSeenMs = performance.now()
    this.view.showCreature(hit.fact)
  }

  /** Move the marker with the animal. Call once a frame, after the camera has moved. */
  update(): void {
    const target = this.selected
    if (!target) return
    const alive = this.locate(target)
    projected.set(target.x, target.y, target.z)
    const distance = projected.distanceTo(this.camera.position)
    if (!alive || distance > LOSE_RANGE) {
      this.clear()
      return
    }

    projected.project(this.camera)
    const inView = projected.z < 1 && Math.abs(projected.x) < 1 && Math.abs(projected.y) < 1
    const now = performance.now()
    if (inView) this.lastSeenMs = now
    else if (now - this.lastSeenMs > LOSE_VIEW_MS) {
      this.clear()
      return
    }

    const pixelsPerMetre = (window.innerHeight / 2) * this.camera.projectionMatrix.elements[5]
    this.view.placeMarker(
      inView
        ? {
            x: ((projected.x + 1) / 2) * window.innerWidth,
            y: ((1 - projected.y) / 2) * window.innerHeight,
            size: THREE.MathUtils.clamp((target.radius * 2.4 * pixelsPerMetre) / distance, 32, 240),
          }
        : null
    )
  }

  private clear(): void {
    if (!this.selected) return
    this.selected = null
    this.view.hideCreature()
  }

  /** Refresh a target's position. False once the animal is gone. */
  private locate(target: Target): boolean {
    if (target.eid !== undefined) {
      if (!entityExists(this.world, target.eid)) return false
      target.x = Position.x[target.eid]
      target.y = Position.y[target.eid]
      target.z = Position.z[target.eid]
      return true
    }
    if (!target.object?.visible || !target.offset) return false
    target.x = target.object.position.x + target.offset.x
    target.y = target.object.position.y + target.offset.y
    target.z = target.object.position.z + target.offset.z
    return true
  }

  private *targets(): Generator<Target> {
    for (const eid of query(this.world, [Position, CreatureType, Size])) {
      const type = CreatureType.type[eid]
      const fact = creatureFact(type, CreatureType.variant[eid] ?? 0)
      if (!fact) continue
      const model = MODEL_LENGTH[type]
      const length = model ? model * Scale.x[eid] : Size.length[eid]
      yield {
        x: Position.x[eid],
        y: Position.y[eid],
        z: Position.z[eid],
        radius: length * RADIUS_SHARE,
        fact,
        eid,
      }
    }
    for (const object of this.reefAnimals()) {
      const fact = EXTRA_LIFE_FACTS[object.userData.kind as string]
      if (!fact || !object.visible) continue
      if (object.position.distanceTo(this.camera.position) > PICK_RANGE + 2) continue
      box.setFromObject(object)
      if (box.isEmpty()) continue
      const centre = box.getCenter(new THREE.Vector3())
      box.getSize(size)
      yield {
        x: centre.x,
        y: centre.y,
        z: centre.z,
        radius: Math.max(size.x, size.y, size.z) * RADIUS_SHARE,
        fact,
        object,
        offset: centre.sub(object.position),
      }
    }
  }
}
