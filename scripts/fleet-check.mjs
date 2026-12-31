// Exercise the actual settings panel and all twenty render objects in Edge.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { modes, minAgents, maxAgents, ids, specs } from '../src/simulation/scenes.ts'
import { scenarios } from '../src/simulation/encounters.ts'
import { simulate, dt } from '../src/simulation/planner.ts'
const browser = await chromium.launch({
  channel: 'msedge',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--disable-extensions'],
})
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text().slice(0, 800))
})
const wait = (fn, v) => page.waitForFunction(fn, v, { timeout: 45000 })
const click = (selector) => page.locator(selector).click({ timeout: 20000 })
async function settings() {
  if (await page.locator('#settings').isHidden()) await page.keyboard.press('s')
}
async function sample(t) {
  return page.evaluate((t) => {
    const s = window.studio,
      a = s.stage
    s.play(false)
    s.jump(t)
    s.draw()
    const cards = [...document.querySelectorAll('.contact:not([hidden]) button:not([hidden])')]
    const labels = [...document.querySelectorAll('#labels button:not([hidden])')].map((el) =>
      el.getBoundingClientRect(),
    )
    const hud = [...document.querySelectorAll('header > div, .readings, .instrument')].map((el) =>
      el.getBoundingClientRect(),
    )
    const members = cards.map((c) => [...c.querySelectorAll('i')].map((i) => i.textContent))
    const boxes = cards.map((c) => c.getBoundingClientRect())
    const overlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
    const overlaps = (arr) => arr.flatMap((r, i) => arr.slice(i + 1).filter((b) => overlap(r, b))).length
    return {
      labels: labels.length,
      labelOverlaps: overlaps(labels),
      blocked: [...labels, ...boxes].filter((r) => hud.some((b) => overlap(r, b))).length,
      clipped: boxes.some((b) => b.x < 0 || b.right > innerWidth || b.y < 0 || b.bottom > innerHeight),
      cardOverlaps: overlaps(boxes),
      visible: a.actors.filter((q, i) => a.screen(i).visible).length,
      moving: s.frame.filter((q) => q.speed > 0 && q.s > 0 && q.depart === 0).length,
      negotiating: s.frame.filter((q) => q.phase === 'share').length,
      travelling: s.frame.filter((q) => q.phase === 'travel' && q.speed > 0.1 && !q.group).length,
      finished: s.run.done,
      count: s.run.cfg.count,
      units: document.querySelector('#agent-unit').textContent,
      arrival: document.querySelector('#arrivals').textContent,
      members,
      records: s.run.meetings.length,
      gpu: a.renderer.info.memory,
    }
  }, t)
}
try {
  await page.goto('http://127.0.0.1:1420/', { waitUntil: 'domcontentloaded' })
  await wait(() => window.studio?.stage && !document.querySelector('#splash'))
  await settings()
  await click('[data-count="4"]')
  for (let n = minAgents; n <= maxAgents; n++) {
    if (n > minAgents) await click('[data-delta="1"]')
    const check = await page.evaluate(() => {
      const s = window.studio
      const first = s.stage.actors[0]
      const reused = window.first === undefined || window.first === first
      window.first = first
      return {
        count: s.run.cfg.count,
        actors: s.stage.actors.length,
        reused,
        number: document.querySelector('#agent-count').textContent,
        ids: [...document.querySelectorAll('#labels button')].map((el) => el.textContent),
      }
    })
    assert.deepEqual(check, { count: n, actors: n, reused: true, number: String(n), ids: ids.slice(0, n) })
  }
  assert.ok(await page.locator('[data-delta="1"]').isDisabled())
  console.log('PASS 4 through 20, member labels and retained meshes')
  await page.keyboard.press('Escape')
  for (const mode of modes) {
    if (mode !== 'road') {
      await page.keyboard.press(mode === 'sea' ? '2' : '3')
      await wait((m) => studio.run.cfg.mode === m, mode)
    }
    for (const scenario of scenarios) {
      if ((await page.evaluate(() => studio.run.cfg.scenario)) !== scenario) {
        await settings()
        await click('[data-scenario="' + scenario + '"]')
        await wait((c) => studio.run.cfg.scenario === c, scenario)
        await page.keyboard.press('Escape')
      }
      const start = await sample(0.05)
      console.log(mode, scenario, 'start', start.visible, start.labels, start.labelOverlaps)
      assert.equal(start.count, maxAgents)
      assert.equal(start.moving, maxAgents)
      assert.equal(start.units, specs[mode].unit)
      assert.equal(start.visible, maxAgents)
      assert.equal(start.labels, maxAgents)
      assert.equal(start.labelOverlaps, 0)
      assert.equal(start.blocked, 0)
      assert.equal(start.arrival, '0 / 20')
      // The thrust slew limit changes the first time at which the airborne
      // group is stationary. Sample the middle of the first peak instead of
      // assuming a fixed wall clock for every version of the dynamics.
      const reference = simulate({ scenario, mode, count: maxAgents, range: 18 })
      const sharing = reference.frames
        .slice(0, 10 / dt)
        .map((f) => f.filter((q) => q.phase === 'share').length)
      const peak = Math.max(...sharing),
        begin = sharing.indexOf(peak)
      const endPeak = sharing.findIndex((v, i) => i > begin && v !== peak)
      const active = await sample(Math.floor((begin + (endPeak < 0 ? sharing.length : endPeak) - 1) / 2) * dt)
      assert.equal(active.negotiating, peak)
      console.log(
        'active',
        active.visible,
        active.labels,
        active.labelOverlaps,
        active.negotiating,
        active.travelling,
        active.members,
      )
      assert.equal(active.visible, maxAgents)
      assert.equal(active.labels, maxAgents)
      assert.equal(active.labelOverlaps, 0)
      assert.equal(active.blocked, 0)
      assert.ok(active.negotiating > 0 && active.negotiating < maxAgents)
      assert.ok(active.travelling > 0)
      assert.ok(!active.clipped && !active.cardOverlaps)
      if (scenario === 'chain' && mode === 'sea') assert.equal(active.negotiating, 8)
      await page.keyboard.press('BracketLeft')
      await wait(() => studio.stage.focus === 19)
      await page.keyboard.press('f')
      await wait(() => studio.stage.cameraMode === 'follow' && !studio.stage.moving)
      assert.ok(await page.evaluate(() => studio.stage.screen(19).visible))
      await page.evaluate(() => {
        studio.select(-1)
        studio.stage.setCamera('orbit', true)
      })
      const end = await sample(120)
      assert.ok(end.finished)
      assert.equal(end.arrival, '20 / 20')
      assert.equal(end.visible, maxAgents)
      await page.keyboard.press('g')
      await wait((n) => document.querySelectorAll('[data-record]').length === n, end.records)
      assert.ok((await page.locator('.meeting [data-person="19"]').count()) >= 1)
      const overflow = await page.evaluate(() =>
        [...document.querySelectorAll('.meeting,.batch-row,.groups')]
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => el.className),
      )
      assert.deepEqual(overflow, [])
      await page.keyboard.press('Escape')
      console.log('PASS', mode, scenario, '20 arrivals, #20 follow and', end.records, 'records', end.gpu)
    }
  }
  assert.deepEqual(errors, [])
} finally {
  if (errors.length) console.error(errors)
  await browser.close()
}
