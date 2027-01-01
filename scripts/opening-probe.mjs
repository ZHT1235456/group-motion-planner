import assert from 'node:assert/strict'

// Read the bitmap actually handed to the compositor. Animation events or
// a changing clock alone cannot distinguish a frozen screen from motion.
export function observeOpening() {
  const log = (window.introCheck = {
    reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
    enter: [],
    leave: [],
    hold: [],
    phases: {},
    fade: 0,
    gone: 0,
  })
  const changes = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.attributeName === 'class' && m.target.id === 'splash') {
        for (const phase of ['running', 'preparing', 'assembled', 'departing']) {
          if (m.target.classList.contains(phase)) log.phases[phase] ??= performance.now()
        }
      }
      if (m.attributeName === 'class' && m.target.id === 'splash' && m.target.classList.contains('ready')) {
        log.fade ||= performance.now()
        log.width = document.querySelector('#world').width
        log.labels = document.querySelectorAll('#labels button').length
        log.title = m.target.classList.contains('titled')
      }
      if ([...m.removedNodes].some((n) => n.id === 'splash')) {
        log.gone = performance.now()
        changes.disconnect()
      }
    }
  })
  changes.observe(document, { attributes: true, attributeFilter: ['class'], childList: true, subtree: true })
  const canvas = document.createElement('canvas')
  const w = (canvas.width = 320),
    h = (canvas.height = 180)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  window.readOpening = () => {
    const source = document.querySelector('#intro-motion')
    ctx.clearRect(0, 0, w, h)
    ctx.drawImage(source, 0, 0, w, h)
    const pixels = ctx.getImageData(0, 0, w, h).data
    // Track the three pieces in disjoint regions outside the compass.
    const cores = [[], [], []]
    let left = 0,
      right = 0,
      centre = 0,
      high = 0,
      trace = 0
    for (let i = 0; i < w * h; i++) {
      const a = pixels[i * 4 + 3]
      if (!a) continue
      const x = i % w,
        y = Math.floor(i / w)
      trace = (trace + (i + 1) * a) >>> 0
      if (Math.abs(x - w / 2) < 14 && Math.abs(y - h * 0.4) < 13) {
        if (a > 165) centre++
      }
      if (a < 165) continue
      if (a >= 225 && pixels[4 * i + 1] >= 208) {
        if (y < h * 0.25 && x > w * 0.35 && x < w * 0.69) cores[0].push(y / h)
        else if (x < w * 0.407 && y > h * 0.25) cores[1].push(x / w)
        else if (x > w * 0.593 && y > h * 0.25) cores[2].push(1 - x / w)
      }
      if (x < w * 0.32) left++
      if (x > w * 0.68) right++
      if (y < h * 0.22) high++
    }
    const positions = cores.map((values) =>
      values.length >= 2 ? values.reduce((sum, n) => sum + n, 0) / values.length : null,
    )
    return { left, right, centre, high, trace, positions }
  }
  function sample() {
    if (log.gone) return
    const el = document.querySelector('#splash.running:not(.suspended):not(.ready)')
    if (el && !document.hidden) {
      const frame = window.readOpening()
      if (el.classList.contains('departing')) {
        log.leave.push({ ...frame, labels: document.querySelectorAll('#labels button').length })
      } else if (el.classList.contains('assembled')) {
        log.hold.push(frame)
      } else log.enter.push(frame)
    }
    requestAnimationFrame(sample)
  }
  requestAnimationFrame(sample)
}

export function checkOpening(log, name, compositedEntry) {
  assert.ok(log.width > 0 && log.labels === 6 && log.title, 'Missing scene or title')
  assert.ok(log.gone - log.fade >= (log.reduced ? 105 : 320), 'Missing fade')
  const { running, preparing, assembled, departing } = log.phases
  assert.ok(
    assembled && preparing && departing >= assembled && departing >= preparing,
    name + ' incomplete opening sequence',
  )
  if (running)
    console.log(
      'Timing',
      name,
      'preparation start / departure / fade / end from first frame (ms)',
      [preparing, departing, log.fade, log.gone].map((n) => Math.round(n - running)),
    )
  const joined = [...log.hold, ...log.leave.slice(0, 3)].some((f) => f.centre > 58)
  assert.ok(joined, name + ' no assembled mark before departure')
  // No independent bright objects should travel on the paths while the
  // mark holds in the centre, even if loading takes several seconds.
  const settled = log.hold.filter((f) => f.centre > 58)
  assert.ok(
    settled.every((f) => f.left + f.right + f.high < 4),
    name + ' stray lights during hold',
  )
  const counts = []
  for (const [leg, frames] of [
    ['enter', log.enter],
    ['leave', log.leave],
  ]) {
    if (leg === 'leave')
      assert.ok(
        frames.every((f) => f.labels === 6),
        'No 3D scene beneath exit',
      )
    const different = new Set(frames.map((f) => f.trace)).size
    counts.push(different)
    assert.ok(different >= 6, name + ' frozen ' + leg + ' (' + different + ' unique frames)')
    // Require three sizeable silhouettes outside an empty centre.
    const flying =
      leg === 'enter' && compositedEntry
        ? compositedEntry
        : frames.filter(
            (f) =>
              f.centre < 8 &&
              f.left > 18 &&
              f.right > 18 &&
              f.high > 18 &&
              f.positions.every((x) => x !== null),
          )
    assert.ok(flying.length >= 4, name + ' missing three flying pieces on ' + leg)
    const travel = flying[0].positions.map((first, i) => {
      const displacement = (flying.at(-1).positions[i] - first) * (leg === 'enter' ? 1 : -1)
      assert.ok(
        displacement > (i === 0 ? 0.08 : 0.14),
        name + ' insufficient movement of piece ' + i + ' on ' + leg,
      )
      return Math.round(100 * displacement)
    })
    console.log('PASS', name, leg, 'three flying pieces', flying.length, 'frames, travel (%)', travel)
  }
  console.log(
    'PASS',
    name,
    'distinct painted frames in/out',
    counts,
    'fade',
    Math.round(log.fade),
    'gone',
    Math.round(log.gone),
  )
}
