import { chromium } from 'playwright'

const SOFTWARE = /swiftshader|llvmpipe|software/i

/** Headless Chromium on the real GPU, with everything outside this machine blocked. */
export async function openPage(baseUrl, { viewport, args = [] }) {
  const browser = await chromium.launch({
    channel: 'chromium',
    args: ['--ignore-gpu-blocklist', '--enable-gpu', ...args],
  })
  const { origin } = new URL(baseUrl)
  const another = async () => {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1 })
    await page.route('**/*', (route) => {
      const { protocol, origin: target } = new URL(route.request().url())
      const local = target === origin || protocol === 'data:' || protocol === 'blob:'
      return local ? route.continue() : route.abort()
    })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    return { page, errors }
  }
  return { browser, another, ...(await another()) }
}

export async function gpuName(page) {
  const name = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')
    const info = gl?.getExtension('WEBGL_debug_renderer_info')
    return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'unknown'
  })
  return { name, software: SOFTWARE.test(name) }
}
