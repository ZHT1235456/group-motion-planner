// Capture actual composited frames, including the movement of the triangles
// during synchronous WebGL setup. This never pauses or seeks the opening.
import { chromium } from 'playwright-core'
import sharp from 'sharp'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { observeOpening, checkOpening } from './opening-probe.mjs'

const width = 1120,
  height = 630
const dir = process.env.PREVIEW_DIR || '.qa'
const target = dir + '/00-开屏动画.webp'
await mkdir(dir, { recursive: true })
const browser = await chromium.launch({
  channel: 'msedge',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--disable-extensions'],
})
let captures = []
try {
  // A preview should respect the host preference by default. Null asks
  // Playwright to stop emulating this media feature.
  const reducedMotion = process.env.PREVIEW_MOTION || null
  assert.ok(reducedMotion === null || ['reduce', 'no-preference'].includes(reducedMotion))
  const p = await browser.newPage({ viewport: { width, height }, reducedMotion })
  await p.addInitScript(observeOpening)
  const cdp = await p.context().newCDPSession(p)
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
    const at = Math.round(1000 * metadata.timestamp)
    if (captures.length === 0 || at - captures.at(-1).at >= 33)
      captures.push({ at, image: Buffer.from(data, 'base64') })
  })
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 95, maxWidth: width, maxHeight: height })
  await p.goto(process.env.STUDIO_URL || 'http://127.0.0.1:1420/', {
    waitUntil: 'domcontentloaded',
    timeout: 45000,
  })
  await p.waitForFunction(() => window.introCheck?.gone, null, { timeout: 60000 })
  await cdp.send('Page.stopScreencast')
  const { log, origin } = await p.evaluate(() => ({ log: window.introCheck, origin: performance.timeOrigin }))
  checkOpening(log, 'preview')
  console.log('Recorded with reduced motion:', log.reduced)
  const end = Math.round(origin + log.gone)
  captures = captures.filter(({ at }) => at > origin && at < end - 20)
  captures.push({ at: end, image: await p.screenshot({ animations: 'allow', timeout: 45000 }) })
} finally {
  await browser.close()
}
assert.ok(captures.length >= 30, 'Too few frames to show both legs')
// Bound the size of the uncompressed strip on slow renderer starts.
const stride = Math.ceil(captures.length / 125)
const selected = captures.filter((_, i) => i % stride === 0 || i === captures.length - 1)
const delay = selected.map(({ at }, i) => (i === selected.length - 1 ? 360 : selected[i + 1].at - at))
const frames = []
for (const { image } of selected)
  frames.push(await sharp(image).resize(width, height).removeAlpha().raw().toBuffer())
await sharp(selected[Math.floor(selected.length / 2)].image)
  .jpeg({ quality: 96, chromaSubsampling: '4:4:4' })
  .toFile(dir + '/00-开屏.jpg')
await sharp(Buffer.concat(frames), {
  raw: { width, height: height * frames.length, pageHeight: height, channels: 3 },
})
  .webp({ loop: 0, delay, quality: 86, effort: 4, smartSubsample: true })
  .toFile(target)
const out = await sharp(target, { animated: true }).metadata()
assert.equal(out.pageHeight, height)
assert.ok(out.pages > 20)
console.log(target, 'frames', out.pages, 'size', out.width, out.pageHeight)
