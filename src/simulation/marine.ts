import type { Curve, Jet } from './curve.ts'
import { addScaled, crossXZ, dot, wrap } from './curve.ts'
import { V, dist2 } from './scenes.ts'
import type { Point, Spec } from './scenes.ts'
import type { Body, Leg, Boat } from './body.ts'
import { InfeasibleTrajectory } from './body.ts'
import type { Progress } from './profiles.ts'
import { braking, outbound } from './profiles.ts'

// Planar surge, sway and yaw, in m/s and rad/s. Only F and N are actuated.
// v' = -c2 u r - cv v is propagated even when the surge command is braking.
const c1 = 4 / 3,
  c2 = 3 / 4,
  c3 = -0.45,
  cu = 0.18,
  cv = 1.4,
  cr = 0.8
const increment = 0.025
const alignmentTime = 1.5

function velocity(yaw: number, u: number, v: number) {
  const c = Math.cos(yaw),
    s = Math.sin(yaw)
  return V(u * c - v * s, u * s + v * c)
}
function vessel(
  q: Progress,
  p: Point,
  yaw: number,
  u: number,
  v: number,
  r: number,
  du: number,
  dr: number,
  ground = velocity(yaw, u, v),
): Body {
  const drive: Boat = {
    kind: 'sea',
    surge: u,
    sway: v,
    yawRate: r,
    force: du - c1 * v * r + cu * u,
    moment: dr - c3 * u * v + cr * r,
  }
  return { s: q.s, w: q.w, a: q.a, p, yaw, speed: Math.hypot(u, v), velocity: ground, drive }
}

// Only the number of integration panels enters these normalised powers.
// Reuse the common cruise grid. Keep the exact midpoint expression used
// by Simpson quadrature (the rounded endpoints are intentional).
let cruiseCubes: Float64Array | undefined
function cruiseGrid(n: number) {
  if (cruiseCubes?.length === 2 * n + 1) return cruiseCubes
  const grid = new Float64Array(2 * n + 1)
  grid[0] = 1
  for (let k = 0; k < n; k++) {
    const a = k / n,
      b = (k + 1) / n
    grid[2 * k + 1] = (1 - (a + b) / 2) ** 3
    grid[2 * k + 2] = (1 - b) ** 3
  }
  cruiseCubes = grid
  return grid
}

// For u=u0(1-q), choose a yaw-rate polynomial such that the *passive*
// sway solution is (1-q)^3(v0+Cq). Matching v'(0) retains the old yaw rate
// and all three body velocities go to zero together. Integrate the resulting
// curved displacement, including lateral coasting, rather than snapping to
// the station on the centerline. q is normalized time, not arc length.
export function marineStop(start: Body, spec: Spec, fraction = 1): Leg {
  if (start.drive.kind !== 'sea') throw new Error('船舶状态不匹配')
  const { surge: u0, sway: v0, yawRate: r0 } = start.drive
  const schedule = braking(start, spec, false, fraction)
  const H = schedule.duration
  if (!(H > 1e-10 && u0 > 1e-10)) {
    if (Math.abs(v0) + Math.abs(r0) > 1e-7) throw new Error('横荡或艏摇尚未消失，不能进入静止状态')
    const parked = vessel(schedule.at(0), start.p, start.yaw, 0, 0, 0, 0, 0)
    return { duration: 0, at: () => parked, position: () => parked.p }
  }
  const C = (3 - cv * H) * v0 - H * c2 * u0 * r0
  const D = ((4 - cv * H) * C + cv * H * v0) / (H * c2 * u0),
    E = (cv * C) / (c2 * u0)
  const yaw = (q: number) => start.yaw + H * q * (r0 + q * ((D - r0) / 2 + q * ((E - D) / 3 - (q * E) / 4)))
  const sway = (q: number) => (1 - q) ** 3 * (v0 + C * q)
  const derivative = (q: number, cube = (1 - q) ** 3) => velocity(yaw(q), (1 - q) * u0, cube * (v0 + C * q))
  // Cached Simpson quadrature with at most one partial panel per query.
  const n = Math.max(1, Math.ceil(H / increment)),
    knots: Point[] = [start.p]
  const grid = n === Math.ceil(spec.topSpeed / spec.accel / increment) ? cruiseGrid(n) : undefined
  function advance(p: Point, a: number, b: number, l: Point, r: Point, midCube?: number) {
    const m = derivative((a + b) / 2, midCube),
      h = (H * (b - a)) / 6
    return V(p.x + h * (l.x + 4 * m.x + r.x), p.z + h * (l.z + 4 * m.z + r.z))
  }
  // Adjacent Simpson panels have exactly one common endpoint.
  const slopes = [derivative(0)]
  for (let k = 0; k < n; k++) {
    const right = derivative((k + 1) / n, grid?.[2 * k + 2])
    knots.push(advance(knots[k], k / n, (k + 1) / n, slopes[k], right, grid?.[2 * k + 1]))
    slopes.push(right)
  }
  function position(t: number, ground?: Point) {
    if (t >= H - 1e-12) return knots[n]
    if (t <= 0) return start.p
    const q = t / H,
      k = Math.floor(q * n)
    return advance(knots[k], k / n, q, slopes[k], ground ?? derivative(q))
  }
  function at(t: number) {
    const q = Math.min(1, Math.max(0, t / H))
    if (t >= H - 1e-12) return vessel(schedule.at(H), knots[n], yaw(1), 0, 0, 0, 0, 0)
    const r = (1 - q) * (r0 + q * (D + E * q))
    const dr = (D - r0 + q * (2 * (E - D) - 3 * E * q)) / H
    const heading = yaw(q),
      u = u0 * (1 - q),
      v = sway(q)
    const ground = velocity(heading, u, v)
    return vessel(schedule.at(t), position(t, ground), heading, u, v, r, -u0 / H, dr, ground)
  }
  return { duration: H, at, position: (t) => position(t) }
}

interface SwayState {
  p: Point
  yaw: number
  v: number
}
interface Command {
  station: Progress
  theta: number
  turn: number
  dTurn: number
  speed: number
  accel: number
}

function applyOffset(j: Jet, delta: Point, progress: number, inv: number) {
  const q = Math.min(1, Math.max(0, progress))
  if (q === 0 || q === 1) return
  // Quintic easing and its first three spatial derivatives.
  j.d = addScaled(j.d, delta, 30 * q * q * (1 - q) ** 2 * inv)
  j.dd = addScaled(j.dd, delta, 60 * q * (1 - q) * (1 - 2 * q) * inv * inv)
  j.ddd = addScaled(j.ddd, delta, 60 * (1 - 6 * q + 6 * q * q) * inv ** 3)
}
function inputs(
  curve: Curve,
  station: Progress,
  t: number,
  bias: number,
  from: number,
  offset: Point,
  inlet: number,
  adjust: Point,
  tail: number,
  outlet: number,
): Command {
  const { s, w, a } = station,
    j = curve(s)
  applyOffset(j, offset, 1 - (s - from) / inlet, -1 / inlet)
  applyOffset(j, adjust, (s - tail) / outlet, 1 / outlet)
  const { d, dd, ddd } = j,
    h2 = dot(d, d),
    h = Math.sqrt(h2)
  if (h < 0.1) throw new InfeasibleTrajectory('航道转弯半径过小，船舶无法转向')
  const curvature = crossXZ(d, dd) / h2
  const rate = crossXZ(d, ddd) / h2 - (2 * curvature * dot(d, dd)) / h2
  // Carry the actual bow angle out of a stop. Blend the difference into
  // the new course with zero initial angular rate, without a heading reset.
  const T = alignmentTime,
    q = Math.min(1, t / T)
  return {
    station,
    theta: Math.atan2(d.z, d.x) + bias * (1 - q * q * (3 - 2 * q)),
    turn: w * curvature - (6 * bias * q * (1 - q)) / T,
    dTurn: a * curvature + w * w * rate - (q < 1 ? (6 * bias * (1 - 2 * q)) / (T * T) : 0),
    speed: w * h,
    accel: a * h + (w * w * dot(d, dd)) / h,
  }
}

// On a steady turn the bow leads the course to compensate sway. Integrate
// the yaw and the passive sway ODE, then use the resulting *actual* position
// in all contact/clearance queries. In particular the model never prescribes
// a sideways velocity to follow the centerline on an acceleration ramp.
function rates(state: SwayState, c: Command): SwayState {
  const delta = state.yaw - c.theta,
    u = c.speed * Math.cos(delta)
  const r = (c.turn - cv * Math.tan(delta)) / (1 - c2)
  return { p: velocity(state.yaw, u, state.v), yaw: r, v: -c2 * u * r - cv * state.v }
}
function extend(q: SwayState, f: SwayState, h: number): SwayState {
  return { p: addScaled(q.p, f.p, h), yaw: q.yaw + h * f.yaw, v: q.v + h * f.v }
}
function advance(q: SwayState, h: number, a: Command, m: Command, b: Command): SwayState {
  const k1 = rates(q, a)
  const k2 = rates(extend(q, k1, h / 2), m)
  const k3 = rates(extend(q, k2, h / 2), m)
  const k4 = rates(extend(q, k3, h), b)
  const v = h / 6
  return {
    p: V(
      q.p.x + v * (k1.p.x + 2 * (k2.p.x + k3.p.x) + k4.p.x),
      q.p.z + v * (k1.p.z + 2 * (k2.p.z + k3.p.z) + k4.p.z),
    ),
    yaw: q.yaw + v * (k1.yaw + 2 * (k2.yaw + k3.yaw) + k4.yaw),
    v: q.v + v * (k1.v + 2 * (k2.v + k3.v) + k4.v),
  }
}
function body(q: SwayState, c: Command): Body {
  const delta = q.yaw - c.theta,
    cos = Math.cos(delta)
  const u = c.speed * cos,
    r = (c.turn - cv * Math.tan(delta)) / (1 - c2)
  const du = c.accel * cos - c.speed * Math.sin(delta) * (r - c.turn)
  const dr = (c.dTurn - (cv * (r - c.turn)) / (cos * cos)) / (1 - c2)
  return vessel(c.station, q.p, q.yaw, u, q.v, r, du, dr)
}

// Only the current intent of one boat is integrated. A new contact can
// replace that intent at any tick. A terminal correction is solved on the
// final approach alone, never by overwriting the resulting pose or velocities.
export function marineLeg(curve: Curve, from: number, end: number, spec: Spec, initial?: Body): Leg {
  const profile = outbound(from, end, spec, false)
  const first = curve(from),
    goal = curve(end).p
  const angle = Math.atan2(first.d.z, first.d.x)
  const start: SwayState = { p: initial?.p ?? first.p, yaw: initial?.yaw ?? angle, v: 0 }
  const bias = wrap(start.yaw - angle),
    offset = addScaled(start.p, first.p, -1)
  const peak = Math.min(spec.topSpeed, Math.sqrt(Math.max(0, end - from) * spec.accel))
  if (peak < 1e-7) {
    const rest = vessel(profile.at(profile.duration), start.p, start.yaw, 0, 0, 0, 0, 0)
    return { duration: 0, at: () => rest, position: () => start.p }
  }
  const time = profile.duration - peak / spec.accel
  const target = profile.at(time).s
  const inlet = Math.min(11, target - from),
    outlet = Math.min(12, target - from),
    tail = target - outlet
  let adjust = V(0, 0)
  const command = (t: number) =>
    inputs(curve, profile.at(t), t, bias, from, offset, inlet, adjust, tail, outlet)
  const states = [start],
    commands = [command(0)]
  // Do not integrate across changes of the steering law. The yaw command
  // remains continuous there, but its derivative need not be continuous.
  const ramp = peak / spec.accel
  const when = (s: number) => {
    const d = Math.max(0, s - from)
    return d < (peak * ramp) / 2 ? Math.sqrt((2 * d) / spec.accel) : ramp / 2 + d / peak
  }
  const marks = [ramp, time, alignmentTime, when(from + inlet), when(tail)]
    .filter((t) => t <= time)
    .sort((a, b) => a - b)
  const times = [0]
  for (const mark of marks) {
    const t = times[times.length - 1],
      count = Math.ceil((mark - t) / increment - 1e-9)
    for (let i = 1; i <= count; i++) times.push(t + ((mark - t) * i) / count)
  }
  let head = 0
  function integrate(k: number) {
    for (let i = k + 1; i < times.length; i++) {
      const a = times[i - 1],
        b = times[i]
      commands[i] = command(b)
      states[i] = advance(states[i - 1], b - a, commands[i - 1], command((a + b) / 2), commands[i])
      if (commands[i].station.s < tail) head = i
    }
    return marineStop(body(states[states.length - 1], commands[commands.length - 1]), spec)
  }
  let stop = integrate(0)
  for (let attempt = 0; attempt < 12; attempt++) {
    const actual = stop.position(stop.duration)
    if (dist2(actual, goal) < 1e-16) break
    adjust = addScaled(adjust, addScaled(goal, actual, -1), 1)
    stop = integrate(head)
  }
  if (!(dist2(stop.position(stop.duration), goal) < 1e-10))
    throw new InfeasibleTrajectory('船舶末段制动未能收敛到目标')
  function current(t: number) {
    let lo = 0,
      hi = times.length - 1
    while (hi - lo > 1) {
      const k = (hi + lo) >>> 1
      if (times[k] <= t) lo = k
      else hi = k
    }
    const h = t - times[lo]
    if (h < 1e-10) return body(states[lo], commands[lo])
    const c = command(t)
    return body(advance(states[lo], h, commands[lo], command(t - h / 2), c), c)
  }
  const at = (t: number) => (t >= time - 1e-11 ? stop.at(t - time) : current(t))
  return {
    duration: time + stop.duration,
    at,
    position: (t) => (t >= time ? stop.position(t - time) : current(t).p),
  }
}
