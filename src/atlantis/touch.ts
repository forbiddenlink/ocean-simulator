import type { SwimInput } from './harness'

/** Finger travel, in CSS pixels, for full swim speed. */
const STICK_RADIUS = 60
const STICK_DEADZONE = 0.15
const LOOK_RADIANS_PER_PIXEL = 0.004

const axis = (pixels: number): number => {
  const value = Math.max(-1, Math.min(1, pixels / STICK_RADIUS))
  return Math.abs(value) < STICK_DEADZONE ? 0 : value
}

/**
 * Left half of the screen is a floating stick, right half drags to look. Listeners are passive
 * (touch-action: none on the page stops scrolling and zooming) and allocate nothing.
 */
export function attachTouchLook(canvas: HTMLCanvasElement, input: SwimInput): void {
  let stickId: number | null = null
  let stickX = 0
  let stickY = 0
  let lookId: number | null = null
  let lookX = 0
  let lookY = 0

  const start = (e: TouchEvent) => {
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i]
      if (t.clientX < window.innerWidth / 2) {
        if (stickId !== null) continue
        stickId = t.identifier
        stickX = t.clientX
        stickY = t.clientY
      } else if (lookId === null) {
        lookId = t.identifier
        lookX = t.clientX
        lookY = t.clientY
      }
    }
  }
  const move = (e: TouchEvent) => {
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i]
      if (t.identifier === stickId) {
        input.stickStrafe = axis(t.clientX - stickX)
        input.stickForward = axis(stickY - t.clientY)
      } else if (t.identifier === lookId) {
        input.turn += (t.clientX - lookX) * LOOK_RADIANS_PER_PIXEL
        input.tilt += (t.clientY - lookY) * LOOK_RADIANS_PER_PIXEL
        lookX = t.clientX
        lookY = t.clientY
      }
    }
  }
  const end = (e: TouchEvent) => {
    for (let i = 0; i < e.changedTouches.length; i++) {
      const id = e.changedTouches[i].identifier
      if (id === stickId) {
        stickId = null
        input.stickForward = 0
        input.stickStrafe = 0
      } else if (id === lookId) {
        lookId = null
      }
    }
  }

  const passive = { passive: true }
  canvas.addEventListener('touchstart', start, passive)
  canvas.addEventListener('touchmove', move, passive)
  canvas.addEventListener('touchend', end, passive)
  canvas.addEventListener('touchcancel', end, passive)
  // iOS Safari pinch-zooms despite touch-action unless its gesture event is cancelled.
  document.addEventListener('gesturestart', (e) => e.preventDefault())
}
