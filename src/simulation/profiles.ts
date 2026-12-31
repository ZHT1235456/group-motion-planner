import type { Spec } from './scenes.ts'

// s is the station on the reference curve, w=ds/dt, a=dw/dt and j=da/dt.
// The actual Cartesian derivatives also include the curvature of the route.
export interface Station {
  s: number
  w: number
  a: number
}
export interface Progress extends Station {
  j: number
}
export interface Profile {
  duration: number
  at: (t: number) => Progress
}
export const rest = (s: number): Progress => ({ s, w: 0, a: 0, j: 0 })
export const flightJerk = 2.8

function integrate(q: Station, j: number, t: number): Progress {
  return {
    s: q.s + t * (q.w + t * (q.a / 2 + (j * t) / 6)),
    w: q.w + t * (q.a + (j * t) / 2),
    a: q.a + j * t,
    j,
  }
}

function profile(start: Station) {
  const arcs: { origin: Station; begin: number; j: number }[] = []
  let current = start,
    duration = 0
  function segment(time: number, j: number, a = current.a) {
    if (time <= 1e-12) return
    const origin = { ...current, a }
    arcs.push({ origin, begin: duration, j })
    current = integrate(origin, j, time)
    duration += time
  }
  function finish(target = current.s): Profile {
    const end = rest(target)
    return {
      duration,
      at(t: number) {
        if (t >= duration - 1e-12) return end
        let k = arcs.length - 1
        while (k > 0 && arcs[k].begin > t) k--
        const arc = arcs[k]
        return integrate(arc.origin, arc.j, Math.max(0, t - arc.begin))
      },
    }
  }
  return { segment, finish }
}

// Symmetric acceleration, coast, deceleration. Short trips may reach neither
// the configured speed nor the acceleration limit. The aircraft starts with
// hover thrust and ramps acceleration continuously, including at the apex.
export function outbound(s: number, end: number, spec: Spec, flight: boolean): Profile {
  const { segment, finish } = profile(rest(s))
  const d = Math.max(0, end - s)
  const a = spec.accel
  let speed = Math.min(spec.topSpeed, Math.sqrt(d * a)),
    ramp = 0
  if (flight) {
    const j = flightJerk,
      knee = (a * a) / j
    const peak =
      d < (2 * knee * a) / j ? Math.cbrt((d * d * j) / 4) : (Math.sqrt(knee * knee + 4 * d * a) - knee) / 2
    speed = Math.min(speed, peak)
    ramp = Math.min(a / j, Math.sqrt(speed / j))
  }
  if (speed < 1e-10) return finish(end)
  const constant = Math.max(0, speed / a - ramp)
  const coast = d / speed - (constant + 2 * ramp)
  for (const sign of [1, -1]) {
    if (sign < 0) segment(coast, 0, 0)
    segment(ramp, sign * flightJerk, 0)
    segment(constant, 0, sign * a)
    segment(ramp, -sign * flightJerk, sign * flightJerk * ramp)
  }
  return finish(end)
}

// Shortest forward stop with the selected limits. For flight, the initial
// acceleration is inherited, even if positive. The negative peak b follows
// from integrating the two jerk arcs until both velocity and acceleration
// reach zero. A flat interval is needed only if b reaches the cap.
export function braking(q: Station, spec: Spec, flight: boolean, fraction = 1): Profile {
  const { segment, finish } = profile(q)
  const a = spec.accel * fraction
  if (!flight) {
    segment(q.w / a, 0, -a)
  } else if (q.w > 1e-10 || q.a > 1e-10) {
    const j = flightJerk
    const b = Math.min(Math.max(a, -q.a), Math.sqrt(j * q.w + (q.a * q.a) / 2))
    segment((q.a + b) / j, -j)
    segment((q.w + ((q.a * q.a) / 2 - b * b) / j) / b, 0, -b)
    segment(b / j, j, -b)
  }
  return finish()
}
