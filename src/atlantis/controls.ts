import type { SwimInput } from './harness'

const LOOK_RADIANS_PER_PIXEL = 0.002

type HeldKey = 'forward' | 'back' | 'left' | 'right' | 'up' | 'down' | 'sprint'

const HELD: Record<string, HeldKey> = {
  KeyW: 'forward',
  KeyS: 'back',
  KeyA: 'left',
  KeyD: 'right',
  KeyE: 'up',
  KeyQ: 'down',
  ShiftLeft: 'sprint',
  ShiftRight: 'sprint',
}

export interface KeyActions {
  shot(key: number): void
  toggleHud(): void
  /** Dev build only: F plays the flythrough, B runs the benchmark. */
  flythrough?: () => void
  benchmark?: () => void
}

/** Keyboard and pointer-lock mouse look. Escape releases the pointer natively. */
export function attachDesktopControls(
  canvas: HTMLCanvasElement,
  input: SwimInput,
  actions: KeyActions
): void {
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const held = HELD[e.code]
    if (held) input[held] = true
    if (e.repeat) return
    if (/^Digit[1-6]$/.test(e.code)) actions.shot(Number(e.code.slice(5)))
    else if (e.code === 'KeyH') actions.toggleHud()
    else if (e.code === 'KeyF') actions.flythrough?.()
    else if (e.code === 'KeyB') actions.benchmark?.()
  })
  window.addEventListener('keyup', (e) => {
    const held = HELD[e.code]
    if (held) input[held] = false
  })
  // A key released while the window is not focused never sends keyup.
  window.addEventListener('blur', () => {
    for (const held of Object.values(HELD)) input[held] = false
  })
  canvas.addEventListener('click', () => {
    // Refused without a fresh gesture or on touch-only devices; either is fine to ignore.
    void Promise.resolve(canvas.requestPointerLock?.()).catch(() => {})
  })
  window.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement !== canvas) return
    input.turn += e.movementX * LOOK_RADIANS_PER_PIXEL
    input.tilt += e.movementY * LOOK_RADIANS_PER_PIXEL
  })
}
