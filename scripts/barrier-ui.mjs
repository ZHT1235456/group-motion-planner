import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
const dir = process.argv[2] || '.qa'
await mkdir(dir, { recursive: true })
const browser = await chromium.launch({
  channel: 'msedge',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--disable-extensions'],
})
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (e) => {
  if (e.type() === 'error') errors.push(e.text())
})
try {
  await page.goto('http://127.0.0.1:1420/', { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.studio?.stage && !document.querySelector('#splash'))
  await page.evaluate(() => studio.change({ mode: 'forest', scenario: 'single', count: 6, range: 14 }))
  await page.waitForFunction(
    () =>
      studio.run.cfg.mode === 'forest' &&
      studio.run.cfg.range === 14 &&
      document.querySelector('#wait').hidden,
  )
  await page.evaluate(() => {
    studio.play(false)
    studio.jump(5.25)
    studio.select(1)
    studio.act('history')
    studio.stage.setCamera('orbit', true)
    studio.draw()
  })
  const panel = page.locator('[data-record="1"] .handoff')
  await panel.locator('summary').click()
  const prior = await panel.innerText()
  assert.match(prior, /三阶 HOCBF/)
  assert.match(prior, /3\.063 m/)
  assert.match(prior, /最迟收到停车通知[\s\S]*0\.05 s/)
  assert.doesNotMatch(prior, /放行段|对应成员|筛除时差/)
  await page.evaluate(() => {
    studio.jump(9.56)
    const s = studio.stage
    s.orient(0)
    s.controls.target.set(-1.3, 5, -1.44)
    s.camera.position.set(2.35, 9.4, 5.7)
    s.controls.update()
    studio.draw()
  })
  const after = await panel.innerText()
  console.log(after)
  assert.match(after, /放行段最小余量/)
  assert.match(after, /2 跳 · 0\.10 s/)
  assert.match(after, /01·02 \/ 9\.50 s/)
  assert.match(after, /0\.243 m/)
  assert.match(after, /2 \/ 103/)
  assert.match(after, /确认至首批放行[\s\S]*0\.10 s/)
  const badge = page.locator('#agent-barrier')
  const now = await badge.innerText()
  console.log(now)
  assert.match(now, /三阶 HOCBF/)
  assert.match(now, /01 号/)
  assert.match(now, /0\.243 m/)
  for (const [width, height] of [
    [1920, 1080],
    [1280, 720],
    [860, 550],
  ]) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(500)
    await panel.locator('div').last().scrollIntoViewIfNeeded()
    const overflow = await page.evaluate(() =>
      [...document.querySelectorAll('.handoff div, #agent-barrier')]
        .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
        .map((el) => [el.innerText, el.clientWidth, el.scrollWidth]),
    )
    assert.deepEqual(overflow, [])
    console.log('PASS', width, height)
    if (width === 1920) await page.screenshot({ path: dir + '/23-三阶屏障与放行筛选.png', timeout: 45000 })
    if (width === 860) await page.screenshot({ path: '.qa/barrier-compact.png', timeout: 45000 })
  }
  await page.evaluate(() => {
    studio.act('dismiss')
    studio.jump(0)
    studio.draw()
  })
  assert.match(await badge.innerText(), /等待首步/)
  await page.evaluate(() => {
    studio.select(2)
    studio.jump(0.1)
    studio.draw()
  })
  assert.match(await badge.innerText(), /上步无直连邻居/)
  await page.setViewportSize({ width: 1440, height: 900 })
  async function observe(mode, count, range, time, record) {
    await page.evaluate((cfg) => studio.change(cfg), { mode, count, range, scenario: 'single' })
    await page.waitForFunction(
      ({ mode, count, range }) =>
        studio.run.cfg.mode === mode &&
        studio.run.cfg.count === count &&
        studio.run.cfg.range === range &&
        document.getElementById('wait').hidden,
      { mode, count, range },
    )
    await page.evaluate((t) => {
      studio.play(false)
      studio.jump(t)
      studio.act('history')
      studio.draw()
    }, time)
    const item = page.locator('[data-record="' + record + '"]')
    await item.locator('summary').click()
    return item
  }
  const second = await observe('road', 20, 18, 2.7, 2)
  assert.equal(await page.locator('[data-record="1"].updated').count(), 1)
  assert.equal(await page.locator('[data-record="1"] .batch').count(), 0)
  assert.equal(await second.locator('button[data-person]').count(), 8)
  assert.match(await second.innerText(), /第 1 轮 · 制动中[\s\S]*临时接入/)
  assert.doesNotMatch(await second.innerText(), /状态交换|放行段最小余量/)
  await page.evaluate(() => {
    studio.jump(6.8)
    studio.draw()
  })
  assert.match(await second.innerText(), /4 跳 · 0\.20 s[\s\S]*4\.55 \/ 4\.75 s/)
  await page.screenshot({ path: dir + '/24-制动中接入.png', timeout: 45000 })
  await page.evaluate(() => studio.act('dismiss'))
  const relay = await observe('sea', 20, 14, 51.8, 3)
  const relayText = await relay.innerText()
  assert.match(relayText, /最迟收到停车通知[\s\S]*0\.15 s/)
  assert.match(relayText, /5 跳 · 0\.25 s[\s\S]*51\.05 \/ 51\.30 s/)
  await page.screenshot({ path: dir + '/25-五跳确认.png', timeout: 45000 })
  await page.evaluate(() => studio.act('dismiss'))
  const again = await observe('forest', 20, 22, 6.7, 1)
  assert.match(await again.innerText(), /停车复核筛除时差[\s\S]*8 组/)
  await page.screenshot({ path: dir + '/26-停车能力复核.png', timeout: 45000 })
  console.log('PASS temporary arrival, no stale release, five hops and stop exclusions')
  assert.deepEqual(errors, [])
  console.log('PASS before/after commitment, peer, reset and no-neighbour states')
} finally {
  await browser.close()
}
