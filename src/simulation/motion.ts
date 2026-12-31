import { curveFor, norm, addScaled, wrap } from './curve.ts'
import { pathLeg, waiting } from './body.ts'
import type { Body, Leg } from './body.ts'
import { braking, outbound } from './profiles.ts'
import { marineLeg, marineStop } from './marine.ts'
import { samplePeriod, slotStride } from './timing.ts'
import { constraints } from './constraints.ts'
import type { Route } from './routes.ts'
import type { Spec, Mode } from './scenes.ts'
import type { Meeting } from './planner.ts'

export type Context = { mode: Mode; spec: Spec; bound: number }
export interface Stop {
  leg: Leg
  parked: Body
  fraction: number
}
export interface Motion {
  begin: number
  brake: Stop
  stop: number
  depart: number
  go: Leg
  finish: number
  event: Meeting | null
  blocked: boolean
  noticeUntil?: number
}

export function limits(mode: Mode, spec: Spec): Context {
  // The timing skip bound is on ground velocity, not commanded surge.
  return { mode, spec, bound: mode === 'sea' ? constraints.sea.groundSpeed : spec.topSpeed }
}

export function release(route: Route, ctx: Context, parked?: Body): Leg {
  const { mode, spec } = ctx,
    curve = curveFor(mode, route)
  const s = parked?.s ?? 0
  if (mode === 'sea') return marineLeg(curve, s, route.length, spec, parked)
  const flight = mode === 'forest'
  return pathLeg(curve, outbound(s, route.length, spec, flight), flight)
}

export function initial(route: Route, ctx: Context): Motion {
  const go = release(route, ctx),
    parked = go.at(0)
  const brake = { leg: waiting(parked), parked, fraction: 1 }
  return { begin: 0, brake, stop: 0, depart: 0, go, finish: go.duration, event: null, blocked: false }
}

function remaining(leg: Leg, elapsed: number): Leg {
  return {
    duration: Math.max(0, leg.duration - elapsed),
    at: (t) => leg.at(elapsed + t),
    position: (t) => leg.position(elapsed + t),
  }
}

// A partial handoff checks every physical state, not merely position and
// scalar progress. The actuator commands themselves are allowed to change.
export function spliceError(a: Body, b: Body) {
  const diff = (x: typeof a.p, y: typeof b.p) => norm(addScaled(x, y, -1))
  const common = Math.max(diff(a.p, b.p), diff(a.velocity, b.velocity), Math.abs(wrap(a.yaw - b.yaw)))
  const x = a.drive,
    y = b.drive
  if (x.kind === 'road' && y.kind === 'road') return common
  if (x.kind === 'sea' && y.kind === 'sea')
    return Math.max(
      common,
      Math.abs(x.surge - y.surge),
      Math.abs(x.sway - y.sway),
      Math.abs(x.yawRate - y.yawRate),
    )
  if (x.kind === 'forest' && y.kind === 'forest') return Math.max(common, diff(x.thrust, y.thrust))
  return Infinity
}

export function stopping(
  old: Motion,
  q: Body,
  t: number,
  route: Route,
  ctx: Context,
  fraction = 1,
): Stop | undefined {
  const { mode, spec } = ctx
  let leg: Leg
  if (t < old.stop && fraction === 1) {
    leg = remaining(old.brake.leg, t - old.begin)
    fraction = old.brake.fraction
  } else if (
    t >= old.depart &&
    fraction === 1 &&
    (q.a < 0 ||
      (mode === 'sea' &&
        q.a === 0 &&
        q.w > 0 &&
        old.finish - t <= q.w / spec.accel + slotStride * samplePeriod))
  ) {
    // Within the final slot keep the intended marine terminal maneuver.
    // Stopping a few centimetres short can strand a vessel whose passive
    // lateral state cannot realign over such a short remaining distance.
    // The residual cruise and the terminal stop are both fully screened.
    // Preserve the terminal approach of an already braking vessel, including
    // its residual sway and yaw. An interrupted S-curve is also reusable.
    leg = remaining(old.go, t - old.depart)
  } else if (mode === 'sea') {
    leg = marineStop(q, spec, fraction)
  } else {
    const flight = mode === 'forest'
    leg = pathLeg(curveFor(mode, route), braking(q, spec, flight, fraction), flight)
  }
  const parked = leg.at(leg.duration)
  if (parked.s > route.length + 1e-7 || !(spliceError(q, leg.at(0)) < 1e-6)) return
  return { leg, parked, fraction }
}

export function resume(brake: Stop, t: number, depart: number, go: Leg, event: Meeting | null): Motion {
  if (!(spliceError(brake.parked, go.at(0)) < 1e-6)) throw new Error('新计划的起始状态与实际停车状态不相容')
  return {
    begin: t,
    brake,
    stop: t + brake.leg.duration,
    depart,
    go,
    finish: depart + go.duration,
    event,
    blocked: false,
  }
}

export function hold(brake: Stop, t: number): Motion {
  return { ...resume(brake, t, Infinity, waiting(brake.parked), null), blocked: true }
}
export function bodyAt(m: Motion, t: number) {
  if (t < m.stop) return m.brake.leg.at(t - m.begin)
  if (t < m.depart) return m.brake.parked
  return m.go.at(t - m.depart)
}
export function positionAt(m: Motion, t: number) {
  if (t < m.stop) return m.brake.leg.position(t - m.begin)
  if (t < m.depart) return m.brake.parked.p
  return m.go.position(t - m.depart)
}
