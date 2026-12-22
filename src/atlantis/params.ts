import { DEFAULT_SEED } from './constants'
import type { Tier } from './tier'

export interface AtlantisParams {
  seed: number
  tier: Tier | 'auto'
  shot: number | null
  dev: boolean
}

const MAX_SEED = 0xffffffff

/**
 * Reads the mode's URL parameters. All values are untrusted: anything that is not exactly the
 * expected digits falls back to the default.
 */
export function parseParams(search: string): AtlantisParams {
  const query = new URLSearchParams(search)
  const seedText = query.get('seed') ?? ''
  const seed = /^\d{1,10}$/.test(seedText) ? Number(seedText) : DEFAULT_SEED
  const tierText = query.get('tier') ?? ''
  const shotText = query.get('shot') ?? ''
  return {
    seed: seed <= MAX_SEED ? seed : DEFAULT_SEED,
    tier: /^[0-3]$/.test(tierText) ? (Number(tierText) as Tier) : 'auto',
    shot: /^[1-6]$/.test(shotText) ? Number(shotText) : null,
    dev: query.get('dev') === '1',
  }
}
