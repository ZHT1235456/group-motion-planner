import { createArt, type OpeningView } from './opening-art'

export type Cue = 'first' | 'title' | 'prepare' | 'assembled' | 'departed'
export type Control = { type: 'view'; view: OpeningView } | { type: 'pause' | 'resume' | 'depart' | 'stop' }
export type Start = { type: 'start'; view: OpeningView; canvas: OffscreenCanvas }

export function animate(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  initial: OpeningView,
  notify: (cue: Cue) => void,
) {
  const ctx = canvas.getContext('2d')
  if (!ctx || !('arc' in ctx)) throw new Error('Opening canvas unavailable')
  const paint = createArt(ctx)
  let view = initial
  function resize(next: OpeningView) {
    view = next
    canvas.width = Math.round(view.width * view.ratio)
    canvas.height = Math.round(view.height * view.ratio)
  }
  resize(initial)
  const duration = 0.95,
    departure = 0.7
  let frame = 0,
    previous = 0,
    elapsed = 0,
    released = -1
  let first = true,
    titled = false,
    preparing = false,
    assembled = false,
    paused = false
  function tick(stamp: number) {
    // Don't skip the flight when a frame takes longer than usual.
    if (previous) elapsed += Math.max(0, Math.min(50, stamp - previous)) / 1000
    previous = stamp
    const arrival = Math.min(1, elapsed / duration)
    const exit = released < 0 ? 0 : Math.min(1, (elapsed - released) / departure)
    paint(view, elapsed, arrival, exit)
    if (first) {
      first = false
      notify('first')
    }
    if (!titled && arrival >= 0.4) {
      titled = true
      notify('title')
    }
    if (!preparing && arrival >= 0.5) {
      preparing = true
      notify('prepare')
    }
    if (!assembled && arrival >= 1) {
      assembled = true
      notify('assembled')
    }
    if (exit >= 1) {
      notify('departed')
      return
    }
    frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
  return (message: Control) => {
    switch (message.type) {
      case 'view':
        resize(message.view)
        break
      case 'depart':
        if (released < 0) released = elapsed
        break
      case 'pause':
      case 'stop':
        paused = true
        cancelAnimationFrame(frame)
        break
      case 'resume':
        if (paused) {
          paused = false
          previous = 0
          frame = requestAnimationFrame(tick)
        }
    }
  }
}
