import { chromium } from 'playwright-core'
import { mkdir } from 'node:fs/promises'
const args = process.argv.slice(2)
const dir = process.env.PREVIEW_DIR || '.qa'
await mkdir(dir, { recursive: true })
const browser = await chromium.launch({
  channel: 'msedge',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--disable-extensions', '--allow-pre-commit-input'],
})
try {
  const w = +(process.env.WIDTH || 1440),
    h = +(process.env.HEIGHT || 900)
  const page = await browser.newPage({ viewport: { width: w, height: h } })
  page.on('pageerror', (e) => console.log('ERROR', e))
  page.on('console', (m) => {
    if (['warning', 'error'].includes(m.type())) console.log(m.text().slice(0, 1700))
  })
  await page.goto('http://127.0.0.1:1420', { waitUntil: 'domcontentloaded', timeout: 45000 })
  await page.waitForFunction(() => window.studio?.stage.actors?.length, undefined, { timeout: 45000 })
  await page.evaluate(() => window.studio.play(false))
  console.log(
    await page.evaluate(() => [
      window.studio.stage.renderer.info.render,
      window.studio.stage.renderer.info.memory,
    ]),
  )
  for (const shot of args) {
    const [name, t, view, chosen, mode = 'road', panel, scenario = 'chain', n = '6'] = shot.split(',')
    const count = Number(n)
    await page.evaluate(
      ([mode, scenario, count]) => window.studio.change({ mode, scenario, count }),
      [mode, scenario, count],
    )
    await page.waitForFunction(
      ([m, s, c]) =>
        window.studio.run.cfg.mode === m &&
        window.studio.run.cfg.scenario === s &&
        window.studio.run.cfg.count === c,
      [mode, scenario, count],
    )
    await page.evaluate(
      ({ t, view, chosen, clean, panel }) => {
        const studio = window.studio,
          s = studio.stage
        studio.play(false)
        studio.act('dismiss')
        if (clean && !document.querySelector('#app').classList.contains('clean'))
          document.querySelector('[data-action=hide]').click()
        studio.jump(+t || 0)
        if (panel) studio.act(panel)
        studio.select(chosen ? Number(chosen) : -1)
        studio.draw()
        if (view?.startsWith('follow')) s.focus = Number(view.slice(6)) || 0
        s.setCamera(view?.startsWith('follow') ? 'follow' : view || 'orbit', true)
        studio.draw()
        if (view?.startsWith('hero') || view?.startsWith('front')) {
          s.focus = +view.replace(/\D/g, '') || 0
          s.setCamera('orbit', true)
          s.orient(s.azimuth)
          const actor = s.actors[s.focus]
          const a = actor.yaw + (view.startsWith('hero') ? 0.92 : 2.38)
          const air = s.mode === 'forest'
          const radius = air ? 2.3 : 6.25
          const target = actor.root.position.clone()
          target.y += air ? 0 : s.mode === 'sea' ? 0.97 : 0.89
          s.controls.target.copy(target)
          s.camera.position.set(
            target.x - radius * Math.sin(a),
            target.y + (air ? 0.75 : 1.93),
            target.z - radius * Math.cos(a),
          )
          s.camera.lookAt(target)
          studio.draw()
        }
      },
      { t, view, chosen, panel, clean: process.env.CLEAN === '1' },
    )

    await page.waitForTimeout(650)
    if (process.env.PREVIEW_STATS === '1')
      console.log(
        name,
        await page.evaluate(() => {
          const stage = window.studio.stage
          const positions = stage.actors.map((a, i) => stage.screen(i))
          const visible = [...document.querySelectorAll('#labels button:not([hidden])')].map((q) =>
            q.getBoundingClientRect(),
          )
          const overlap = visible.flatMap((a, i) =>
            visible
              .slice(i + 1)
              .filter((b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top),
          ).length
          return {
            view: stage.camera.position.toArray().map(Math.round),
            tags: visible.length,
            overlap,
            visible: positions.filter((q) => q.visible).length,
            contacts: document.querySelectorAll('.contact:not([hidden]) button:not([hidden])').length,
          }
        }),
      )
    if (process.env.PREVIEW_JPEG === '1') {
      await page.screenshot({ type: 'jpeg', quality: 94, path: dir + '/' + name + '.jpg', timeout: 45000 })
    } else await page.screenshot({ path: dir + '/' + name + '.png', timeout: 45000 })
  }
} finally {
  await browser.close()
}
