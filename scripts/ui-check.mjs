import { specs } from '../src/simulation/scenes.ts'
import { measureModel } from './model-check.mjs'
import { checkSettings } from './settings-check.mjs'
import { chromium } from 'playwright-core'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
const dir = '.qa'
await mkdir(dir, { recursive: true })
const browser = await chromium.launch({
  channel: 'msedge',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--disable-extensions'],
})
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const errors = []
page.on('console', (e) => {
  if (e.type() === 'error') {
    errors.push(e.text())
    console.error(e.text().slice(0, 320))
  }
})
page.on('pageerror', (e) => {
  errors.push(e.message)
  console.error(e)
})
page.setDefaultTimeout(24000)
const click = (action) => page.locator('[data-action="' + action + '"]:visible').click()
const press = (key) => page.keyboard.press(key)
const capture = (name) => page.screenshot({ path: dir + '/' + name + '.png', timeout: 45000 })
const wait = (test, param) => page.waitForFunction(test, param, { timeout: 18000 })
const mode = async (name) => {
  await press({ road: '1', sea: '2', forest: '3' }[name])
  await wait((m) => window.studio.run.cfg.mode === m, name)
  await page.evaluate(() => studio.play(false))
  await wait(() => document.getElementById('wait').hidden)
}
const state = () =>
  page.evaluate(() => ({
    time: studio.time,
    playing: studio.playing,
    mode: studio.run.cfg.mode,
    focus: studio.stage.focus,
    camera: studio.stage.cameraMode,
    groupCount: studio.run.meetings.length,
    render: studio.stage.renderer.info.render,
    memory: studio.stage.renderer.info.memory,
  }))
try {
  await page.goto(process.env.STUDIO_URL || 'http://127.0.0.1:1420/', {
    waitUntil: 'domcontentloaded',
    timeout: 30000,
  })
  await wait(() => window.studio?.time > 0 && !document.getElementById('splash'))
  console.log('Start', await state())
  assert.equal(await page.evaluate(() => studio.run.cfg.scenario), 'chain')
  assert.equal(await page.locator('#settings [data-scenario]').count(), 2)
  await page.evaluate(() => {
    studio.play(false)
    studio.jump(0.05)
    studio.draw()
  })
  assert.ok(
    await page.evaluate(() =>
      studio.frame.every((q) => q.s > 0 && q.speed > 0 && q.phase === 'travel' && q.depart === 0),
    ),
  )
  await page.evaluate(() => studio.play(true))
  assert.equal(
    await page
      .locator('#settings img')
      .evaluateAll((imgs) => imgs.filter((i) => i.complete && i.naturalWidth > 1).length),
    3,
  )
  await press('Space')
  await wait(() => !studio.playing)
  assert.equal(
    await page
      .locator('progress, input[type=range], header nav, header [data-mode], #player, [role=progressbar]')
      .count(),
    0,
  )
  assert.equal(await page.locator('#settings [data-mode]').count(), 3)
  const frozen = await state()
  await checkSettings(page)
  assert.equal((await state()).time, frozen.time)
  assert.equal((await state()).playing, false)
  await click('reset')
  await wait(() => studio.playing && studio.time > 0 && studio.time < 2)
  await press('Space')
  await wait(() => !studio.playing)
  assert.equal((await state()).groupCount, 0)
  await page.evaluate(() => {
    studio.jump(0)
    studio.draw()
  })
  await wait(() => !document.querySelector('[data-id="0"]').hidden)
  await page.locator('[data-id="0"]').click()
  await wait(() => !document.querySelector('.agent-card').hidden)
  await click('next-agent')
  assert.equal((await state()).focus, 1)
  await press('f')
  await wait(() => studio.stage.cameraMode === 'follow' && !studio.stage.moving)
  await capture('check-follow')
  await click('follow-agent')
  await wait(() => studio.stage.cameraMode === 'orbit' && !studio.stage.moving)
  await click('deselect')
  await press('s')
  await page.locator('[data-rate="2"]').click()
  await page.waitForTimeout(3500)
  assert.ok(await page.evaluate(() => !document.querySelector('#app').classList.contains('idle')))
  await press('Escape')
  await click('play')
  await wait(() => studio.time > 1.1)
  await press('Space')
  await wait(() => !studio.playing)
  await page.evaluate(() => {
    studio.jump(4.8)
    studio.select(0)
    studio.draw()
  })
  assert.equal((await state()).groupCount, 1)
  await wait(
    () =>
      getComputedStyle(document.querySelector('#app')).opacity === '0' &&
      document.body.classList.contains('quiet'),
  )
  await capture('check-idle')
  const paused = (await state()).time
  await page.mouse.move(439, 307)
  await wait(() => getComputedStyle(document.querySelector('#app')).opacity === '1')
  assert.equal((await state()).time, paused)
  assert.equal(await page.locator('#agent-data div:nth-child(3) span').textContent(), '3 / 6')
  await wait(() => document.querySelector('.contact button:not([hidden])'))
  await page.locator('.contact button:visible').first().click()
  await wait(() => !document.querySelector('#history').hidden)
  await wait(() => document.querySelectorAll('.contact').length === 0)
  for (const [t, n, status, memory] of [
    [0, 0, '', 1],
    [3.09, 0, '', 1],
    [3.1, 1, '减速中', 2],
    [4.8, 1, '协商中', 3],
    [4.85, 1, '协商中', 3],
    [5, 1, '分批通行', 3],
    [7, 1, '已放行', 3],
    [14.1, 2, '协商中', 6],
    [19, 2, '已放行', 6],
    [22.9, 3, '协商中', 6],
    [30, 3, '已放行', 6],
  ]) {
    await page.evaluate((t) => {
      studio.jump(t)
      studio.draw()
    }, t)
    assert.equal(await page.locator('#meeting-count').textContent(), String(n))
    assert.equal(await page.locator('[data-record]').count(), n)
    assert.equal(await page.locator('#agent-data div:nth-child(4) span').textContent(), n + ' 轮')
    if (n) assert.equal(await page.locator('.meeting:first-child .record-row span').textContent(), status)
    if (memory)
      assert.equal(await page.locator('#agent-data div:nth-child(3) span').textContent(), memory + ' / 6')
    if (t === 4.85) assert.equal(await page.locator('.meeting .batch').count(), 0)
    if (t === 5) assert.equal(await page.locator('.meeting .batch').count(), 2)
    if (t === 22.9) await capture('check-interactions')
  }
  assert.deepEqual(await page.locator('.record-row small').allTextContents(), [
    '东侧路口',
    '中部路口',
    '西侧路口',
  ])
  assert.equal(await page.locator('.formation').count(), 3)
  const lastHandoff = page.locator('[data-record="3"] .handoff')
  await lastHandoff.locator('summary').click()
  assert.match(await lastHandoff.innerText(), /计划接替[\s\S]*第 2 轮[\s\S]*最小净距/)
  assert.match(await lastHandoff.innerText(), /01 号预计停车用时/)
  const point = await state()
  await page.locator('[data-record="2"] [data-person="5"]').click()
  await wait(() => studio.stage.focus === 5 && document.querySelector('#agent-name').innerText.includes('06'))
  assert.equal((await state()).time, point.time)
  assert.ok(await lastHandoff.evaluate((el) => el.open))
  await lastHandoff.locator('summary').click()
  assert.equal(await page.locator('#agent-data div:nth-child(4) span').textContent(), '1 轮')
  await press('r')
  await wait(() => !document.querySelector('#events .meeting') && document.querySelector('.empty'))
  await press('Space')
  await wait(() => !studio.playing)
  await press('Escape')
  await wait(() => document.querySelector('#history').hidden)
  console.log(
    'PASS chronological visibility, real group membership, release order, individual records, clear on reset',
  )
  await click('deselect')
  await wait(() => !studio.stage.moving)
  const map = await page.locator('#radar canvas').boundingBox()
  await page.mouse.move(map.x + 0.5 * map.width, map.y + 0.07 * map.height)
  await page.mouse.down()
  await page.mouse.move(map.x + 0.93 * map.width, map.y + 0.5 * map.height, { steps: 5 })
  await page.mouse.up()
  await wait(() => Math.abs(studio.stage.azimuth + Math.PI / 2) < 0.03)
  assert.equal((await state()).focus, -1)
  console.log('PASS live callout, contact snapshots, map bearing')
  await press('v')
  await wait(() => studio.stage.cameraMode === 'top' && !studio.stage.moving)
  await capture('check-top')
  await click('home')
  await click('help')
  await capture('check-help')
  await press('Escape')
  await press('l')
  await page.locator('[data-layer="paths"]').click()
  await page.locator('[data-layer="range"]').click()
  await page.locator('[data-links="off"]').click()
  await capture('check-layers')
  await page.locator('[data-layer="range"]').click()
  await page.locator('[data-layer="paths"]').click()
  await page.locator('[data-links="auto"]').click()
  await click('hide')
  await wait(() => document.querySelector('#app').classList.contains('clean'))
  await page.mouse.move(500, 333)
  assert.ok(await page.evaluate(() => document.querySelector('#app').classList.contains('clean')))
  await press('s')
  await wait(() => !document.querySelector('#app').classList.contains('clean'))
  await page.locator('[data-mode="sea"]').click()
  await wait(() => studio.run.cfg.mode === 'sea')
  await press('1')
  await wait(() => studio.run.cfg.mode === 'road')
  await click('settings')
  await page.locator('[data-scenario=single]').click()
  await wait(() => studio.run.cfg.scenario === 'single' && !studio.stage.chain)
  await page.evaluate(() => {
    studio.play(false)
    studio.jump(10)
    studio.draw()
  })
  assert.equal(await page.locator('#scenario').textContent(), '单点交汇')
  assert.equal((await state()).groupCount, 2)
  await capture('check-single')
  await page.locator('[data-count="20"]').click()
  await wait(() => studio.run.cfg.count === 20 && document.getElementById('wait').hidden)
  assert.ok(await page.locator('[data-delta="1"]').isDisabled())
  await page.locator('[data-delta="-1"]').click()
  assert.equal(await page.locator('#agent-count').textContent(), '19')
  assert.equal(await page.locator('#labels button').count(), 19)
  await page.locator('[data-delta="1"]').click()
  await page.locator('[data-range="22"]').click()
  assert.equal(await page.locator('#labels button').count(), 20)
  assert.equal(await page.locator('#labels button').last().textContent(), '20')
  assert.ok(await page.evaluate(() => studio.stage.actors.length === 20 && studio.run.cfg.count === 20))
  await press('Escape')
  await page.evaluate(() => {
    studio.play(false)
    studio.jump(24.8)
    studio.select(2)
    studio.draw()
  })
  await wait(() => !!document.querySelector('.contact button:not([hidden])'))
  assert.equal(await page.locator('#activity').textContent(), '6 辆协商中')
  assert.ok(
    await page.evaluate(() => studio.frame.slice(14).every((q) => q.phase === 'travel' && q.speed > 0)),
  )
  const dense = page.locator('.contact button:visible').first()
  assert.deepEqual(await dense.locator('i').allTextContents(), ['03', '04', '07', '08', '13', '14'])
  assert.ok(
    await dense.evaluate((el) => {
      const box = el.getBoundingClientRect()
      return (
        el.scrollWidth <= el.clientWidth &&
        el.scrollHeight <= el.clientHeight &&
        [...el.querySelectorAll('i')].every((i) => {
          const r = i.getBoundingClientRect()
          return r.left > box.left && r.right < box.right && r.bottom < box.bottom
        })
      )
    }),
    'Reduced group must fit the callout',
  )
  await capture('check-twenty')
  await dense.click()
  await wait(() => document.querySelectorAll('.meeting:first-child [data-person]').length === 6)
  const reduced = page.locator('.meeting:first-child .handoff')
  await reduced.locator('summary').click()
  assert.match(await reduced.innerText(), /实际入组 \/ 通信候选[\s\S]*6 \/ 10/)
  await reduced.locator('summary').click()
  assert.equal(await page.locator('.meeting').count(), 3)
  assert.equal(await page.locator('.meeting.updated').count(), 1)
  assert.deepEqual(
    await page
      .locator('.meeting:nth-child(2) [data-person]')
      .allTextContents()
      .then((a) => a.sort()),
    ['01', '02', '05', '06', '09', '10', '11', '12'],
  )
  await page.evaluate(() => {
    studio.jump(45)
    studio.draw()
  })
  await wait(() => document.querySelectorAll('.meeting').length === 4)
  await page.locator('.meeting:first-child [data-person="19"]').click()
  // Selection changes on click. The detail panel is drawn on the next animation frame, even when paused.
  await wait(
    () => studio.stage.focus === 19 && document.querySelector('#agent-name').textContent === '无人车 20',
  )
  assert.equal((await state()).time, 45)
  await press('f')
  await wait(() => studio.stage.cameraMode === 'follow' && !studio.stage.moving)
  await press('f')
  await press('s')
  console.log('PASS 20 cars, six of ten candidates, eight-member record, superseded plan and follow #20')
  await page.locator('[data-scenario=chain]').click()
  await wait(() => studio.run.cfg.scenario === 'chain' && studio.stage.chain)
  assert.equal(await page.locator('#scenario').textContent(), '连续交会')
  await page.locator('[data-count="4"]').click()
  assert.ok(await page.locator('[data-delta="-1"]').isDisabled())
  await page.locator('[data-count="8"]').click()
  await wait(() => studio.run.cfg.count === 8)
  await page.locator('[data-range="14"]').click()
  await wait(() => studio.run.cfg.range === 14)
  await capture('check-settings')
  await click('default')
  await wait(() => studio.run.cfg.count === 6 && studio.run.cfg.range === 18)
  await press('Escape')
  await click('fullscreen')
  await wait(() => Boolean(document.fullscreenElement))
  await click('fullscreen')
  await wait(() => !document.fullscreenElement)
  console.log(
    'PASS live controls, no timeline or top tabs, auto-hide and mouse wake, manual lock, full screen and parameters',
  )
  // Touch all common surface textures once before comparing steady-state memory.
  await mode('forest')
  const initialMemory = {}
  for (let round = 0; round < 3; round++)
    for (const m of ['sea', 'forest', 'road']) {
      await mode(m)
      const current = await state()
      console.log(m, round, current.render.calls, 'calls', current.render.triangles, 'tris', current.memory)
      if (!initialMemory[m]) initialMemory[m] = current.memory
      else {
        assert.ok(current.memory.textures <= initialMemory[m].textures + 1)
        assert.ok(current.memory.geometries <= initialMemory[m].geometries + 6)
      }
      if (round === 0) {
        const check = await page.evaluate((m) => {
          const [id, t] = { road: [3, 15.7], sea: [1, 16], forest: [4, 16.3] }[m]
          studio.select(id)
          studio.jump(t)
          studio.draw()
          const q = studio.frame[id],
            d = q.drive
          const vectorNorm = (v) => Math.hypot(v.x, v.y, v.z)
          const values = [...document.querySelectorAll('#drive-data b')].map((el) => Number(el.innerText))
          const reference =
            m === 'road'
              ? [d.acceleration, (d.yawRate * 180) / Math.PI, ((q.yaw * 180) / Math.PI + 450) % 360]
              : m === 'sea'
                ? [d.surge, d.sway, (d.yawRate * 180) / Math.PI]
                : [vectorNorm(d.thrust), (d.tilt * 180) / Math.PI, vectorNorm(d.jerk)]
          const root = studio.stage.actors[id].root
          const yawAligned = Math.abs(Math.cos(q.yaw) - Math.sin(root.rotation.y)) < 1e-7
          const localUp = root.position.clone().set(0, 1, 0)
          const tiltAligned =
            m !== 'forest' ||
            localUp
              .applyQuaternion(root.children[0].quaternion)
              .applyQuaternion(root.quaternion)
              .distanceTo(root.position.clone().copy(d.thrust).normalize()) < 1e-7
          const wrong = values.length !== 3 || values.some((v, i) => !(Math.abs(v - reference[i]) <= 0.051))
          const clipped = [...document.querySelectorAll('#drive-data > div')].some(
            (e) => e.scrollWidth > e.clientWidth + 1,
          )
          studio.select(-1)
          return { wrong, clipped, yawAligned, tiltAligned }
        }, m)
        assert.deepEqual(
          check,
          { wrong: false, clipped: false, yawAligned: true, tiltAligned: true },
          m + ' telemetry',
        )
        const result = await page.evaluate(measureModel, specs[m].radius)
        console.log('Solid envelope', m, result)
        if (m === 'road') assert.ok(result.minY >= -0.002 && result.minY < 0.004)
        if (!(result.max <= result.radius)) errors.push(m + ' solid outside envelope')
      }
      await page.evaluate(() => {
        studio.jump(0)
        studio.draw()
      })
      if (round === 0) await capture('check-' + m)
      await page.evaluate(() => {
        studio.play(true)
        studio.jump(120)
        studio.draw()
      })
      await wait(() => studio.run.done && !studio.playing)
      await page.evaluate(() => studio.wake())
      await wait(() => document.getElementById('arrivals').innerText.includes('6 / 6'))
      if (round === 0) await capture('check-end-' + m)
      await press('r')
      await wait(() => studio.playing && studio.time < 2)
    }
  for (const [width, height] of [
    [860, 550],
    [1024, 680],
    [1280, 720],
    [1440, 900],
    [1920, 1080],
  ]) {
    await page.setViewportSize({ width, height })
    await wait((w) => studio.stage.width === w, width)
    await page.evaluate(() => {
      studio.play(false)
      studio.jump(4.95)
      studio.draw()
    })
    await click('home')
    await wait(() => !studio.stage.moving)
    await page.locator('[data-id="0"]').click()
    await wait(() => !document.querySelector('.agent-card').hidden)
    const collision = await page.evaluate(() => {
      const selectors = ['.agent-card', '#radar', '.views', '.brand', '.tools', '.session', '.history-link']
      const bad = [...document.querySelectorAll('#drive-data > div')]
        .filter((e) => e.scrollWidth > e.clientWidth + 1)
        .map((e) => e.innerText)
      for (let i = 0; i < selectors.length; i++) {
        const a = document.querySelector(selectors[i]).getBoundingClientRect()
        if (a.x < 0 || a.y < 0 || a.right > innerWidth || a.bottom > innerHeight)
          bad.push('outside: ' + selectors[i])
        for (let j = i + 1; j < selectors.length; j++) {
          const b = document.querySelector(selectors[j]).getBoundingClientRect()
          if (
            Math.min(a.right, b.right) > Math.max(a.left, b.left) &&
            Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top)
          )
            bad.push(selectors[i] + ' intersects ' + selectors[j])
        }
      }
      return bad
    })
    console.log(width, height, 'overlap', collision)
    if (width === 860 || width === 1920) await capture('check-' + width)
    assert.equal(collision.length, 0)
    await press('g')
    await page.evaluate(() => {
      studio.jump(25)
      studio.draw()
    })
    await wait(() => document.querySelectorAll('.formation').length === 3)
    await page.evaluate(() => document.getElementById('app').scrollBy(0, 120))
    const room = await page.evaluate(() => {
      const panel = document.querySelector('#history')
      const box = panel.getBoundingClientRect()
      const btns = [...document.querySelectorAll('#events .groups button')]
      return (
        document.getElementById('app').scrollTop === 0 &&
        document.querySelector('.brand').getBoundingClientRect().top > 0 &&
        studio.frame.every((_, i) => studio.stage.screen(i).x < box.x - 20) &&
        btns.every((b) => b.getBoundingClientRect().right < box.right) &&
        [...document.querySelectorAll('.record-row')].every((r) => r.scrollWidth <= r.clientWidth + 1)
      )
    })
    assert.ok(room, 'History clips members or vehicles at ' + width)
    await press('Escape')
    await press('Escape')
  }
  await press('2')
  await wait(() => studio.run.cfg.mode === 'sea')
  await press('3')
  await wait(() => studio.run.cfg.mode === 'forest')
  await press('1')
  await wait(() => studio.run.cfg.mode === 'road')
  assert.deepEqual(errors, [])
  console.log('PASS repeated scene transitions, arrivals, shortcuts, GL resource counts, responsive layout')
} catch (e) {
  await capture('check-failed').catch(() => {})
  console.log(await state().catch(() => null))
  throw e
} finally {
  await browser.close()
}
