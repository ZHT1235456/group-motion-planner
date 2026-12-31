import { V, mix } from './scenes.ts'
import type { Point, Mode } from './scenes.ts'
import type { Route } from './routes.ts'

export function addScaled(p: Point, u: Point, s: number): Point {
  return V(p.x + s * u.x, p.z + s * u.z, p.y + s * u.y)
}
export const scale = (p: Point, s: number) => V(p.x * s, p.z * s, p.y * s)
export const norm = (p: Point) => Math.sqrt(p.x * p.x + p.y * p.y + p.z * p.z)
export const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y + a.z * b.z
export const crossXZ = (a: Point, b: Point) => a.x * b.z - a.z * b.x
export const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle))

export interface Jet {
  p: Point
  d: Point
  dd: Point
  ddd: Point
}

// Cardinal quintic B-spline. Rows are ascending coefficients in the local
// coordinate, columns multiply the six surrounding control points, / 5!.
// The first four derivatives agree at each knot, including at re-planning.
const basis = [
  [1, 26, 66, 26, 1, 0],
  [-5, -50, 0, 50, 5, 0],
  [10, 20, -60, 20, 10, 0],
  [-10, 20, 0, -20, 10, 0],
  [5, -20, 30, -20, 5, 0],
  [-1, 5, -10, 10, -5, 1],
]
function evaluate(a: Point[], q: number, h: number): Jet {
  let x = a[5].x,
    y = a[5].y,
    z = a[5].z
  let dx = 0,
    dy = 0,
    dz = 0,
    ddx = 0,
    ddy = 0,
    ddz = 0,
    jx = 0,
    jy = 0,
    jz = 0
  for (let k = 4; k >= 0; k--) {
    jx = jx * q + ddx
    jy = jy * q + ddy
    jz = jz * q + ddz
    ddx = ddx * q + dx
    ddy = ddy * q + dy
    ddz = ddz * q + dz
    dx = dx * q + x
    dy = dy * q + y
    dz = dz * q + z
    x = x * q + a[k].x
    y = y * q + a[k].y
    z = z * q + a[k].z
  }
  return {
    p: V(x, z, y),
    d: V(dx * h, dz * h, dy * h),
    dd: scale(V(ddx, ddz, ddy), 2 * h * h),
    ddd: scale(V(jx, jz, jy), 6 * h * h * h),
  }
}

// s is the station on the original path. The norm of the spline derivative
// is at most one: its hodograph is a convex combination of unit-bounded
// secants. Report actual ground speed separately from the station rate.
export function centerline(route: Route, pitch: number) {
  if (!(route.length > 0 && Number.isFinite(route.length))) throw new Error('路径长度必须为正')
  const n = Math.max(4, Math.ceil(route.length / pitch))
  const h = n / route.length
  const first = route.at(0),
    last = route.at(route.length)
  const controls = Array.from({ length: n + 5 }, (_, i) => {
    const j = i - 2
    // Odd extension makes both endpoints exact even on a curved approach.
    if (j < 0) return mix(first, route.at(-j / h), -1)
    if (j > n) return mix(last, route.at((2 * n - j) / h), -1)
    return route.at(j / h)
  })
  const parts = Array.from({ length: n }, (_, k) =>
    basis.map((row, power) => {
      // Center before differencing to retain precision on long straight lanes.
      const origin = controls[k + 2]
      let x = 0,
        y = 0,
        z = 0
      for (let i = 0; i < 6; i++) {
        const c = controls[i + k]
        x += row[i] * (c.x - origin.x)
        y += row[i] * (c.y - origin.y)
        z += row[i] * (c.z - origin.z)
      }
      const delta = V(x / 120, z / 120, y / 120)
      return power ? delta : addScaled(origin, delta, 1)
    }),
  )
  return (s: number) => {
    const u = Math.min(n, Math.max(0, s * h))
    const k = Math.min(n - 1, Math.floor(u))
    const out = evaluate(parts[k], u - k, h)
    if (s <= 0) out.p = first
    if (s >= route.length) out.p = last
    return out
  }
}

export type Curve = ReturnType<typeof centerline>
const cache = new WeakMap<Route, { mode: Mode; curve: Curve }>()
const pitch = { road: 0.34, sea: 1.75, forest: 2.32 }
export function curveFor(mode: Mode, route: Route) {
  const existing = cache.get(route)
  if (existing?.mode === mode) return existing.curve
  const curve = centerline(route, pitch[mode])
  cache.set(route, { mode, curve })
  return curve
}
