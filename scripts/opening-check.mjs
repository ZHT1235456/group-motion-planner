// Real-time pass and reduced-motion pass, then a cold start with delayed
// surface loading. No artificial clock is used by the app or this check.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { mkdir } from 'node:fs/promises'
await mkdir('.qa', { recursive: true })
const browser = await chromium.launch({
  channel: 'msedge',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--disable-extensions'],
})
try {
  for (const test of ['normal', 'reduced', 'slow']) {
    const reduce = test === 'reduced'
    const page = await browser.newPage({
      viewport: { width: 1280, height: 720 },
      reducedMotion: reduce ? 'reduce' : 'no-preference',
    })
    const failures = []
    page.on('pageerror', (e) => failures.push(e.message))
    if (test === 'slow') {
      await page.route('**/surfaces/asphalt*.jpg', async (route) => {
        await new Promise((r) => setTimeout(r, 2650))
        await route.continue()
      })
    }
    await page.addInitScript(() => {
      window.introCheck = { ended: [], started: [], fade: 0, gone: 0 }
      const c = window.introCheck
      document.addEventListener('animationstart', (e) => {
        if (e.animationName.startsWith('flight')) c.started.push(e.animationName)
      })
      document.addEventListener('animationend', (e) => {
        if (e.animationName.startsWith('flight')) c.ended.push(e.animationName)
      })
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          if (
            record.attributeName === 'class' &&
            record.target.id === 'splash' &&
            record.target.classList.contains('ready')
          ) {
            c.fade = performance.now()
            c.width = document.querySelector('#world').width
            c.labels = document.querySelectorAll('#labels button').length
            c.icon = document.querySelector('.intro-core img')?.naturalWidth
          }
          if ([...record.removedNodes].some((n) => n.id === 'splash')) {
            c.gone = performance.now()
            observer.disconnect()
          }
        }
      })
      observer.observe(document, { attributes: true, childList: true, subtree: true })
    })
    await page.goto('http://127.0.0.1:1420/', { waitUntil: 'domcontentloaded', timeout: 40000 })
    if (test === 'slow') {
      await page.waitForTimeout(2200)
      assert.equal(await page.locator('#splash').count(), 1)
      assert.equal(await page.locator('#splash').evaluate((el) => getComputedStyle(el).opacity), '1')
      await page.screenshot({ path: '.qa/opening-hold.png' })
    }
    await page.waitForFunction(() => window.introCheck.gone && window.studio?.time > 0, null, {
      timeout: 30000,
    })
    const info = await page.evaluate(() => window.introCheck)
    console.log(test, info)
    assert.deepEqual(failures, [])
    assert.equal(info.started.length, reduce ? 0 : 3)
    assert.equal(info.ended.length, reduce ? 0 : 3)
    assert.ok(info.width >= 1280 && info.labels === 6 && info.icon > 0)
    assert.ok(info.fade >= (test === 'slow' ? 2600 : reduce ? 0 : 1890))
    assert.ok(info.gone - info.fade >= (reduce ? 65 : 380))
    assert.equal(await page.locator('#splash').count(), 0)
    await page.close()
  }
  console.log('PASS opening in normal, reduced-motion and delayed-load conditions')
} finally {
  await browser.close()
}
