import { isUiTarget } from '../rendering/CameraController'

/** Pointer travel, in CSS pixels, above which a press is a look-around drag and not a tap. */
const MOUSE_SLOP = 5
const TOUCH_SLOP = 12
/** A finger resting longer than this is not a tap. */
const TOUCH_TAP_MS = 400

/**
 * Calls back for a click or one-finger tap on the water. The camera cancels touchstart, so
 * the browser sends no click after a touch and the two never fire together.
 */
export function onWaterTap(callback: (x: number, y: number) => void): () => void {
  let press: { x: number; y: number; time: number } | null = null

  const mouseDown = (e: MouseEvent): void => {
    press = e.button === 0 && !isUiTarget(e.target) ? { x: e.clientX, y: e.clientY, time: 0 } : null
  }
  const mouseUp = (e: MouseEvent): void => {
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) <= MOUSE_SLOP) {
      callback(e.clientX, e.clientY)
    }
    press = null
  }
  const touchStart = (e: TouchEvent): void => {
    const t = e.touches[0]
    press =
      e.touches.length === 1 && !isUiTarget(e.target)
        ? { x: t.clientX, y: t.clientY, time: performance.now() }
        : null
  }
  const touchEnd = (e: TouchEvent): void => {
    const t = e.changedTouches[0]
    if (
      press &&
      performance.now() - press.time <= TOUCH_TAP_MS &&
      Math.hypot(t.clientX - press.x, t.clientY - press.y) <= TOUCH_SLOP
    ) {
      callback(t.clientX, t.clientY)
    }
    press = null
  }
  const cancel = (): void => {
    press = null
  }

  window.addEventListener('mousedown', mouseDown)
  window.addEventListener('mouseup', mouseUp)
  window.addEventListener('touchstart', touchStart)
  window.addEventListener('touchend', touchEnd)
  window.addEventListener('touchcancel', cancel)
  return () => {
    window.removeEventListener('mousedown', mouseDown)
    window.removeEventListener('mouseup', mouseUp)
    window.removeEventListener('touchstart', touchStart)
    window.removeEventListener('touchend', touchEnd)
    window.removeEventListener('touchcancel', cancel)
  }
}
