import assert from 'node:assert/strict'

// Exercise the same public controls in Vite and in a packaged WebView2.
export async function checkSettings(page, screenshots = false) {
  const panel = page.locator('#settings')
  const limits = panel.locator('#limits')
  const key = (name) => page.keyboard.press(name)
  async function checkFit() {
    const size = await panel.locator('.sheet-body').evaluate((body) => ({
      width: body.scrollWidth - body.clientWidth,
      height: body.scrollHeight - body.clientHeight,
      clipped: Array.from(body.querySelectorAll('button, dt, dd'))
        .filter((el) => el.offsetHeight && el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.innerText),
    }))
    assert.deepEqual(size, { width: 0, height: 0, clipped: [] })
  }

  await key('s')
  await panel.waitFor()
  await panel.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  await checkFit()
  // The settings panel uses the same paper, frame, title and shortcut as the other sheets.
  const sheets = await page.locator('.sheet').evaluateAll((items) =>
    items.map((el) => {
      const sheet = getComputedStyle(el)
      const title = getComputedStyle(el.querySelector('.headline'))
      const key = getComputedStyle(el.querySelector('.headline kbd'))
      return [
        sheet.backgroundColor,
        sheet.borderRadius,
        sheet.boxShadow,
        title.padding,
        title.color,
        key.color,
      ]
    }),
  )
  for (const sheet of sheets) assert.deepEqual(sheet, sheets[0])
  const marks = await page.locator('.sheet .choices [aria-pressed="true"]').evaluateAll((items) =>
    items.map((el) => {
      const style = getComputedStyle(el)
      return [style.backgroundColor, style.boxShadow, style.color]
    }),
  )
  assert.equal(marks.length, 6)
  for (const mark of marks) assert.deepEqual(mark, marks[0])
  assert.deepEqual(await panel.locator('.scene-caption small').allTextContents(), ['01', '02', '03'])
  assert.ok(
    await panel
      .locator('#range-title')
      .evaluate(
        (el) =>
          el.offsetHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight)) &&
          el.scrollWidth <= el.clientWidth,
      ),
  )
  const dots = await panel
    .locator('[data-count]')
    .evaluateAll((buttons) =>
      buttons.map((b) => [Number(b.dataset.count), b.querySelectorAll('circle').length]),
    )
  assert.deepEqual(
    dots,
    [4, 6, 8, 12, 16, 20].map((n) => [n, n]),
  )
  const selected = () => panel.locator('[aria-pressed="true"]').allTextContents()
  const before = await selected()
  assert.equal(before.length, 5)
  if (screenshots) {
    await page.screenshot({ path: '.qa/native-settings.png' })
    await panel.screenshot({ path: '.qa/native-settings-panel.png' })
  }
  await panel.locator('[data-action="limits"]').click()
  await limits.waitFor()
  await checkFit()
  assert.match(await limits.innerText(), /非完整约束车辆/)
  assert.equal(await panel.locator('#settings-form').isVisible(), false)
  if (screenshots) await panel.screenshot({ path: '.qa/native-settings-limits.png' })
  await key('Escape')
  assert.ok(await panel.locator('#settings-form').isVisible())
  assert.equal(await limits.isVisible(), false)
  await key('Space')
  await limits.waitFor()
  await panel.locator('[data-action="back-settings"]').click()
  assert.deepEqual(await selected(), before)
  await key('Escape')
  await panel.waitFor({ state: 'hidden' })
  console.log(
    'PASS shared panel style, scene captions, diagram counts, layout, details, Back, Space and Escape',
  )
}
