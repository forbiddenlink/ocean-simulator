#!/usr/bin/env node
// Fixed-camera capture and fly-through timing for a 3D scene that exposes window.__worldKit.
// Copy into the project's tools/ folder. Needs `playwright` as a dev dependency.
//   node world-kit.mjs capture --url URL --shots review-shots.json [--out out/shots] [--headed]
//   node world-kit.mjs bench   --url URL [--shots review-shots.json] [--hz 60] [--p99 1.1] [--max-late 0.5] [--headed]
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

export function normaliseShots(data) {
  if (!Array.isArray(data.shots) || data.shots.length === 0) throw new Error('shots file needs a non-empty "shots" array');
  const vec = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
  const shots = data.shots.map((s) => {
    const fov = s.fov ?? data.fovDegrees;
    if (!/^[\w-]+$/.test(s.id ?? '') || !vec(s.position) || !vec(s.lookAt) || !Number.isFinite(fov)) {
      throw new Error(`shot "${s.id ?? '?'}" needs id (letters, digits, - or _), position[3], lookAt[3] and fov (or a top-level fovDegrees)`);
    }
    return { id: s.id, position: s.position, lookAt: s.lookAt, fov };
  });
  return { seed: data.seed, viewport: data.viewport ?? { width: 1280, height: 720 }, settleMs: data.settleMs ?? 1500, hide: data.hide ?? [], shots };
}

/** Budgets are ratios of the refresh interval: rAF deltas can never go below it, so a flat ms budget fails a perfect run. */
export function judge(times, { hz, p99Ratio, maxLatePct }) {
  if (times.length === 0) throw new Error('frameTimes was empty after playFlythrough()');
  const interval = 1000 / hz;
  const sorted = [...times].sort((a, b) => a - b);
  const pct = (p) => sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
  const late = times.filter((t) => t > interval * 1.5).length;
  const s = { frames: times.length, p50: pct(50), p95: pct(95), p99: pct(99), worst: sorted.at(-1), late, latePct: (100 * late) / times.length };
  const fails = [];
  if (s.p99 > interval * p99Ratio) fails.push(`p99 ${s.p99.toFixed(2)} ms > ${(interval * p99Ratio).toFixed(2)} ms`);
  if (s.latePct > maxLatePct) fails.push(`${s.latePct.toFixed(2)}% late frames > ${maxLatePct}%`);
  return { ...s, fails };
}

async function open(url, cfg, headed) {
  const { chromium } = await import('playwright');
  const target = new URL(url);
  if (cfg.seed !== undefined && !target.searchParams.has('seed')) target.searchParams.set('seed', String(cfg.seed));
  const browser = await chromium.launch({ headless: !headed, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] });
  try {
    const page = await browser.newPage({ viewport: cfg.viewport });
    page.on('pageerror', (e) => console.error(`[page error] ${e.message}`));
    await page.goto(target.href, { waitUntil: 'load', timeout: 60_000 });
    await page.waitForFunction(() => !!window.__worldKit, undefined, { timeout: 60_000 });
    await page.evaluate(() => window.__worldKit.ready);
    const gpu = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const ext = gl?.getExtension('WEBGL_debug_renderer_info');
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown';
    });
    console.log(`gpu: ${gpu}`);
    if (/swiftshader|llvmpipe|software/i.test(gpu)) console.error('warning: software renderer, timings prove nothing');
    if (cfg.hide.length) await page.addStyleTag({ content: `${cfg.hide.join(',')}{visibility:hidden!important}` });
    return { browser, page };
  } catch (e) {
    await browser.close();
    throw e;
  }
}

async function main() {
  const { values: v, positionals: [cmd] } = parseArgs({
    allowPositionals: true,
    options: {
      url: { type: 'string' }, shots: { type: 'string' }, out: { type: 'string', default: 'out/shots' },
      headed: { type: 'boolean', default: false }, hz: { type: 'string', default: '60' },
      p99: { type: 'string', default: '1.1' }, 'max-late': { type: 'string', default: '0.5' },
    },
  });
  if (!['capture', 'bench'].includes(cmd) || !v.url || (cmd === 'capture' && !v.shots)) {
    throw new Error('usage: world-kit.mjs capture|bench --url URL --shots FILE (see the file header)');
  }
  const budget = { hz: Number(v.hz), p99Ratio: Number(v.p99), maxLatePct: Number(v['max-late']) };
  if (Object.values(budget).some((n) => !Number.isFinite(n)) || budget.hz <= 0) throw new Error('--hz, --p99 and --max-late must be numbers');
  const cfg = v.shots
    ? normaliseShots(JSON.parse(await readFile(v.shots, 'utf8')))
    : { viewport: { width: 1280, height: 720 }, hide: [] };
  const { browser, page } = await open(v.url, cfg, v.headed);
  try {
    if (cmd === 'capture') {
      await mkdir(v.out, { recursive: true });
      for (const { id, ...camera } of cfg.shots) {
        await page.evaluate((c) => window.__worldKit.setCamera(c), camera);
        await page.waitForTimeout(cfg.settleMs);
        await page.screenshot({ path: join(v.out, `${id}.png`) });
        console.log(`captured ${id}`);
      }
      return 0;
    }
    const times = await page.evaluate(async () => {
      await window.__worldKit.playFlythrough();
      return Array.from(window.__worldKit.frameTimes);
    });
    const r = judge(times, budget);
    console.log(`frames ${r.frames}  p50 ${r.p50.toFixed(2)}  p95 ${r.p95.toFixed(2)}  p99 ${r.p99.toFixed(2)}  worst ${r.worst.toFixed(2)} ms  late ${r.late} (${r.latePct.toFixed(2)}%)`);
    console.log(r.fails.length ? `OVER BUDGET: ${r.fails.join('; ')}` : 'within budget');
    return r.fails.length ? 1 : 0;
  } finally {
    await browser.close();
  }
}

if (import.meta.main ?? process.argv[1]?.endsWith('world-kit.mjs')) {
  main().then((code) => process.exit(code), (e) => { console.error(`error: ${e.message}`); process.exit(2); });
}
