import { animate, type Control, type Cue, type Start } from './opening-loop'

// A foreground paint must separate the opening, initial WebGL draw and exit.
function painted() {
  return new Promise<void>((resolve) => {
    let visible = false
    function frame() {
      if (visible && !document.hidden) return resolve()
      visible = !document.hidden
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
}

export async function playOpening(
  splash: HTMLElement,
  textures: Promise<void>,
  drawScene: () => void | Promise<void>,
) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const view = () => ({
    width: innerWidth,
    height: innerHeight,
    ratio: Math.min(devicePixelRatio, 2, 2560 / Math.max(innerWidth, innerHeight)),
    reduced: motion.matches,
  })
  let canvas = splash.querySelector<HTMLCanvasElement>('#intro-motion')!
  let worker: Worker | undefined
  let control: (message: Control) => void = () => {}
  let watchdog: number | undefined
  let sceneReady = false
  let resolveStart!: () => void, resolveArrival!: () => void, resolveExit!: () => void
  const prepare = new Promise<void>((resolve) => {
    resolveStart = resolve
  })
  const arrival = new Promise<void>((resolve) => {
    resolveArrival = resolve
  })
  const exit = new Promise<void>((resolve) => {
    resolveExit = resolve
  })
  function cue(value: Cue) {
    if (value === 'first') {
      window.clearTimeout(watchdog)
      splash.classList.add('running')
    }
    if (value === 'title') splash.classList.add('titled')
    // The worker can finish the flight while the main thread builds the
    // scene. A main-thread fallback must finish its own drawing first.
    if (value === 'prepare' && worker) resolveStart()
    if (value === 'assembled') {
      splash.classList.add('assembled')
      resolveStart()
      resolveArrival()
      if (sceneReady) control({ type: 'depart' })
    }
    if (value === 'departed') resolveExit()
  }
  function resize() {
    control({ type: 'view', view: view() })
  }
  function visibility() {
    splash.classList.toggle('suspended', document.hidden)
    control({ type: document.hidden ? 'pause' : 'resume' })
  }
  function fallback() {
    window.clearTimeout(watchdog)
    worker?.terminate()
    worker = undefined
    // A transferred HTMLCanvasElement cannot be reclaimed by getContext().
    const fresh = canvas.cloneNode(false) as HTMLCanvasElement
    canvas.replaceWith(fresh)
    canvas = fresh
    try {
      control = animate(canvas, view(), cue)
      visibility()
    } catch {
      // Failure to create a 2D surface must not block the simulation.
      cue('title')
      resolveStart()
      resolveArrival()
      resolveExit()
    }
  }
  try {
    await painted()
    window.addEventListener('resize', resize)
    motion.addEventListener('change', resize)
    document.addEventListener('visibilitychange', visibility)
    try {
      const thread = new Worker(new URL('./opening.worker.ts', import.meta.url), { type: 'module' })
      worker = thread
      const offscreen = canvas.transferControlToOffscreen()
      control = (message) => thread.postMessage(message)
      thread.onmessage = ({ data }: MessageEvent<Cue>) => {
        if (thread === worker) cue(data)
      }
      thread.onerror = (event) => {
        event.preventDefault()
        if (thread === worker) fallback()
      }
      thread.postMessage({ type: 'start', canvas: offscreen, view: view() } satisfies Start, [offscreen])
      // Some embedded WebViews expose OffscreenCanvas without worker rAF.
      watchdog = window.setTimeout(fallback, 1200)
    } catch {
      fallback()
    }
    await Promise.all([prepare, textures])
    splash.classList.add('preparing')
    await painted()
    await drawScene()
    // Leave as soon as both the assembled mark and the road are painted.
    await arrival
    await painted()
    sceneReady = true
    splash.classList.add('departing')
    control({ type: 'depart' })
    await exit
    await painted()
    splash.classList.add('ready')
    await Promise.allSettled(splash.getAnimations().map((a) => a.finished))
    splash.remove()
  } finally {
    window.clearTimeout(watchdog)
    control({ type: 'stop' })
    worker?.terminate()
    window.removeEventListener('resize', resize)
    motion.removeEventListener('change', resize)
    document.removeEventListener('visibilitychange', visibility)
  }
}
