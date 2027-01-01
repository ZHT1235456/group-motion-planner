// Observe the real, unmodified 3D presentation. No seeking, time override
// or injected planner. The same controls also run the 1.7.7 reference.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
const port = Number(process.argv[2])
assert.ok(Number.isInteger(port) && port > 0 && port <= 65535)
const app = await chromium.connectOverCDP('http://127.0.0.1:' + port, { timeout: 12000 })
const ctx = app.contexts()[0]
const page = ctx.pages()[0] || (await ctx.waitForEvent('page', { timeout: 5000 }))
const errors = []
page.on('pageerror', (err) => errors.push(err.message))
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text())
})
const key = (name) => page.keyboard.press(name)
const click = (selector) => page.locator(selector).click({ timeout: 10000 })
const reference = process.env.REFERENCE_EXE === '1'
const repeat = process.env.SCENE_ROUND || '1'
assert.ok(/^\d+$/.test(repeat))
const focus = process.env.SCENE_FOCUS || ''
assert.ok(['', 'road', 'sea', 'forest'].includes(focus))
const label = (reference ? 'before' : 'after') + '-' + repeat
const results = []
mkdirSync('.qa/1.8.0', { recursive: true })
try {
  // The planner now starts in parallel with the opening artwork and may
  // predate the CDP connection. Attach before boot for both app versions.
  const ready = await page.waitForFunction(
    () => {
      const labels = document.querySelectorAll('#labels button')
      if (
        document.querySelector('#splash') ||
        document.querySelector('#app')?.dataset.running !== 'active' ||
        labels.length !== 6
      )
        return
      return { ms: performance.now(), positions: Array.from(labels, (b) => b.style.transform) }
    },
    null,
    { timeout: 60000 },
  )
  const opening = await ready.jsonValue()
  const moving = await page.waitForFunction(
    (positions) =>
      Array.from(document.querySelectorAll('#labels button')).some(
        (b, i) => b.style.transform && b.style.transform !== positions[i],
      ) && performance.now(),
    opening.positions,
    { timeout: 12000 },
  )
  const startup = { ready: opening.ms, firstLabelChange: await moving.jsonValue() }
  console.log('Initial navigation (ms)', JSON.stringify(startup))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#app[data-running=active]', { state: 'attached', timeout: 60000 })
  await page.waitForSelector('#splash', { state: 'detached', timeout: 60000 })
  assert.equal(
    page.workers().some((w) => w.url().includes('planner.worker')),
    !reference,
  )
  const screen = await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio])
  console.log('Running', label, screen)
  const select = async (k, value) => {
    const selector = 'button[data-' + k + '="' + value + '"]'
    if ((await page.locator(selector).getAttribute('aria-pressed')) !== 'true') {
      await click(selector)
      await page.waitForFunction(
        (s) =>
          document.querySelector(s).getAttribute('aria-pressed') === 'true' &&
          document.querySelector('#wait').hidden,
        selector,
        { timeout: 35000 },
      )
    }
  }
  const cases = (focus ? [focus] : ['road', 'sea', 'forest']).flatMap((mode) =>
    ['chain', 'single'].map((scenario) => ({ mode, scenario })),
  )
  if (Number(repeat) % 2 === 0) cases.reverse()
  // For a single scene, repeat both encounters within the same process.
  // Keep the first pass in the raw file, but exclude it from the warm result.
  const schedule = (focus ? [true, false, false] : [false]).flatMap((warmup) =>
    cases.map((cfg) => ({ ...cfg, warmup })),
  )
  for (const { mode, scenario, warmup } of schedule) {
    const digit = { road: '1', sea: '2', forest: '3' }[mode]
    await key(digit)
    await page.waitForFunction(
      (m) => document.querySelector('#app').dataset.scene === m && document.querySelector('#wait').hidden,
      mode,
      { timeout: 40000 },
    )
    await key('s')
    await page.waitForSelector('#settings:not([hidden])')
    await select('scenario', scenario)
    await select('count', '20')
    await select('rate', '4')
    await key('Escape')
    await page.waitForFunction(
      () =>
        document.querySelector('#settings').hidden &&
        document.querySelector('#labels').children.length === 20,
    )
    if ((await page.locator('#app').getAttribute('data-running')) === 'active') await key('Space')
    await page.waitForFunction(() => document.querySelector('#app').dataset.running !== 'active')
    await page.mouse.move(562, 347)
    await page.waitForTimeout(250)
    await page.evaluate(() => {
      const times = [],
        tasks = []
      const state = document.querySelector('#app')
      const obs = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) tasks.push(entry.duration)
      })
      obs.observe({ type: 'longtask' })
      window.trial = new Promise((resolve, reject) => {
        let running = false,
          last = 0,
          count = 0
        const t0 = performance.now()
        function frame(t) {
          const flag = state.dataset.running
          if (performance.now() - t0 > 60000) {
            obs.disconnect()
            reject(Error('task timed out'))
            return
          }
          if (flag === 'active') {
            if (running) times.push(t - last)
            running = true
            last = t
            count++
          } else if (running) {
            obs.disconnect()
            resolve({ flag, times, tasks, count })
            return
          }
          requestAnimationFrame(frame)
        }
        requestAnimationFrame(frame)
      })
    })
    await key('r')
    let p = 0
    const wake = setInterval(() => {
      void page.mouse.move(562 + (p++ % 2), 347).catch(() => {})
    }, 950)
    let trial
    try {
      trial = await page.evaluate(() => window.trial)
    } finally {
      clearInterval(wake)
    }
    assert.equal(trial.flag, 'done')
    await page.mouse.move(575, 342)
    await page.waitForFunction(() => document.getElementById('arrivals').textContent === '20 / 20', null, {
      timeout: 6000,
    })
    const actual = await page.evaluate(() => ({
      arrivals: document.getElementById('arrivals').textContent,
      status: document.getElementById('activity').textContent,
      groups: Number(document.getElementById('meeting-count').textContent),
      rate: document.getElementById('rate').textContent,
      range: document.getElementById('map-range').textContent,
    }))
    assert.equal(actual.status, '全部抵达')
    assert.equal(actual.groups, scenario === 'chain' ? 7 : mode === 'road' ? 4 : 3)
    assert.equal(actual.rate, '4×')
    assert.equal(actual.range, '18 m')
    const { times, tasks } = trial
    const sorted = times.toSorted((a, b) => a - b)
    const q = (p) => sorted[Math.ceil(p * sorted.length) - 1]
    const ms = times.reduce((a, b) => a + b, 0)
    const metrics = {
      mode,
      scenario,
      ms,
      frames: times.length,
      fps: (1000 * times.length) / ms,
      median: q(0.5),
      p95: q(0.95),
      p99: q(0.99),
      max: q(1),
      over50: times.filter((t) => t > 50.5).length,
      longTasks: tasks.length,
      longest: Math.max(0, ...tasks),
    }
    results.push({ ...metrics, warmup, actual, times, tasks })
    console.log(JSON.stringify(metrics))
    writeFileSync(
      '.qa/1.8.0/frames-' + label + '.json',
      JSON.stringify({ label, screen, startup, focus, results }) + '\n',
    )
    assert.deepEqual(errors, [])
  }
  console.log('PASS all 6 full missions at 4x, 20 agents, 18m')
  await page.mouse.move(332, 195)
  await page
    .locator('[data-action=quit]')
    .click({ timeout: 4000 })
    .catch((e) => {
      if (!e.message.includes('closed')) throw e
    })
} catch (err) {
  console.error('Desktop errors', errors)
  await page.screenshot({ path: '.qa/1.8.0/scenes-failed.png', timeout: 5000 }).catch(() => {})
  throw err
} finally {
  await app.close()
}
