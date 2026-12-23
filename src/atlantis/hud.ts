import type { SwimInput } from './harness'

const STYLES = `
html, body { overscroll-behavior: none; touch-action: none; }
.atl-ui { position: fixed; inset: 0; z-index: 1000; pointer-events: none; color: #e6f6ff;
  font: 13px/1.5 system-ui, sans-serif; user-select: none; -webkit-user-select: none; }
.atl-ui[hidden] { display: none; }
.atl-ui div { position: absolute; }
.atl-hint { left: 50%; bottom: max(12px, env(safe-area-inset-bottom)); transform: translateX(-50%);
  white-space: nowrap; text-shadow: 0 1px 4px #000; }
.atl-stats { left: 12px; top: 12px; padding: 8px 12px; border-radius: 8px;
  background: rgba(3, 20, 30, 0.75); white-space: pre; font-family: ui-monospace, monospace; }
.atl-stick { left: 24px; bottom: max(24px, env(safe-area-inset-bottom)); width: 120px; height: 120px;
  border: 2px solid rgba(230, 246, 255, 0.35); border-radius: 50%; }
.atl-buttons { right: 16px; bottom: max(24px, env(safe-area-inset-bottom)); display: flex;
  flex-direction: column; gap: 12px; }
.atl-buttons button { width: 64px; height: 56px; border-radius: 14px; pointer-events: auto;
  touch-action: none; border: 1px solid rgba(230, 246, 255, 0.4); background: rgba(3, 20, 30, 0.6);
  color: inherit; font: inherit; -webkit-touch-callout: none; }
`

export interface Hud {
  toggle(): void
  /** Text for the dev stats panel; ignored outside ?dev=1. */
  setStats(text: string): void
}

function add<K extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement,
  tag: K,
  className: string,
  text = ''
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  element.className = className
  element.textContent = text
  parent.appendChild(element)
  return element
}

function holdButton(parent: HTMLElement, label: string, set: (held: boolean) => void): void {
  const button = add(parent, 'button', '', label)
  button.type = 'button'
  const passive = { passive: true }
  button.addEventListener('touchstart', () => set(true), passive)
  button.addEventListener('touchend', () => set(false), passive)
  button.addEventListener('touchcancel', () => set(false), passive)
}

export function createHud(options: {
  input: SwimInput
  touch: boolean
  dev: boolean
  cycleQuality: () => void
}): Hud {
  const style = document.createElement('style')
  style.textContent = STYLES
  document.head.appendChild(style)
  const root = add(document.body, 'div', 'atl-ui')
  const stats = options.dev ? add(root, 'div', 'atl-stats') : null

  if (options.touch) {
    add(root, 'div', 'atl-stick')
    const buttons = add(root, 'div', 'atl-buttons')
    holdButton(buttons, 'Rise', (held) => {
      options.input.touchUp = held
    })
    holdButton(buttons, 'Dive', (held) => {
      options.input.touchDown = held
    })
    const quality = add(buttons, 'button', '', 'Quality')
    quality.type = 'button'
    quality.addEventListener('click', options.cycleQuality)
  } else {
    add(
      root,
      'div',
      'atl-hint',
      'Click to look. WASD swim, E and Q rise and dive, Shift sprint, 1 to 6 views, H hide.'
    )
  }

  return {
    toggle: () => {
      root.hidden = !root.hidden
    },
    setStats: (text) => {
      if (stats) stats.textContent = text
    },
  }
}
