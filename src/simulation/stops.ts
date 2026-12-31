import { dist2 } from './scenes.ts'
import type { Point } from './scenes.ts'
import { gravity, InfeasibleTrajectory } from './body.ts'
import type { Body } from './body.ts'
import { insideEnvelope, clearsMap } from './constraints.ts'
import { barriers, physicsStep as dt, heldState, margin, tolerance, validTravel, gain } from './barrier.ts'
import type { Barrier } from './barrier.ts'
import { bodyAt, stopping, spliceError } from './motion.ts'
import type { Motion, Stop, Context } from './motion.ts'
import type { Route } from './routes.ts'

const cl = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x))
// Check the closest approach over the *whole* linearly interpolated physics
// interval, including motion between snapshots.
export function separation(a: Point, b: Point, c: Point, d: Point) {
  const x = a.x - c.x,
    y = a.y - c.y,
    z = a.z - c.z
  const dx = b.x - d.x - x,
    dy = b.y - d.y - y,
    dz = b.z - d.z - z
  const k = cl(-(x * dx + y * dy + z * dz) / (dx * dx + dy * dy + dz * dz || 1), 0, 1)
  return Math.sqrt((x + k * dx) ** 2 + (y + k * dy) ** 2 + (z + k * dz) ** 2)
}

// One physical response per member, including the old motion up to the
// receipt of a stop request. At a handoff the old state never snaps to rest.
export interface Halt extends Stop {
  states: Body[]
  length: number
  delay: number
  tail: Stop
}
export function projectStop(
  old: Motion,
  t: number,
  route: Route,
  ctx: Context,
  delay: number,
  fraction: number,
  stored?: Stop,
): Halt | undefined {
  const c = barriers[ctx.mode]
  const now = bodyAt(old, t + delay)
  let tail: Stop | undefined
  try {
    tail = stored ?? stopping(old, now, t + delay, route, ctx, fraction)
  } catch (error) {
    if (error instanceof InfeasibleTrajectory) return
    throw error
  }
  if (!tail) return
  const brake = tail.leg
  if (!(spliceError(now, brake.at(0)) < 1e-6)) return
  const leg =
    delay > 0
      ? {
          duration: delay + brake.duration,
          at: (s: number) => (s + 1e-10 < delay ? bodyAt(old, t + s) : brake.at(Math.max(0, s - delay))),
          position: (s: number) =>
            s + 1e-10 < delay ? bodyAt(old, t + s).p : brake.position(Math.max(0, s - delay)),
        }
      : brake
  const n = Math.ceil(leg.duration / dt)
  let length = 0
  const states: Body[] = []
  for (let k = 0; k <= n; k++) {
    const q = leg.at(k * dt)
    const prev = states[k - 1]?.p ?? q.p
    if (!insideEnvelope(q, ctx) || !validTravel(c, prev, q.p) || !clearsMap(route, prev, q.p, ctx)) return
    states.push(q)
    length += Math.sqrt(dist2(prev, q.p))
  }
  if (tail.parked.speed > 1e-7 || Math.abs(tail.parked.w) > 1e-7) return
  return { leg, states, length, delay, tail, parked: tail.parked, fraction: tail.fraction }
}

// One body contributes half the pair bound for an unseen opponent.
// This permits a near-limit turn without assuming that every future
// step is still travelled at top speed. All bounds use the sampled
// chords and the derivative envelopes assumed in barrier.ts.
export function unseenStop(h: Halt, c: Barrier, range: number) {
  if (range > c.limit + 2 * h.length) return true
  const gap = (range - c.D) / 2
  const A = c.A / 2,
    J = c.J / 2,
    L = gain
  const decay = Math.exp(-L * dt)
  let path = 0
  for (let k = 0; k < h.states.length; k++) {
    const x = h.states[k],
      y = heldState(h.states, k + 1)
    const start = gap - path
    path += Math.sqrt(dist2(x.p, y.p))
    const end = gap - path
    const bound = end - c.arcError / 2
    const first = start - x.speed / L
    const second = bound - (x.speed + y.speed + A * dt) / L - A / L ** 2
    let lower = second
    if (c.order === 3) {
      if (x.drive.kind !== 'forest' || y.drive.kind !== 'forest') return false
      // Both projections use one and the same step normal. Bound the norm
      // of the sum before splitting it across the two aircraft.
      const ax = x.drive.thrust,
        ay = y.drive.thrust
      const combined = (v: Body['velocity'], b: Body['velocity'], d: Body['velocity']) =>
        Math.hypot(
          v.x + (b.x + d.x) / (2 * L),
          v.y + (b.y + d.y - 2 * gravity) / (2 * L),
          v.z + (b.z + d.z) / (2 * L),
        )
      const third =
        bound -
        (3 * (Math.max(combined(x.velocity, ax, ay), combined(y.velocity, ax, ay)) + (J * dt ** 2) / 8)) / L -
        (3 * J * dt) / (2 * L ** 2) -
        J / L ** 3
      const entry = start - (2 * combined(x.velocity, ax, { x: 0, y: gravity, z: 0 })) / L
      lower = Math.min(third, entry)
    }
    if (!(Math.min(start, first, lower, (end - decay * start) / (1 - decay)) >= tolerance / 2 + 1e-8))
      return false
  }
  return true
}

export function stopPair(x: Halt, y: Halt, c: Barrier) {
  // The initial range pays for both complete swept paths. Closer
  // approaches get the full interval check, never a distance-only veto.
  if (dist2(x.states[0].p, y.states[0].p) > (c.limit + x.length + y.length) ** 2) return true
  for (let k = 0; k < Math.max(x.states.length, y.states.length); k++) {
    if (
      !(
        margin(
          c,
          heldState(x.states, k),
          heldState(y.states, k),
          heldState(x.states, k + 1),
          heldState(y.states, k + 1),
        ) >= tolerance
      )
    )
      return false
  }
  return true
}

export function measureStops(stops: Halt[], ctx: Context) {
  const radius = ctx.spec.radius * 2,
    c = barriers[ctx.mode]
  let gap = Infinity,
    minimum = Infinity
  for (let i = 1; i < stops.length; i++)
    for (let j = 0; j < i; j++) {
      const x = stops[i].states,
        y = stops[j].states
      for (let k = 0; k < Math.max(x.length, y.length); k++) {
        const a = heldState(x, k),
          b = heldState(y, k),
          A = heldState(x, k + 1),
          B = heldState(y, k + 1)
        minimum = Math.min(minimum, margin(c, a, b, A, B))
        gap = Math.min(gap, separation(a.p, A.p, b.p, B.p) - radius)
      }
    }
  return { gap, minimum }
}

const fractions = [1, 0.5, 0.75, 0.625, 0.375]
// For a slow vessel recovering yaw a shorter, harder stop can violate
// the moment limit. Check gentler alternatives against the same input bounds.
const slowFractions = [...fractions, 0.25, 0.125, 0.0625, 0.03125, 0.015625, 0.0078125]
export const maxBrakeVariants = slowFractions.length

export function stopOptions(m: Motion, t: number, route: Route, ctx: Context, delay: number) {
  const variants = ctx.mode === 'sea' && bodyAt(m, t + delay).speed < 0.5 ? slowFractions : fractions
  const cache: (Halt | undefined)[] = []
  return (k: number) => {
    if (k >= variants.length) return
    if (!(k in cache)) cache[k] = projectStop(m, t, route, ctx, delay, variants[k])
    return cache[k]
  }
}

// Finite joint search. Reuse one selected response for all pairs involving
// the member. A failed search is not an assertion of physical impossibility.
export function chooseStops(
  ids: number[],
  motions: Motion[],
  routes: Route[],
  t: number,
  ctx: Context,
  delays: number[],
  accept?: (stops: Halt[]) => boolean,
  range?: number,
) {
  const c = barriers[ctx.mode]
  const variants = ids.map((id, k) => stopOptions(motions[id], t, routes[id], ctx, delays[k]))
  const choice: number[] = ids.map(() => 0)
  const list: Halt[][] = ids.map(() => [])
  const index = ids.map(() => 0)
  const get = (i: number, k: number) => {
    const options = list[i]
    while (options.length <= k && index[i] < maxBrakeVariants) {
      const n = index[i]++
      const h = variants[i](n)
      if (!h) continue
      if (h.parked.s < h.states[0].s - 1e-7) continue
      if (range !== undefined && !unseenStop(h, c, range)) continue
      if (options.some((v) => v.fraction === h.fraction)) continue
      options.push(h)
      if (h.tail.leg.duration < 1e-10) index[i] = maxBrakeVariants
    }
    return options[k]
  }
  for (let i = 0; i < ids.length; i++) if (!get(i, 0)) return { conflict: [ids[i]], stops: undefined }
  let conflict: number[] = []
  const seen = new Set<string>()
  function visit(): Halt[] | undefined {
    if (seen.size >= 192) return
    const key = choice.join(',')
    if (seen.has(key)) return
    seen.add(key)
    const stops = choice.map((k, i) => list[i][k])
    let implicated: number[] | undefined
    test: for (let i = 1; i < ids.length; i++)
      for (let j = 0; j < i; j++) {
        if (!stopPair(stops[i], stops[j], c)) {
          implicated = [j, i]
          if (!conflict.length) conflict = [ids[j], ids[i]]
          break test
        }
      }
    if (!implicated && (!accept || accept(stops))) return stops
    for (const i of implicated ?? choice.map((_, i) => i)) {
      if (choice[i] !== 0) continue
      for (let j = 1; get(i, j); j++) {
        choice[i] = j
        const result = visit()
        choice[i] = 0
        if (result) return result
      }
    }
  }
  const stops = visit()
  return { stops, conflict }
}
