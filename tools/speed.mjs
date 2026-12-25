/**
 * Frame times of the default ocean scene: the production build, on the opening flythrough.
 *   pnpm speed [--laps 2] [--width 1920] [--height 1080]
 * The frame-rate cap is off, so a frame time is the cost of the frame, not the display refresh.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { build, preview } from 'vite'
import { FrameRecorder } from '../src/atlantis/bench.ts'
import { gpuName, openPage } from './lib/browser.mjs'

const LAP_SECONDS = 15
const WARM_UP_SECONDS = 5
const root = path.resolve(import.meta.dirname, '..')
const { values } = parseArgs({
  options: {
    laps: { type: 'string', default: '2' },
    width: { type: 'string', default: '1920' },
    height: { type: 'string', default: '1080' },
  },
})
const [laps, width, height] = [values.laps, values.width, values.height].map(Number)
if (![laps, width, height].every((n) => Number.isInteger(n) && n > 0) || laps > 4) {
  console.error('--laps must be 1 to 4; --width and --height must be whole numbers above 0')
  process.exit(2)
}

/** Runs in the page: records every frame for a number of seconds. */
function recordFrames(seconds) {
  const { renderer } = window.__sim.renderEngine
  // The post effects draw several passes per frame; count them together.
  renderer.info.autoReset = false
  renderer.info.reset()
  return new Promise((resolve) => {
    const frames = []
    let first = 0
    let last = 0
    const tick = (now) => {
      if (last)
        frames.push([
          now - last,
          (now - first) / 1000,
          renderer.info.render.calls,
          renderer.info.render.triangles,
        ])
      else first = now
      last = now
      renderer.info.reset()
      if (now - first < seconds * 1000) requestAnimationFrame(tick)
      else resolve(frames)
    }
    requestAnimationFrame(tick)
  })
}

function report(label, frames) {
  const recorder = new FrameRecorder()
  for (const frame of frames) recorder.record(...frame)
  const { p50, p95, p99, max, drawCallsPerSecond } = recorder.summary()
  const ms = (n) => `${n.toFixed(1)} ms`
  const late = frames.filter(([time]) => time > 1000 / 60).length
  console.log(
    `${label}: p50 ${ms(p50)}, p95 ${ms(p95)}, p99 ${ms(p99)}, worst ${ms(max)}; ` +
      `${late} of ${frames.length} frames over 16.7 ms; up to ${Math.max(...drawCallsPerSecond)} draw calls`
  )
}

const outDir = await mkdtemp(path.join(os.tmpdir(), 'ocean-speed-'))
let server
let browser
try {
  await build({ root, logLevel: 'error', build: { outDir, emptyOutDir: true, sourcemap: false } })
  server = await preview({
    root,
    logLevel: 'error',
    build: { outDir },
    preview: { port: 0, open: false },
  })
  const base = `http://localhost:${server.httpServer.address().port}`
  const opened = await openPage(base, {
    viewport: { width, height },
    args: ['--disable-gpu-vsync', '--disable-frame-rate-limit'],
  })
  browser = opened.browser
  const { page } = opened
  const gpu = await gpuName(page)
  console.log(`GPU: ${gpu.name}`)
  if (gpu.software) throw new Error('This is software rendering, so the times would mean nothing.')

  await page.goto(base)
  await page.waitForFunction(() => window.__sim, null, { timeout: 60_000 })
  const warmUp = await page.evaluate(recordFrames, WARM_UP_SECONDS)
  await page.waitForLoadState('networkidle')
  await page.waitForSelector('#loading-screen', { state: 'detached' })
  await page.evaluate(() => window.__sim.replayIntro())
  const lap = []
  for (let i = 0; i < laps; i++) {
    lap.push(await page.evaluate(recordFrames, LAP_SECONDS))
    await page.evaluate(() => window.__sim.replayIntro())
  }
  const drawn = await page.locator('#ocean-canvas').evaluate((c) => `${c.width}x${c.height}`)
  console.log(`Window ${width}x${height}, drawn at ${drawn} by the end`)
  report(`Warm-up, first ${WARM_UP_SECONDS} s`, warmUp)
  lap.forEach((frames, i) => {
    report(`Flythrough ${i + 1}`, frames)
  })
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  await browser?.close()
  await server?.close()
  await rm(outDir, { recursive: true, force: true })
}
