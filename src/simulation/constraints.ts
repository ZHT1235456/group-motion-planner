import { norm } from './curve.ts'
import type { Body } from './body.ts'
import type { Context } from './motion.ts'
import type { Point } from './scenes.ts'
import { junctionOffset, mix } from './scenes.ts'
import type { Route } from './routes.ts'
import { distanceToSegment, environmentOf } from './routes.ts'
import { longitudinal, transverse, avenues, outerRoad } from './encounters.ts'

// Simulation-specific SI limits. These are modeled envelopes, not a vehicle
// manufacturer's specifications. Angles and angular speeds use radians.
export const constraints = {
  road: { acceleration: 2.3, yawRate: 1.2 },
  sea: { groundSpeed: 4, sway: 1.6, yawRate: 1.5, force: 3.5, moment: 7 },
  forest: { thrust: 12.3, tilt: (16 * Math.PI) / 180, jerk: 5, axisRate: 0.65 },
}
export function insideEnvelope(q: Body, ctx: Context): boolean {
  const u = q.drive
  if (!(
    u.kind === ctx.mode &&
    q.speed >= -1e-8 &&
    q.speed <= ctx.bound + 1e-7 &&
    q.w >= -1e-8 &&
    q.w <= ctx.spec.topSpeed + 1e-7 &&
    Math.abs(q.a) <= ctx.spec.accel + 1e-7 &&
    Number.isFinite(q.p.x + q.p.y + q.p.z + q.s + q.yaw + norm(q.velocity))
  ))
    return false
  if (u.kind === 'road') {
    const c = constraints.road
    return Math.abs(u.acceleration) <= c.acceleration && Math.abs(u.yawRate) <= c.yawRate
  }
  if (u.kind === 'sea') {
    const c = constraints.sea
    return (
      u.surge >= -1e-8 &&
      Math.abs(u.sway) <= c.sway &&
      Math.abs(u.yawRate) <= c.yawRate &&
      Math.abs(u.force) <= c.force &&
      Math.abs(u.moment) <= c.moment
    )
  }
  const c = constraints.forest
  return (
    u.thrust.y > 0 &&
    norm(u.thrust) <= c.thrust &&
    u.tilt <= c.tilt &&
    norm(u.jerk) <= c.jerk &&
    u.axisRate <= c.axisRate
  )
}

function roadOffset({ x, z }: Point, chain: boolean) {
  if (!chain) return junctionOffset(x, z)
  let d = Math.min(Math.abs(z - longitudinal(x)), Math.abs(Math.abs(z) - outerRoad))
  const column = x - transverse(z)
  for (const c of avenues) d = Math.min(d, Math.abs(column - c))
  return d
}

// For each road centreline the offset has gradient <= hypot(1, max slope).
// Circular bends have unit gradient. The estimate only needs to hold inside
// the 4.82 m half-width. Taking the closest road preserves the bound there.
const chainScale = Math.hypot(1, Math.max(1.56 * 0.125, 1.05 * 0.113))
const junctionScale = Math.hypot(1, Math.max(2.15 * 0.13 + 0.058, 2.65 * 0.112 + 0.072))
function roadChord(a: Point, b: Point, chain: boolean, radius: number) {
  const scale = chain ? chainScale : junctionScale
  const gap = (p: Point) => (4.82 - roadOffset(p, chain)) / scale - radius
  // The discs certified at the endpoints cover the whole segment when
  // their radii add up to more than its length. Refine only ambiguous spans.
  function covered(x: Point, y: Point, gx: number, gy: number, length: number, depth: number): boolean {
    if (!(gx > 0 && gy > 0)) return false
    if (gx + gy > length) return true
    if (depth === 0) return false
    const m = mix(x, y, 0.5)
    const gm = gap(m)
    return (
      covered(x, m, gx, gm, length / 2, depth - 1) &&
      covered(m, y, gm, gy, length / 2, depth - 1)
    )
  }
  return covered(a, b, gap(a), gap(b), Math.hypot(a.x - b.x, a.z - b.z), 12)
}

// Built-in routes carry their physical map. A custom two-point route can
// instead represent a free-space test and must not acquire a village curb.
export function clearsMap(route: Route, a: Point, b: Point, ctx: Context) {
  const env = environmentOf(route)
  if (!env) return true
  if (ctx.mode === 'road') return roadChord(a, b, env.chain, ctx.spec.radius)
  if (ctx.mode === 'forest' && (Math.min(a.y, b.y) < 2.2 || Math.max(a.y, b.y) > 7)) return false
  for (const o of env.obstacles) {
    const radius = o.r + ctx.spec.radius
    if (
      o.x < Math.min(a.x, b.x) - radius ||
      o.x > Math.max(a.x, b.x) + radius ||
      o.z < Math.min(a.z, b.z) - radius ||
      o.z > Math.max(a.z, b.z) + radius
    )
      continue
    if (distanceToSegment(a, b, o) <= radius) return false
  }
  return true
}
