import { LOOK_PRESETS, type LookPresetName } from '../rendering/lookPresets'
import { SUBJECTS, VIEWS } from './subjects'

export interface LabParams {
  subject: string
  view: string
  look: LookPresetName
  seed: number
  /** Run a fixed number of steps and stop, so the same code always draws the same picture. */
  still: boolean
}

const DEFAULT_SEED = 1

/** Reads the lab's URL parameters. All values are untrusted: unknown ones become the default. */
export function parseLabParams(search: string): LabParams {
  const query = new URLSearchParams(search)
  const pick = (key: string, allowed: object, fallback: string): string => {
    const value = query.get(key) ?? ''
    return Object.hasOwn(allowed, value) ? value : fallback
  }
  const seed = query.get('seed') ?? ''
  return {
    subject: pick('subject', SUBJECTS, 'shark'),
    view: pick('view', VIEWS, 'side'),
    look: pick('look', LOOK_PRESETS, 'inky-cinematic') as LookPresetName,
    seed: /^\d{1,9}$/.test(seed) ? Number(seed) : DEFAULT_SEED,
    still: query.get('still') === '1',
  }
}
