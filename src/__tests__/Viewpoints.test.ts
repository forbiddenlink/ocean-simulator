import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { CameraController, clampToSwimVolume } from '../rendering/CameraController'
import { pushOutOfHeroRocks } from '../rendering/heroReefLayout'
import { VIEWPOINTS, type Viewpoint } from '../rendering/viewpoints'

const facing = (camera: THREE.Camera) => camera.getWorldDirection(new THREE.Vector3())
const heading = ({ pos, look }: Viewpoint) =>
  new THREE.Vector3(...look).sub(new THREE.Vector3(...pos)).normalize()

function controllerAt(view: Viewpoint) {
  const camera = new THREE.PerspectiveCamera()
  const controller = new CameraController(camera, { attachInput: false })
  controller.jumpTo(view)
  return { camera, controller }
}

describe('viewpoints', () => {
  it('keeps every view inside the swimmable water', () => {
    for (const { pos } of VIEWPOINTS) {
      const p = new THREE.Vector3(...pos)
      clampToSwimVolume(p)
      expect(pushOutOfHeroRocks(p, 0.8)).toBe(false)
      expect(p.distanceTo(new THREE.Vector3(...pos))).toBeLessThan(0.5)
    }
  })

  it('holds the pose after a jump, looking up or down', () => {
    for (const view of VIEWPOINTS) {
      const { camera, controller } = controllerAt(view)
      controller.update(1 / 60)
      expect(facing(camera).angleTo(heading(view))).toBeLessThan(0.01)
    }
  })

  it('glides between any two views without entering rock, then holds the pose', () => {
    for (const from of VIEWPOINTS) {
      for (const to of VIEWPOINTS) {
        if (from === to) continue
        const { camera, controller } = controllerAt(from)
        controller.glideTo(to)
        let frames = 0
        while (controller.isCinematic()) {
          controller.update(1 / 60)
          expect(pushOutOfHeroRocks(camera.position.clone(), 0)).toBe(false)
          expect(++frames).toBeLessThan(600)
        }
        controller.update(1 / 60)
        expect(camera.position.distanceTo(new THREE.Vector3(...to.pos))).toBeLessThan(0.01)
        expect(facing(camera).angleTo(heading(to))).toBeLessThan(0.01)
      }
    }
  })
})
