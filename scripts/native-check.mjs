import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { observeOpening, checkOpening } from './opening-probe.mjs'
import { checkSettings } from './settings-check.mjs'
const port = Number(process.argv[2])
assert.ok(Number.isInteger(port) && port > 0 && port <= 65535)
const app = await chromium.connectOverCDP('http://127.0.0.1:' + port, { timeout: 12000 })
const ctx = app.contexts()[0]
const page = ctx.pages()[0] || (await ctx.waitForEvent('page', { timeout: 5000 }))
page.setDefaultTimeout(30000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (e) => {
  if (e.type() === 'error') errors.push(e.text())
})
try {
  await page.locator('button[data-action="quit"]').waitFor({ state: 'visible' })
  await page.waitForSelector('#splash', { state: 'detached' })
  // A cold launch can paint before the test attaches. Observe a complete
  // navigation on this same WebView2, without touching its media settings.
  let openingWorker = false
  page.on('worker', (worker) => {
    if (worker.url().includes('opening.worker')) openingWorker = true
  })
  await page.addInitScript(observeOpening)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.introCheck?.gone, null, { timeout: 60000 })
  checkOpening(await page.evaluate(() => window.introCheck), 'native opening')
  assert.ok(openingWorker, 'No bundled animation worker in WebView2')
  assert.ok(
    page.workers().some((w) => w.url().includes('planner.worker')),
    'No bundled Rust planner worker',
  )
  const engine = await page.evaluate(async () => {
    const response = await fetch('/planner.wasm')
    if (!response.ok) throw Error('Missing embedded planner')
    const bytes = await response.arrayBuffer()
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    return {
      valid: WebAssembly.validate(bytes),
      size: bytes.byteLength,
      sha256: Array.from(digest, (n) => n.toString(16).padStart(2, '0')).join(''),
    }
  })
  assert.ok(engine.valid)
  if (process.env.EXPECTED_PLANNER_SHA256)
    assert.equal(engine.sha256, process.env.EXPECTED_PLANNER_SHA256.toLowerCase())
  console.log('PASS embedded planner', engine.size, 'bytes, SHA-256', engine.sha256)
  const win = await page.evaluate(() => ({
    title: document.title,
    screen: [screen.width, screen.height],
    window: [innerWidth, innerHeight],
    dpr: devicePixelRatio,
    canvas: [document.querySelector('#world').width, document.querySelector('#world').height],
    visible: document.visibilityState,
    control: document.querySelector('[data-action="fullscreen"]').getAttribute('aria-label'),
  }))
  console.log('Native WebView2', JSON.stringify(win))
  assert.equal(win.title, '多智能体分组运动规划')
  assert.match(win.control, /退出全屏/)
  assert.ok(win.screen.every((size, i) => Math.abs(win.window[i] - size) <= 1))
  async function checkOverlay() {
    const bounds = await page.evaluate(() => {
      const rect = (sel) => document.querySelector(sel).getBoundingClientRect()
      return {
        header: rect('.brand').top,
        shade: rect('#shade').bottom - innerHeight,
        scroll: [document.querySelector('#app').scrollTop, window.scrollY],
      }
    })
    assert.ok(bounds.header > 0 && Math.abs(bounds.shade) < 1, 'Clipped overlay ' + JSON.stringify(bounds))
    assert.deepEqual(bounds.scroll, [0, 0])
  }
  await checkOverlay()
  const change = async (m) => {
    await page.keyboard.press({ road: '1', sea: '2', forest: '3' }[m])
    await page.waitForFunction(
      (m) =>
        document.querySelector('[data-mode="' + m + '"]').getAttribute('aria-pressed') === 'true' &&
        document.querySelector('#wait').hidden &&
        document.querySelector('[data-action="play"]').dataset.running === 'true',
      m,
    )
  }
  assert.equal(
    await page.locator('header [data-mode], input[type=range],progress,#player, [role=progressbar]').count(),
    0,
  )
  assert.equal(await page.evaluate(() => typeof window.studio), 'undefined')
  await page.keyboard.press('r')
  await page.mouse.move(420, 300)
  await checkSettings(page, true)
  await page.keyboard.press('r')
  await page.screenshot({ path: '.qa/native-road.png', timeout: 8000 })
  await page.waitForFunction(
    () =>
      document.querySelector('#app').classList.contains('idle') &&
      getComputedStyle(document.querySelector('#app')).opacity === '0',
  )
  await page.screenshot({ path: '.qa/native-idle.png' })
  await page.mouse.move(491, 284)
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#app')).opacity === '1')
  await page.keyboard.press('Space')
  await page.waitForFunction(() => document.querySelector('[data-action="play"]').dataset.running === 'false')
  await page.keyboard.press('r')
  await page.waitForFunction(() => document.querySelector('[data-action="play"]').dataset.running === 'true')
  // The run flag updates before the next WebGL frame. Require the previous
  // meeting to be removed before observing the restarted mission.
  await page.waitForFunction(
    () => document.getElementById('meeting-count').textContent === '0' && !document.querySelector('.contact'),
  )
  // Hidden overlays skip DOM updates. Keep them awake with ordinary pointer
  // input while watching the native application at its own frame rate.
  async function observeContact(phase) {
    const button = page.locator('.contact[data-step="' + phase + '"] button')
    const until = Date.now() + 30000
    let x = 145,
      last = ''
    while (Date.now() < until) {
      await page.mouse.move(x, 285)
      const report = await page.evaluate(() => {
        const card = document.querySelector('.contact')
        return [
          document.querySelector('#app').classList.contains('idle'),
          document.querySelector('#meeting-count').textContent,
          document.querySelector('#activity').textContent,
          card?.dataset.step,
          card?.hidden,
          card?.querySelector('button')?.hidden,
        ].join(' ')
      })
      if (report !== last) {
        console.log('Watching', phase, report)
        last = report
      }
      if (await button.isVisible()) return
      x = x === 145 ? 155 : 145
      await page.waitForTimeout(250)
    }
    throw new Error('Missing contact phase ' + phase)
  }
  await observeContact('braking')
  // The card uses the continuous stop time. The vehicle phases update on
  // the next physics tick. Pause when both are in the first negotiation.
  await page.mouse.move(174, 325)
  await page.waitForFunction(() => {
    const card = document.querySelector('.contact[data-step="negotiating"] button')
    if (!card?.getClientRects().length || document.querySelector('#activity').textContent !== '2 辆协商中')
      return false
    document.querySelector('[data-action="play"]').click()
    return true
  })
  assert.equal(await page.locator('#meeting-count').textContent(), '1')
  await page.waitForFunction(() => document.querySelector('[data-action="play"]').dataset.running === 'false')
  assert.equal(await page.locator('#activity').textContent(), '2 辆协商中')
  assert.deepEqual(await page.locator('.contact button i').allTextContents(), ['01', '02'])
  await page.mouse.move(174, 325)
  await checkOverlay()
  await page.screenshot({ path: '.qa/native-contact.png' })
  const clip = await page.evaluate(() => {
    const targets = [
      '.contact button:not([hidden])',
      '.contact .locator',
      '#labels [data-id="0"]',
      '#labels [data-id="1"]',
    ].map((sel) => document.querySelector(sel).getBoundingClientRect())
    const center = (min, max) =>
      (Math.min(...targets.map((r) => r[min])) + Math.max(...targets.map((r) => r[max]))) * 0.5
    const width = Math.min(innerWidth, 600),
      height = Math.min(innerHeight, 325)
    const fit = (value, full, size) => Math.min(full - size, Math.max(0, Math.round(value - size / 2)))
    return {
      x: fit(center('left', 'right'), innerWidth, width),
      y: fit(center('top', 'bottom'), innerHeight, height),
      width,
      height,
    }
  })
  await page.screenshot({ path: '.qa/14-交会标注局部.png', clip })
  console.log('PASS native auto-hide, wake, pause, restart and contact label')
  // Observe the release executable without injecting a seek or a clock.
  const key = (key) => page.keyboard.press(key)
  const choose = async (selector) => page.locator(selector).click()
  await key('s')
  await choose('[data-rate="4"]')
  await key('Escape')
  await key('r')
  await key('g')
  await page.waitForSelector('#events .meeting:nth-child(3)', { timeout: 32000 })
  await page.waitForFunction(() => document.querySelectorAll('#events .released').length === 3)
  assert.deepEqual(await page.locator('.record-row small').allTextContents(), [
    '东侧路口',
    '中部路口',
    '西侧路口',
  ])
  await choose('[data-record="2"] [data-person="0"]')
  await page.waitForFunction(
    () => document.querySelector('#agent-data div:nth-child(4) span').textContent === '3 轮',
  )
  await page.waitForFunction(() => document.getElementById('run-state').textContent === '已完成')
  await page.waitForFunction(() => document.getElementById('arrivals').textContent === '6 / 6')
  assert.deepEqual(await page.locator('#drive-data small').allTextContents(), [
    '纵向加速度',
    '航向角速度',
    '航向',
  ])
  await choose('[data-record="3"] .handoff summary')
  const planned = await page.locator('[data-record="3"] .handoff').innerText()
  for (const part of [
    '制动段预计最小净距',
    '二阶 HOCBF',
    '最迟收到停车通知',
    '状态交换',
    '停稳重算 / 全组确认',
    '确认至首批放行',
    '放行段最小余量',
    '对应成员与时刻',
    '筛除时差',
  ])
    assert.ok(planned.includes(part))
  console.log('PASS native braking and release certificates', planned.split('组内屏障核验').at(-1))
  await page.screenshot({ path: '.qa/native-records.png' })
  await checkOverlay()
  await key('Escape')
  await key('Escape')
  await key('s')
  await choose('[data-count="20"]')
  await page.waitForFunction(
    () =>
      document.querySelectorAll('#labels button').length === 20 &&
      document.querySelector('#agent-count').textContent === '20' &&
      document.getElementById('arrivals').textContent === '0 / 20',
  )
  assert.ok(await page.locator('[data-delta="1"]').isDisabled())
  await choose('[data-delta="-1"]')
  await page.waitForFunction(() => document.querySelectorAll('#labels button').length === 19)
  await choose('[data-delta="1"]')
  await page.waitForFunction(() => document.querySelectorAll('#labels button').length === 20)
  await page.screenshot({ path: '.qa/native-twenty.png', timeout: 12000 })
  await choose('[data-scenario="single"]')
  await page.waitForFunction(
    () =>
      document.querySelector('#scenario').textContent === '单点交汇' &&
      document.querySelectorAll('#labels button').length === 20 &&
      document.querySelector('#wait').hidden,
  )
  await choose('[data-action="default"]')
  await page.waitForFunction(
    () =>
      document.querySelector('#scenario').textContent === '连续交会' &&
      document.querySelector('#wait').hidden &&
      document.querySelectorAll('#labels button').length === 6 &&
      document.querySelector('#rate').textContent === '1×',
  )
  await key('Escape')
  console.log(
    'PASS native three interactions through arrival, individual records, 20/19/20 counts, scenario switch and reset',
  )
  if (process.env.MOTION_PROFILE === '1') {
    await key('s')
    await choose('[data-count="20"]')
    await key('Escape')
    for (const scene of ['road', 'sea', 'forest']) {
      if (scene !== 'road') await change(scene)
      await page.waitForFunction(() => document.querySelectorAll('#labels button').length === 20)
      await page.waitForTimeout(370)
      const report = await page.evaluate(async () => {
        const getFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))
        const t0 = await getFrame()
        let last = t0,
          dt = []
        while (last - t0 < 2100) {
          const t = await getFrame()
          dt.push(t - last)
          last = t
        }
        dt.sort((a, b) => a - b)
        return {
          hz: ((dt.length * 1000) / (last - t0)).toFixed(1),
          median: dt[Math.floor(dt.length / 2)].toFixed(1),
          p95: dt[Math.floor(dt.length * 0.95)].toFixed(1),
        }
      })
      console.log(scene, '20 agents', report)
    }
    await change('road')
    await key('s')
    await choose('[data-action="default"]')
    await page.waitForFunction(() => document.querySelectorAll('#labels button').length === 6)
    await key('Escape')
  }
  await page.keyboard.press('F11')
  await page.waitForFunction(() =>
    document.querySelector('[data-action="fullscreen"]').getAttribute('aria-label').startsWith('全屏'),
  )
  for (const mode of ['sea', 'forest', 'road']) {
    await change(mode)
    await page.keyboard.press('Space')
    await page.waitForFunction(
      () => document.querySelector('[data-action="play"]').dataset.running === 'false',
    )
    await page.keyboard.press('f')
    await page.waitForFunction(
      () => document.querySelector('[data-action="follow"]').getAttribute('aria-pressed') === 'true',
    )
    await page.waitForTimeout(910)
    const metrics = await page.locator('#drive-data small').allTextContents()
    assert.equal(metrics.length, 3)
    assert.equal(
      await page.locator('#agent-barrier small').textContent(),
      mode === 'forest' ? '三阶 HOCBF' : '二阶 HOCBF',
    )
    assert.ok(await page.locator('#agent-barrier').isVisible())
    const labels = await page.locator('#limits').textContent()
    assert.match(labels, /连续运动约束[二三]阶 HOCBF/)
    assert.match(labels, /采样端点复核投影 DCBF/)
    if (mode === 'sea') assert.ok(metrics.includes('横荡速度'))
    if (mode === 'forest') assert.ok(metrics.includes('比推力变化率'))
    assert.ok(
      await page
        .locator('#drive-data b')
        .evaluateAll((elements) =>
          elements.every((e) => e.textContent !== '' && Number.isFinite(Number(e.textContent))),
        ),
    )
    await page.screenshot({ path: '.qa/native-' + mode + '-window.png', timeout: 8000 })
    await checkOverlay()
    console.log(mode, 'ready in windowed mode')
  }
  await page.keyboard.press('F11')
  await page.waitForFunction(() =>
    document.querySelector('[data-action="fullscreen"]').getAttribute('aria-label').startsWith('退出全屏'),
  )
  assert.deepEqual(errors, [])
  console.log('PASS native full screen, windowed mode, three scenes, live simulation and follow camera')
  await page.mouse.move(415, 178)
  await page
    .locator('[data-action="quit"]')
    .click({ timeout: 3000 })
    .catch((e) => {
      if (!e.message.includes('closed')) throw e
    })
} catch (e) {
  console.log(
    'Desktop errors',
    errors.map((v) => v.slice(0, 230)),
  )
  await page.screenshot({ path: '.qa/native-failed.png', timeout: 3000 }).catch(() => {})
  throw e
} finally {
  await app.close()
}
