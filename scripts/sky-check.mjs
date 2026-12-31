// A fixed world-space sky can be sliced by the far plane on a shallow orbit.
// Inspect actual WebGL pixels with an unmistakable colour behind the sky.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  channel: 'msedge',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--disable-extensions'],
})
const errors = []
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 500))
  })
  await page.goto('http://127.0.0.1:1420/', { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.studio?.stage && !document.querySelector('#splash'))
  for (const mode of ['sea', 'road', 'forest']) {
    await page.evaluate((mode) => studio.change({ mode, scenario: 'single', count: 20 }), mode)
    await page.waitForFunction(
      (mode) => studio.run.cfg.mode === mode && document.querySelector('#wait').hidden,
      mode,
    )
    const report = await page.evaluate(() => {
      const s = window.studio
      const { scene, renderer, camera, controls } = s.stage
      const sky = scene.children.find((obj) => obj.material?.uniforms?.fogTint)
      s.play(false)
      s.jump(58.4)
      s.stage.orient(0)
      controls.target.set(-1.55, 1, 4.63)
      camera.position.set(126.37, 13.74, 47.14)
      controls.update()

      // Save the real water pass, including its oblique projection.
      let mirror
      const old = sky.onBeforeRender
      sky.onBeforeRender = (_, __, eye) => {
        if (eye !== camera) mirror = eye.clone()
      }
      s.draw()
      sky.onBeforeRender = old

      const isolated = new scene.constructor()
      isolated.background = scene.background.clone().setHex(0xff00ff)
      isolated.add(sky.clone())
      const gl = renderer.getContext()
      const w = 320,
        h = 180
      let holes = 0,
        drift = 0,
        views = 0
      const read = (eye) => {
        renderer.render(isolated, eye)
        const pixels = new Uint8Array(w * h * 4)
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
        for (let j = 0; j < pixels.length; j += 4)
          if (pixels[j] === 255 && pixels[j + 1] === 0 && pixels[j + 2] === 255) holes++
        views++
        return pixels
      }
      renderer.setViewport(0, 0, w, h)
      try {
        const eye = camera.clone()
        const reference = read(eye)
        for (const d of [4, 80, 98, 136, 220, controls.maxDistance]) {
          eye.position
            .copy(controls.target)
            .addScaledVector(camera.getWorldDirection(eye.position.clone()), -d)
          const pixels = read(eye)
          for (let j = 0; j < pixels.length; j++) drift = Math.max(drift, Math.abs(pixels[j] - reference[j]))
        }
        eye.setViewOffset(1280, 720, 182, 62, 1280, 720)
        read(eye)
        if (mirror) read(mirror)

        // The static environment probe has a shorter far plane than the main camera.
        eye.clearViewOffset()
        eye.position.set(0, 1.36, 0)
        eye.aspect = 1
        eye.fov = 90
        eye.far = 489
        eye.updateProjectionMatrix()
        for (const axis of ['x', 'y', 'z'])
          for (const sign of [1, -1]) {
            const target = eye.position.clone()
            target[axis] += sign
            eye.up.set(0, axis === 'y' ? 0 : 1, axis === 'y' ? 1 : 0)
            eye.lookAt(target)
            read(eye)
          }
        return { views, holes, drift, reflection: !!mirror, colours: new Set(reference).size }
      } finally {
        renderer.setViewport(0, 0, innerWidth, innerHeight)
        s.draw()
      }
    })
    console.log(mode, report)
    assert.ok(report.colours > 20, 'Expected a visible sky gradient')
    assert.equal(report.holes, 0, 'Sky coverage is incomplete')
    assert.ok(report.drift <= 1, 'Translating the camera changed sky colours')
    assert.equal(report.reflection, mode === 'sea')
  }
  assert.deepEqual(errors, [])
  console.log(
    'PASS sky coverage at low angles, maximum zoom, off-centre framing, reflections and probe views',
  )
} finally {
  await browser.close()
}
