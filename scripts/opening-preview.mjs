// Sample the production opening CSS against the live first 3D frame.
// Only the preview browser pauses animations. The app has no capture mode.
import { chromium } from 'playwright-core'
import sharp from 'sharp'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
const width = 1120,
  height = 630
const frameMs = 40,
  leave = 2000
const dir = '.qa'
const target = dir + '/00-开屏动画.webp'
await mkdir(dir, { recursive: true })
const browser = await chromium.launch({
  channel: 'msedge',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--disable-extensions'],
})
const frames = []
try {
  const p = await browser.newPage({ viewport: { width, height }, reducedMotion: 'no-preference' })
  await p.addInitScript(() => {
    document.addEventListener('animationstart', (e) => {
      if (!e.animationName.startsWith('flight')) return
      const el = document.getElementById('splash')
      for (const a of el.getAnimations({ subtree: true })) if (a instanceof CSSAnimation) a.pause()
    })
  })
  await p.goto('http://127.0.0.1:1420/', { waitUntil: 'domcontentloaded', timeout: 45000 })
  await p.waitForFunction(
    () =>
      document.querySelectorAll('#labels button').length === 6 &&
      document
        .querySelector('#splash')
        ?.getAnimations({ subtree: true })
        .some((a) => a.playState === 'paused'),
    null,
    { timeout: 30000 },
  )
  for (let t = 0; t <= leave + 520; t += frameMs) {
    await p.evaluate(
      ([time, leave]) => {
        const splash = document.getElementById('splash')
        if (time >= leave && !splash.classList.contains('ready')) {
          splash.classList.add('ready')
        }
        for (const a of document.getAnimations()) {
          a.pause()
          if (a instanceof CSSTransition) a.currentTime = Math.max(0, time - leave)
          else a.currentTime = Math.min(time, leave - 20)
        }
      },
      [t, leave],
    )
    const img = await p.screenshot({ type: 'png', animations: 'allow', timeout: 45000 })
    if (t === 1280)
      await sharp(img)
        .jpeg({ quality: 96, chromaSubsampling: '4:4:4' })
        .toFile(dir + '/00-开屏.jpg')
    frames.push(await sharp(img).removeAlpha().raw().toBuffer())
  }
} finally {
  await browser.close()
}
const delay = frames.map((_, i) => (i === frames.length - 1 ? 1530 : frameMs))
await sharp(Buffer.concat(frames), {
  raw: { width, height: height * frames.length, pageHeight: height, channels: 3 },
})
  .webp({ loop: 0, delay, quality: 86, effort: 4, smartSubsample: true })
  .toFile(target)
const out = await sharp(target, { animated: true }).metadata()
assert.equal(out.pageHeight, height)
assert.ok(out.pages > 50)
console.log(target, 'frames', out.pages, 'size', out.width, out.pageHeight)
