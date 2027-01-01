import './ui/style.css'
import './ui/settings.css'
import { playOpening } from './ui/opening'
import { preloadSurfaces } from './world/materials'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { icon, markup } from './ui/layout'
import type { Icon } from './ui/layout'
import { Records, visibleRecords, activeRecord } from './ui/records'
import { DynamicsDisplay } from './ui/dynamics'
import type { Scenario } from './simulation/encounters.ts'
import { Radar } from './ui/radar'
import { elevation } from './ui/drawings'
import { ContactLayer } from './ui/contact'
import { Stage } from './world/stage'
import type { Layers } from './world/stage'
import { modes, specs, ids, motionLimits, palettes, maxAgents, minAgents } from './simulation/scenes.ts'
import type { Mode } from './simulation/scenes.ts'
import { liveSimulation, phaseText, bitCount } from './simulation/planner.ts'
import { NativeSimulation } from './simulation/native.ts'
import type { Options, Sample, LiveSimulation } from './simulation/planner.ts'

const get = <E extends HTMLElement = HTMLElement>(query: string) => document.querySelector<E>(query)!
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)]
const btn = (name: string) => get<HTMLButtonElement>('[data-action="' + name + '"]')
function label(el: HTMLElement, value: string) {
  if (el.textContent !== value) el.textContent = value
}
function pressed(el: HTMLElement, value: boolean) {
  if (el.getAttribute('aria-pressed') !== String(value)) el.setAttribute('aria-pressed', String(value))
}
function glyph(button: HTMLElement, key: Icon, tip: string, size = 19) {
  button.innerHTML = icon(key, size)
  button.dataset.hint = tip
  button.setAttribute('aria-label', tip)
}
const native = isTauri()
const win = native ? getCurrentWindow() : null
const app = get('#app'),
  world = get<HTMLCanvasElement>('#world')
app.innerHTML = markup(native)
const hudRegions = all('header > div, .readings, .instrument')
const records = new Records()
const dynamics = new DynamicsDisplay()
const contact = new ContactLayer(get('#contact-layer'))
const radar = new Radar(get('#radar canvas'))
const summary = get('#summary'),
  detail = get('.agent-card')
const layers: Layers = { tags: true, trails: true, paths: false, radio: 'auto', range: false, map: true }
const names = { road: '无人车', sea: '无人船', forest: '无人机' }
const moves = { road: '自主行驶', sea: '自主航行', forest: '自主飞行' }
let stage: Stage,
  run: LiveSimulation | NativeSimulation,
  frame: Sample[] = []
let cfg: Options = { mode: 'road', count: 6, range: 18, scenario: 'chain' }
let playing = true,
  rate = 1,
  time = 0,
  dimmed = false,
  clean = false,
  loading = false
let prior = 0,
  dirty = 2,
  inactivity = 0
let labels: HTMLElement[] = [],
  noteTimer = 0,
  hasFullscreen = false
let lastFollow: boolean | undefined
let panel = ''
const labelSides = new WeakMap<HTMLElement, { dx: number; dy: number; originY: number }>()
const labelSteps = [23, 63, 104]
  .flatMap((x, column) =>
    [-17, -43, -69, -95, 54, 80, 106, 132].map((y) => ({
      x,
      y,
      cost: column * 7 + (y < 0 ? (-y - 17) / 6 : 10 + (y - 54) / 6),
    })),
  )
  .sort((a, b) => a.cost - b.cost)
const invalidate = () => {
  dirty = 3
}
function notify(value: string, delay = 2300) {
  const el = get('#notification')
  el.hidden = false
  el.textContent = value
  window.clearTimeout(noteTimer)
  noteTimer = window.setTimeout(() => {
    el.hidden = true
  }, delay)
}
// All HUD elements fade out as one layer. The 3D view keeps running.
function wake() {
  window.clearTimeout(inactivity)
  if (clean) return
  if (dimmed) {
    dimmed = false
    app.classList.remove('idle')
    document.body.classList.remove('quiet')
    invalidate()
  }
  if (panel || loading) return
  inactivity = window.setTimeout(() => {
    if (clean || panel || loading) return
    dimmed = true
    app.classList.add('idle')
    document.body.classList.add('quiet')
    invalidate()
  }, 2800)
}
function reservePanel() {
  stage.setSheetInset(panel ? window.innerWidth - get('#' + panel).getBoundingClientRect().left + 12 : 0)
}
function settingsPage(details: boolean, focus = true) {
  const settings = get('#settings')
  const list = get('#limits')
  get('#settings-form').hidden = details
  list.hidden = !details
  settings.classList.toggle('show-limits', details)
  label(get('#settings h2'), details ? '动力学与运动限制' : '仿真设置')
  get('#settings .sheet-body').scrollTop = 0
  if (focus) btn(details ? 'back-settings' : 'limits').focus()
}
function showPanel(which = '') {
  if (which === 'settings') settingsPage(false, false)
  panel = which
  app.dataset.panel = which
  invalidate()
  for (const s of all('.sheet')) {
    s.hidden = s.id !== which
    btn(s.id).setAttribute('aria-expanded', String(!s.hidden))
  }
  reservePanel()
  wake()
}
function updatePlay() {
  const button = btn('play')
  glyph(
    button,
    playing ? 'pause' : run.done ? 'reset' : 'play',
    playing ? '暂停仿真  空格' : run.done ? '重新仿真  空格' : '继续仿真  空格',
  )
  button.dataset.running = String(playing)
  const stopped = run.done && run.latest.some((q) => q.phase === 'blocked')
  label(get('#run-state'), playing ? '运行中' : stopped ? '受阻停车' : run.done ? '已完成' : '已暂停')
  label(get('#rate'), rate + '×')
  app.dataset.running = playing ? 'active' : run.done ? 'done' : 'paused'
  btn('reset').hidden = run.done
  all('[data-rate]').forEach((o) => pressed(o, Number(o.dataset.rate) === rate))
}
// Run a short burst of commands in input order even if a reset or scene
// change is still waiting on the native planner.
const inputs: (() => void)[] = []
function readyForInput() {
  loading = false
  wake()
  while (!loading && inputs.length) inputs.shift()!()
}
async function restart() {
  if (loading) return
  loading = true
  try {
    run = native ? await NativeSimulation.create(cfg, run.routes) : liveSimulation(cfg, run.routes)
    records.reset()
    time = 0
    playing = true
    prior = performance.now()
    updatePlay()
    invalidate()
  } catch (err) {
    console.error(err)
    notify(String(err), 5000)
  } finally {
    readyForInput()
  }
}
function play(next: boolean) {
  if (next && run.done) restart()
  else {
    playing = next
    updatePlay()
    invalidate()
  }
}
function select(i: number, follow = false) {
  const old = stage.focus
  if (i < 0 || i >= cfg.count) {
    stage.focus = -1
    if (stage.cameraMode === 'follow') stage.setCamera('orbit')
  } else {
    stage.focus = i
    if (follow || (old !== i && stage.cameraMode === 'follow')) stage.setCamera('follow')
  }
  invalidate()
}
function followCamera() {
  if (stage.cameraMode === 'follow') stage.setCamera('orbit')
  else select(stage.focus < 0 ? 0 : stage.focus, true)
  invalidate()
}
function applyControls() {
  all('[data-mode]').forEach((o) => pressed(o, o.dataset.mode === cfg.mode))
  all('[data-scenario]').forEach((o) => pressed(o, o.dataset.scenario === cfg.scenario))
  all('[data-count]').forEach((o) => pressed(o, Number(o.dataset.count) === cfg.count))
  label(get('#agent-count'), String(cfg.count))
  get<HTMLButtonElement>('[data-delta="-1"]').disabled = cfg.count <= minAgents
  get<HTMLButtonElement>('[data-delta="1"]').disabled = cfg.count >= maxAgents
  all('[data-range]').forEach((o) => pressed(o, Number(o.dataset.range) === cfg.range))
  all('[data-links]').forEach((o) => pressed(o, o.dataset.links === layers.radio))
  all('[data-layer]').forEach((el) => {
    const k = el.dataset.layer as keyof Layers
    el.setAttribute('aria-checked', String(layers[k]))
  })
  get('#radar').hidden = !layers.map
  app.classList.toggle('no-map', !layers.map)
  get('#labels').hidden = !layers.tags
  const m = motionLimits(cfg.mode, cfg.range)
  dynamics.configure(cfg.mode, m)
  invalidate()
}
async function setup(next: Options, initial?: NativeSimulation) {
  const fresh = !run || run.cfg.mode !== next.mode || run.cfg.scenario !== next.scenario
  // Radio range and population only change timing or the number of routes.
  const priorRoutes = fresh ? undefined : run.routes
  const computed =
    initial ?? (native ? await NativeSimulation.create(next, priorRoutes) : liveSimulation(next, priorRoutes))
  if (fresh) stage.load(computed)
  else stage.configure(computed)
  run = computed
  cfg = next
  time = 0
  playing = true
  records.reset()
  const scene = specs[cfg.mode]
  app.dataset.scene = cfg.mode
  const profile = elevation(cfg.mode)
  get('#unit-art').innerHTML = profile
  get('#limits-art').innerHTML = profile
  label(get('#scene-en'), { road: 'Country Roads', sea: 'Coastal Reefs', forest: 'Forest Flight' }[cfg.mode])
  label(get('#scenario'), cfg.scenario === 'chain' ? '连续交会' : '单点交汇')
  label(get('#agent-unit'), scene.unit)
  label(get('#map-range'), cfg.range + ' m')
  label(get('#scene-index'), '0' + (modes.indexOf(cfg.mode) + 1))
  label(get('#scene-kind'), scene.code)
  label(get('#scene-name'), scene.name)
  const tags = get('#labels')
  tags.replaceChildren()
  labels = run.routes.map((_, i) => {
    const tag = document.createElement('button')
    tag.innerHTML =
      '<i></i><span>' +
      ids[i] +
      '</span><svg width="1" height="1" aria-hidden="true"><path stroke="currentColor" fill="none"/><circle r="1.75" fill="currentColor"/></svg>'
    tag.style.setProperty('--color', palettes[i])
    tag.dataset.id = String(i)
    tag.setAttribute('aria-label', names[cfg.mode] + ' ' + ids[i])
    tags.append(tag)
    return tag
  })
  updatePlay()
  applyControls()
  draw(0)
  prior = performance.now()
}
async function change(next: Partial<Options>) {
  if (loading) return
  const nextCfg = { ...cfg, ...next }
  if (
    nextCfg.mode === cfg.mode &&
    nextCfg.range === cfg.range &&
    nextCfg.count === cfg.count &&
    nextCfg.scenario === cfg.scenario
  )
    return
  if (nextCfg.mode !== cfg.mode) showPanel()
  // Small population/range adjustments reuse the current environment.
  // Keep the controls in place without flashing a loading overlay.
  loading = true
  try {
    if (nextCfg.mode !== cfg.mode || nextCfg.scenario !== cfg.scenario) {
      get('#wait').hidden = false
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      )
    }
    await setup(nextCfg)
  } catch (err) {
    console.error(err)
    notify(String(err), 5000)
  } finally {
    get('#wait').hidden = true
    readyForInput()
  }
}
// Label coordinates are bottom centres. The SVG leader always ends at
// the projected body, even when a dense crossing needs a second column.
function updateLabels(blocks: DOMRect[]) {
  if (!layers.tags) return []
  const used: { x: number; y: number }[] = []
  const anchors = frame.map((_, i) => stage.screen(i))
  const marks =
    layers.radio === 'off' || panel || stage.cameraMode === 'follow'
      ? []
      : visibleRecords(run.meetings, time)
          .filter((m, _, events) => activeRecord(m, events, time))
          .map((m) => stage.project(m.conflict.x, m.conflict.y + 0.12, m.conflict.z))
          .filter((p) => p.visible)
  const indices = frame.map((_, i) => i).sort((i, j) => +(j === stage.focus) - +(i === stage.focus))
  const top = stage.cameraMode === 'top'
  const originY = top ? -21 : -4
  const tight = stage.height <= 840
  const inset = panel
    ? Math.min(stage.width * 0.405, stage.width - get('#' + panel).getBoundingClientRect().left + 10)
    : 0
  const edge = stage.width - inset
  for (const i of indices) {
    const tag = labels[i],
      p = anchors[i],
      chosen = i === stage.focus
    if (
      !p.visible ||
      p.y < 56 ||
      p.y > stage.height + 6 ||
      p.x < 12 ||
      p.x > edge - 12 ||
      (chosen && stage.cameraMode === 'follow')
    ) {
      tag.hidden = true
      continue
    }
    let best = Infinity,
      dx = 23,
      dy = -17
    const previous = labelSides.get(tag)
    for (const side of [1, -1]) {
      for (const step of labelSteps) {
        const tx = side * step.x,
          ty = step.y + (top && step.y < 0 ? -18 : 0)
        const x = p.x + tx,
          y = p.y + ty
        let score = step.cost + (side < 0 ? 1 : 0) - (previous?.dx === tx && previous.dy === ty ? 3.2 : 0)
        if (score >= best) continue
        if (x < 24 || x > edge - 24 || y < 29 || y > stage.height - 8) score += 10000
        if (blocks.some((b) => x > b.left - 26 && x < b.right + 26 && y > b.top - 8 && y < b.bottom + 30))
          score += 600
        if (used.some((a) => Math.abs(a.x - x) < 44 && Math.abs(a.y - y) < 26)) score += 2000
        if (score >= best) continue
        if (marks.some((a) => Math.abs(a.x - x) < 43 && Math.abs(a.y - y + 11) < 34)) score += 50
        if (
          anchors.some(
            (a, j) => i !== j && a.visible && Math.abs(a.x - x) < 30 && a.y > y - 45 && a.y < y + 8,
          )
        )
          score += 32
        // A long line through an existing label is hard to trace.
        if (
          step.cost > 3 &&
          used.some((a) => {
            const u = Math.max(
              0,
              Math.min(1, ((a.x - p.x) * tx + (a.y - 11 - p.y) * (ty - 11)) / (tx * tx + (ty - 11) ** 2)),
            )
            return Math.abs(a.x - p.x - tx * u) < 21 && Math.abs(a.y - 11 - p.y - (ty - 11) * u) < 12
          })
        )
          score += 24
        if (score < best) {
          best = score
          dx = tx
          dy = ty
        }
      }
    }
    const x = p.x + dx,
      y = p.y + dy
    if (previous?.dx !== dx || previous.dy !== dy || previous.originY !== originY) {
      labelSides.set(tag, { dx, dy, originY })
      const below = dy > 0
      const line = tag.querySelector('svg')!
      line.style.top = below ? '0' : '100%'
      const tx = -dx,
        ty = originY - dy + (below ? (tight ? 21 : 22) : 0)
      line.querySelector('path')!.setAttribute('d', `M${Math.sign(tx) * 10} 0 L${tx} ${ty}`)
      line.querySelector('circle')!.setAttribute('cx', String(tx))
      line.querySelector('circle')!.setAttribute('cy', String(ty))
    }
    tag.hidden = false
    used.push({ x, y })
    tag.style.transform = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0) translate(-50%,-100%)'
    if (tag.dataset.phase !== frame[i].phase) tag.dataset.phase = frame[i].phase
    tag.classList.toggle('chosen', chosen)
    tag.classList.toggle('arrived', frame[i].phase === 'done')
  }
  return used
}
function updateStatus() {
  const selected = stage.focus,
    follow = stage.cameraMode === 'follow'
  pressed(btn('top'), stage.cameraMode === 'top')
  pressed(btn('follow'), follow)
  summary.hidden = selected >= 0
  detail.hidden = !summary.hidden
  pressed(btn('home'), stage.cameraMode === 'orbit')
  const entries = visibleRecords(run.meetings, time)
  const blocks = hudRegions.map((el) => el.getBoundingClientRect())
  const labelPositions = updateLabels(blocks)
  contact.update(
    stage,
    entries,
    cfg,
    time,
    frame,
    labelPositions,
    layers.radio,
    panel,
    clean || dimmed,
    blocks,
  )
  if (app.dataset.camera !== stage.cameraMode) app.dataset.camera = stage.cameraMode
  label(get('#meeting-count'), String(entries.length))
  if (panel === 'history') records.draw(entries, time, selected, cfg)
  const n = frame.filter((q) => q.phase === 'done').length
  const members = frame.filter((q) => q.phase === 'share').length
  const status =
    n === cfg.count
      ? '全部抵达'
      : members
        ? `${members} ${specs[cfg.mode].unit}协商中`
        : frame.some((q) => q.phase === 'brake' || q.phase === 'relay')
          ? '减速避让'
          : frame.some((q) => q.phase === 'queue' || q.phase === 'joint')
            ? '协同通行'
            : moves[cfg.mode]
  const negotiating = members > 0 || frame.some((q) => q.phase === 'brake' || q.phase === 'relay')
  app.classList.toggle('in-contact', negotiating)
  const stopped = frame.filter((q) => q.phase === 'blocked').length
  label(get('#activity'), stopped ? stopped + ' ' + specs[cfg.mode].unit + '受阻停车' : status)
  label(get('#arrivals'), n + ' / ' + cfg.count)
  if (selected < 0) return
  const q = frame[selected]
  dynamics.update(q, time)
  label(get('#agent-name'), names[cfg.mode] + ' ' + ids[selected])
  label(get('#agent-state'), q.phase === 'travel' ? moves[cfg.mode] : phaseText[q.phase])
  detail.style.setProperty('--unit', palettes[selected])
  get('#agent-color').style.background = palettes[selected]
  const data = get('#agent-data')
  const outputs = data.querySelectorAll('span')
  const speed = q.speed.toFixed(1)
  if (outputs[0].dataset.value !== speed) {
    outputs[0].dataset.value = speed
    outputs[0].innerHTML = speed + ' <em>m/s</em>'
  }
  label(outputs[1], String(bitCount(q.peers)))
  label(outputs[2], bitCount(q.known) + ' / ' + cfg.count)
  label(outputs[3], entries.filter((m) => m.members.includes(selected)).length + ' 轮')
  if (lastFollow !== follow) {
    const b = btn('follow-agent')
    b.innerHTML = icon(follow ? 'orbit' : 'follow', 16) + (follow ? '退出跟随' : '跟随视角')
    pressed(b, follow)
    lastFollow = follow
  }
}
function draw(delta: number) {
  if (playing && run instanceof NativeSimulation) time = run.prepare(time, rate)
  frame = run.advance(time)
  if (run.done && time >= run.time && playing) {
    time = run.time
    play(false)
  }
  stage.render(frame, time, delta, layers, clean || dimmed)
  if (clean || dimmed) return
  updateStatus()
  if (layers.map && !panel) radar.draw(run, frame, stage.azimuth, stage.focus)
}
function loopFrame(now: number) {
  const delta = Math.min(0.1, Math.max(0, (now - prior) / 1000))
  prior = now
  if (!loading && !document.hidden) {
    if (playing) time += delta * rate
    if (playing || dirty > 0 || stage.moving) {
      if (dirty > 0) dirty--
      try {
        draw(delta)
      } catch (err) {
        console.error(err)
        playing = false
        // A declined step is atomic. Resume rendering from the accepted
        // physical time instead of retrying the invalid future while paused.
        time = run.time
        frame = run.latest
        dirty = 0
        updatePlay()
        wake()
        notify(String(err), 5000)
      }
    }
  }
  requestAnimationFrame(loopFrame)
}
async function syncWindow() {
  hasFullscreen = win ? await win.isFullscreen() : Boolean(document.fullscreenElement)
  glyph(
    btn('fullscreen'),
    hasFullscreen ? 'minimize' : 'maximize',
    hasFullscreen ? '退出全屏  F11' : '全屏  F11',
  )
}
async function windowSize(full: boolean) {
  try {
    if (win) await win.setFullscreen(full)
    else if (full) await document.documentElement.requestFullscreen()
    else if (document.fullscreenElement) await document.exitFullscreen()
    await syncWindow()
  } catch {
    notify('当前窗口无法切换全屏')
  }
}
function act(action: string) {
  if (action === 'limits' || action === 'back-settings') {
    settingsPage(action === 'limits')
    return
  }
  if (['layers', 'settings', 'help', 'history'].includes(action)) {
    if (clean) act('hide')
    showPanel(panel === action ? '' : action)
    return
  }
  if (
    action !== 'default' &&
    !(
      panel === 'history' &&
      [
        'play',
        'reset',
        'home',
        'top',
        'follow',
        'follow-agent',
        'deselect',
        'prev-agent',
        'next-agent',
        'fullscreen',
      ].includes(action)
    )
  )
    showPanel()
  switch (action) {
    case 'play':
      play(!playing)
      break
    case 'reset':
      restart()
      break
    case 'home':
      stage.setCamera('orbit')
      break
    case 'top':
      stage.setCamera(stage.cameraMode === 'top' ? 'orbit' : 'top')
      break
    case 'follow':
    case 'follow-agent':
      followCamera()
      break
    case 'deselect':
      select(-1)
      break
    case 'prev-agent':
      select(stage.focus < 0 ? cfg.count - 1 : (stage.focus + cfg.count - 1) % cfg.count)
      break
    case 'next-agent':
      select((stage.focus + 1) % cfg.count)
      break
    case 'default':
      rate = 1
      updatePlay()
      change({ count: 6, range: 18, scenario: 'chain' })
      break
    case 'hide':
      clean = !clean
      app.classList.toggle('clean', clean)
      document.body.classList.toggle('quiet', clean)
      wake()
      break
    case 'fullscreen':
      void windowSize(!hasFullscreen)
      break
    case 'quit':
      void win?.close()
      break
  }
  invalidate()
}
function bind() {
  for (const event of [
    'pointermove',
    'pointerdown',
    'pointerup',
    'wheel',
    'keydown',
    'focusin',
    'touchstart',
  ]) {
    window.addEventListener(event, wake, { capture: true, passive: true })
  }
  app.addEventListener('click', function click(e) {
    const control = (e.target as HTMLElement).closest('button')
    if (!control) return
    if (loading && control.dataset.action !== 'quit') {
      inputs.push(() => {
        if (control.isConnected) click.call(app, e)
      })
      return
    }
    const d = control.dataset
    if (d.scenario) change({ scenario: d.scenario as Scenario })
    if (d.contact) act('history')
    if (d.person) select(+d.person, e.detail >= 2)
    if (d.mode) change({ mode: d.mode as Mode })
    if (d.action) act(d.action)
    if (d.id) select(+d.id, e.detail >= 2)
    if (d.count) change({ count: +d.count })
    if (d.delta) change({ count: Math.min(maxAgents, Math.max(minAgents, cfg.count + Number(d.delta))) })
    if (d.range) change({ range: +d.range })
    if (d.rate) {
      rate = +d.rate
      updatePlay()
    }
    if (d.links) {
      layers.radio = d.links as Layers['radio']
      applyControls()
    }
    if (d.layer) {
      const key = d.layer as Exclude<keyof Layers, 'radio'>
      layers[key] = !layers[key]
      if (key === 'range' && layers.range && stage.focus < 0) select(0)
      applyControls()
    }
    if (e.detail > 0) control.blur()
  })
  radar.bindHeading((bearing) => {
    stage.orient(bearing)
    invalidate()
  })
  radar.canvas.addEventListener('click', (e) => {
    const id = radar.pick(e)
    if (id >= 0) select(id, e.detail >= 2)
  })
  let pointer: { x: number; y: number; drag: boolean } | null = null
  world.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    if (panel) {
      showPanel()
      return
    }
    pointer = { x: e.clientX, y: e.clientY, drag: false }
    if (stage.cameraMode === 'follow') world.setPointerCapture(e.pointerId)
    invalidate()
  })
  world.addEventListener('pointermove', (e) => {
    if (!pointer || !(e.buttons & 1)) return
    if (Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y) > 4) pointer.drag = true
    if (pointer.drag && stage.cameraMode === 'follow') {
      stage.turnFollow(e.movementX, e.movementY)
      invalidate()
    }
  })
  world.addEventListener('pointerup', (e) => {
    if (pointer && !pointer.drag && !clean && e.button === 0) {
      const id = stage.pick(e.clientX, e.clientY)
      if (id >= 0 || stage.cameraMode !== 'follow') select(id)
    }
    pointer = null
  })
  world.addEventListener('dblclick', (e) => {
    const id = stage.pick(e.clientX, e.clientY)
    if (id >= 0) select(id, true)
  })
  world.addEventListener(
    'wheel',
    (e) => {
      if (stage.cameraMode === 'follow') {
        stage.zoom(e.deltaY > 0 ? 1.12 : 0.89)
        invalidate()
      }
    },
    { passive: true },
  )
  stage.controls.addEventListener('change', invalidate)
  window.addEventListener('resize', () => {
    stage.resize()
    reservePanel()
    invalidate()
  })
  document.addEventListener('visibilitychange', () => {
    prior = performance.now()
    invalidate()
  })
  document.addEventListener('fullscreenchange', () => void syncWindow())
  window.addEventListener('contextmenu', (e) => e.preventDefault())
  window.addEventListener('keydown', function shortcut(e) {
    if (e.altKey || e.metaKey || e.ctrlKey || e.repeat) return
    if (loading) {
      if (e.code === 'Space' || e.code === 'F11') e.preventDefault()
      inputs.push(() => shortcut.call(window, e))
      return
    }
    if (e.code === 'Escape') {
      if (panel === 'settings' && !get('#limits').hidden) settingsPage(false)
      else if (panel) showPanel()
      else if (clean) act('hide')
      else if (stage.cameraMode === 'follow') act('follow')
      else if (stage.focus >= 0) select(-1)
      else if (hasFullscreen) void windowSize(false)
    } else if (e.code === 'Space') {
      if (e.target instanceof Element && e.target.closest('#settings button')) return
      act('play')
    } else if (e.code === 'KeyF') act('follow')
    else if (e.code === 'KeyR') act('reset')
    else if (e.code === 'KeyV') act('top')
    else if (e.code === 'KeyH') act('hide')
    else if (e.code === 'KeyL') act('layers')
    else if (e.code === 'F11') act('fullscreen')
    else if (e.code === 'KeyG') act('history')
    else if (e.key === '?' || e.key === '？') act('help')
    else if (e.code === 'KeyS') act('settings')
    else if (e.code === 'BracketLeft' || e.code === 'BracketRight')
      act(e.code === 'BracketLeft' ? 'prev-agent' : 'next-agent')
    else if (/^Digit[123]$/.test(e.code)) change({ mode: modes[Number(e.code.slice(-1)) - 1] })
    else return
    e.preventDefault()
  })
}
async function start() {
  const splash = get('#splash')
  try {
    // Prepare only the starting snapshot during the intro. The worker stays
    // idle until the first scene draw requests the next physics interval.
    let initial: NativeSimulation | undefined
    const assets = Promise.all([preloadSurfaces(), native ? NativeSimulation.create(cfg) : undefined]).then(
      ([, ready]) => {
        initial = ready
      },
    )
    await playOpening(splash, assets, async () => {
      stage = new Stage(world)
      await setup(cfg, initial)
    })
    bind()
    wake()
    void syncWindow()
    if (import.meta.env.DEV && !native) {
      Object.assign(window, {
        studio: {
          stage,
          get run() {
            return run
          },
          get frame() {
            return frame
          },
          get time() {
            return time
          },
          get playing() {
            return playing
          },
          change,
          select,
          play,
          act,
          jump: (to: number) => {
            if (to < time) run = liveSimulation(cfg, run.routes)
            time = to
            frame = run.advance(to)
            if (run.done) time = run.time
            wake()
            invalidate()
          },
          wake,
          draw: () => draw(1),
        },
      })
    }
    requestAnimationFrame(() => {
      prior = performance.now()
      requestAnimationFrame(loopFrame)
    })
  } catch (err) {
    console.error(err)
    splash.className = 'fault'
    splash.innerHTML = '<img src="/mark.svg" alt=""><strong>仿真初始化失败</strong><p></p>'
    splash.querySelector('p')!.textContent =
      err instanceof Error ? err.message : '请确认系统启用了 WebGL 2 和硬件加速。'
  }
}
requestAnimationFrame(start)
