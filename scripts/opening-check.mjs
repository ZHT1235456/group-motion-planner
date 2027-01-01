// Real-time pass and reduced-motion pass, then a cold start with delayed
// surface loading. No artificial clock is used by the app or this check.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import sharp from 'sharp'
import { mkdir } from 'node:fs/promises'
import { observeOpening, checkOpening } from './opening-probe.mjs'

// A DOM probe cannot sample a busy main thread. Observe the compositor
// output for one synchronous stall in the test page, excluding the title and
// the central mark so their fades cannot count as a moving triangle.
async function observeBusyFrames(page) {
  const frames = []
  const cdp = await page.context().newCDPSession(page)
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
    frames.push({ at: 1000 * metadata.timestamp, data })
  })
  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 92,
    maxWidth: 640,
    maxHeight: 360,
  })
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      if (!document.querySelector('#splash.titled')) return
      observer.disconnect()
      const start = performance.now()
      while (performance.now() - start < 1100) {
        // Simulate blocking shader compilation. Keep worker and compositor clocks real.
      }
      window.busyInterval = [performance.timeOrigin + start, performance.timeOrigin + performance.now()]
    })
    observer.observe(document, { subtree: true, attributes: true, attributeFilter: ['class'] })
  })
  return async () => {
    await cdp.send('Page.stopScreencast')
    const [start, end] = await page.evaluate(() => window.busyInterval)
    const flight = []
    for (const { at, data } of frames) {
      if (at < start - 450 || at > end - 35) continue
      const pixels = await sharp(Buffer.from(data, 'base64')).resize(640, 360).greyscale().raw().toBuffer()
      const marks = [[], [], []]
      for (let i = 0; i < pixels.length; i++) {
        if (pixels[i] < 190) continue
        const x = (i % 640) / 640,
          y = Math.floor(i / 640) / 360
        if (y < 0.25 && x > 0.35 && x < 0.69) marks[0].push(y)
        if (y >= 0.25 && y < 0.7) {
          if (x < 0.407) marks[1].push(x)
          if (x > 0.593) marks[2].push(1 - x)
        }
      }
      if (marks.every((a) => a.length >= 65)) {
        const positions = marks.map((a) => a.reduce((sum, x) => sum + x, 0) / a.length)
        flight.push({ at, positions })
      }
    }
    await cdp.detach()
    const moving = flight.filter((f) => f.at >= start + 20)
    assert.ok(moving.length >= 3, 'Missing compositor frames during synchronous setup')
    for (let i = 0; i < 3; i++)
      assert.ok(
        moving.at(-1).positions[i] - moving[0].positions[i] > 0.03,
        'Frozen piece ' + i + ' during synchronous setup',
      )
    console.log('PASS moving triangles while main thread is busy, composited frames', moving.length)
    return flight
  }
}
await mkdir('.qa', { recursive: true })
const browser = await chromium.launch({
  channel: 'msedge',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--disable-extensions'],
})
try {
  for (const test of [
    'normal',
    'busy',
    'reduced',
    'reduced-fallback',
    'motion-change',
    'slow',
    'background',
    'exit-resume',
    'fallback',
    'worker-failure',
    'worker-timeout',
  ]) {
    const reduce = test === 'reduced' || test === 'reduced-fallback'
    const noWorker = test === 'fallback' || test === 'reduced-fallback'
    const page = await browser.newPage({
      viewport: { width: 1280, height: 720 },
      reducedMotion: reduce ? 'reduce' : 'no-preference',
    })
    const failures = []
    const checkBusy = test === 'busy' ? await observeBusyFrames(page) : null
    page.on('pageerror', (e) => failures.push(e.message))
    if (test === 'slow') {
      await page.route('**/surfaces/asphalt*.jpg', async (route) => {
        await new Promise((r) => setTimeout(r, 2650))
        await route.continue()
      })
    }
    let workerStarted = false
    page.on('worker', () => {
      workerStarted = true
    })
    if (noWorker)
      await page.addInitScript(() => {
        window.Worker = undefined
      })
    if (test === 'worker-failure' || test === 'worker-timeout')
      await page.addInitScript((silent) => {
        // Simulate a host that can transfer a surface but cannot launch the module.
        window.Worker = class extends EventTarget {
          postMessage(message) {
            if (!silent && message.type === 'start')
              setTimeout(() => this.onerror(new ErrorEvent('error')), 100)
          }
          terminate() {}
        }
      }, test === 'worker-timeout')
    await page.addInitScript(observeOpening)
    if (test === 'background' || test === 'exit-resume') {
      // Emulate a window hidden before the first frame, then a second
      // interruption in flight. The animation clock is never manipulated.
      await page.addInitScript((initiallyHidden) => {
        let hidden = initiallyHidden
        Object.defineProperty(document, 'hidden', { get: () => hidden })
        window.setHidden = (value) => {
          hidden = value
          document.dispatchEvent(new Event('visibilitychange'))
        }
      }, test === 'background')
    }
    await page.goto(process.env.STUDIO_URL || 'http://127.0.0.1:1420/', {
      waitUntil: 'domcontentloaded',
      timeout: 45000,
    })
    if (test === 'motion-change') {
      await page.waitForFunction(() =>
        window.introCheck.enter.some((f) => f.high > 18 && f.left > 18 && f.right > 18),
      )
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.waitForFunction(() => window.introCheck.leave.length > 12)
      await page.emulateMedia({ reducedMotion: 'no-preference' })
    }
    if (test === 'background' || test === 'exit-resume') {
      if (test === 'background') {
        await page.waitForTimeout(1000)
        assert.equal(await page.locator('#splash:not(.running)').count(), 1)
        await page.evaluate(() => window.setHidden(false))
        await page.waitForFunction(() => window.introCheck.enter.length >= 3)
      } else {
        await page.waitForFunction(() => window.introCheck.leave.length >= 8)
      }
      await page.evaluate(() => window.setHidden(true))
      const snapshot = () => page.evaluate(() => window.readOpening().trace)
      await page.waitForTimeout(140)
      const stopped = await snapshot()
      await page.waitForTimeout(900)
      assert.equal(await snapshot(), stopped)
      await page.evaluate(() => window.setHidden(false))
    }
    if (test === 'slow') {
      await page.waitForTimeout(2200)
      assert.equal(await page.locator('#splash').count(), 1)
      assert.equal(await page.locator('#splash').evaluate((el) => getComputedStyle(el).opacity), '1')
      await page.screenshot({ path: '.qa/opening-hold.png' })
    }
    await page.waitForFunction(() => window.introCheck.gone && window.studio?.time > 0, null, {
      timeout: 60000,
    })
    const info = await page.evaluate(() => window.introCheck)
    assert.deepEqual(failures, [])
    assert.equal(info.reduced, reduce)
    assert.equal(workerStarted, !noWorker && !['worker-failure', 'worker-timeout'].includes(test))
    checkOpening(info, test, await checkBusy?.())
    if (test === 'slow') {
      assert.ok(info.fade >= 3200)
      const changes = new Set(info.hold.map((f) => f.trace)).size
      assert.ok(changes >= 6, 'Stationary compass during texture load')
      console.log('PASS changing positions on the dial while loading', changes)
    }
    assert.equal(await page.locator('#splash').count(), 0)
    await page.close()
  }
  console.log('PASS all eleven opening scenarios')
} finally {
  await browser.close()
}
