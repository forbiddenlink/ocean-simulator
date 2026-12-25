import { describe, expect, it } from 'vitest'
import { parseLabParams } from '../lab/params'
import { SUBJECTS } from '../lab/subjects'

describe('look lab URL parameters', () => {
  it('accepts known values', () => {
    expect(
      parseLabParams('?mode=lab&subject=kelp&view=top&look=tropical-clear&seed=42&still=1')
    ).toEqual({ subject: 'kelp', view: 'top', look: 'tropical-clear', seed: 42, still: true })
  })

  it.each([
    '',
    '?subject=nope&view=nope&look=nope&seed=-1&still=yes',
    '?subject=toString&view=constructor&look=__proto__&seed=1e3',
  ])('uses the defaults for %j', (search) => {
    expect(parseLabParams(search)).toEqual({
      subject: 'shark',
      view: 'side',
      look: 'inky-cinematic',
      seed: 1,
      still: false,
    })
  })
})

describe('look lab subjects', () => {
  it('keeps every camera target between the sand and the surface', () => {
    for (const { target } of Object.values(SUBJECTS)) {
      expect(target[1]).toBeGreaterThan(-32)
      expect(target[1]).toBeLessThan(0)
    }
  })
})
