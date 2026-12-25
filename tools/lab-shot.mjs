/**
 * Before and after pictures of the look lab.
 *   pnpm lab:before [subject...]    save the pictures to compare against
 *   pnpm lab:compare [subject...]   take them again; exits 1 if any pixel changed
 * Options: --view side,angle  --look inky-cinematic,tropical-clear
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'
import { createServer } from 'vite'
import { gpuName, openPage } from './lib/browser.mjs'

const root = path.resolve(import.meta.dirname, '..')
const outDir = path.join(root, 'lab-shots')
/** Pictures taken at the same time. */
const PAGES = 4
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { view: { type: 'string', default: 'angle' }, look: { type: 'string' } },
})
const [command, ...wanted] = positionals
if (command !== 'before' && command !== 'compare') {
  console.error(
    'Usage: node tools/lab-shot.mjs before|compare [subject...] [--view a,b] [--look a,b]'
  )
  process.exit(2)
}

/** Every name must exist: the lab page would replace a typo with its default subject. */
function choose(kind, names, known) {
  const unknown = names.filter((name) => !known.includes(name))
  if (unknown.length === 0) return names
  throw new Error(`Unknown ${kind}: ${unknown.join(', ')}. Choose from: ${known.join(', ')}`)
}

async function compare(name, after) {
  const before = await readFile(path.join(outDir, 'before', `${name}.png`)).catch(() => null)
  if (!before) return { changed: true, note: 'no before picture; run pnpm lab:before first' }
  const a = PNG.sync.read(before)
  const b = PNG.sync.read(after)
  if (a.width !== b.width || a.height !== b.height) return { changed: true, note: 'size changed' }
  const diff = new PNG({ width: a.width, height: a.height })
  const pixels = pixelmatch(a.data, b.data, diff.data, a.width, a.height, {
    threshold: 0,
    includeAA: true,
  })
  if (pixels === 0) return { changed: false, note: 'same' }
  const file = path.join(outDir, 'diff', `${name}.png`)
  await writeFile(file, PNG.sync.write(diff))
  const share = ((pixels / (a.width * a.height)) * 100).toFixed(2)
  return {
    changed: true,
    note: `${pixels} pixels changed (${share}%), see ${path.relative(root, file)}`,
  }
}

const server = await createServer({
  root,
  logLevel: 'error',
  server: { port: 0, open: false, hmr: false, watch: null },
})
let browser
let failed = false
try {
  const { SUBJECTS, VIEWS } = await server.ssrLoadModule('/src/lab/subjects.ts')
  const { LOOK_PRESETS } = await server.ssrLoadModule('/src/rendering/lookPresets.ts')
  const subjects = choose(
    'subject',
    wanted.length ? wanted : Object.keys(SUBJECTS),
    Object.keys(SUBJECTS)
  )
  const views = choose('view', values.view.split(','), Object.keys(VIEWS))
  const looks = choose(
    'look',
    (values.look ?? 'inky-cinematic').split(','),
    Object.keys(LOOK_PRESETS)
  )

  await server.listen()
  const base = `http://localhost:${server.httpServer.address().port}`
  const opened = await openPage(base, { viewport: { width: 960, height: 600 } })
  browser = opened.browser
  for (const folder of ['before', 'after', 'diff']) {
    await mkdir(path.join(outDir, folder), { recursive: true })
  }

  const shots = subjects.flatMap((subject) =>
    views.flatMap((view) => looks.map((look) => ({ subject, view, look })))
  )
  const takeShots = async ({ page, errors }) => {
    for (let shot = shots.shift(); shot; shot = shots.shift()) {
      const name = Object.values(shot).join('-')
      errors.length = 0
      await page.goto(`${base}/?${new URLSearchParams({ mode: 'lab', still: '1', ...shot })}`)
      await page.waitForSelector('html[data-lab="ready"], .init-error', {
        state: 'attached',
        timeout: 60_000,
      })
      if (await page.locator('.init-error').count()) {
        throw new Error(`${name}: ${errors.join('; ') || 'the lab did not start'}`)
      }
      const picture = await page.locator('#ocean-canvas').screenshot()
      const folder = command === 'before' ? 'before' : 'after'
      await writeFile(path.join(outDir, folder, `${name}.png`), picture)
      if (command === 'before') {
        console.log(`${name}: saved`)
        continue
      }
      const result = await compare(name, picture)
      failed ||= result.changed
      console.log(`${name}: ${result.note}`)
    }
  }
  const pages = [opened]
  while (pages.length < PAGES) pages.push(await opened.another())
  await Promise.all(pages.map(takeShots))
  console.log(`GPU: ${(await gpuName(opened.page)).name}`)
} catch (error) {
  console.error(error.message)
  failed = true
} finally {
  await browser?.close()
  await server.close()
}
process.exit(failed ? 1 : 0)
