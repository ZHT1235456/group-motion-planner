import {
  avenue,
  mission,
  outerRoutes,
  singleSpan,
  chainObstacles,
  outerRoad,
  centers,
  channelTower,
  channelIslets,
  channelBuoys,
} from './encounters.ts'
import type { Scenario } from './encounters.ts'
import { V, mix, dist2, roadPoint, maxAgents, specs, obstacles, lightRock, islets, buoys } from './scenes.ts'
import type { Mode, Disc, Point } from './scenes.ts'

// Arc length lookup, shared by the simulator, cameras, diagnostics and geometry.
export class Route {
  points: Point[]
  offsets: number[] = [0]
  length = 0
  constructor(points: Point[]) {
    this.points = points
    for (let i = 1; i < points.length; i++) {
      this.length += Math.sqrt(dist2(points[i], points[i - 1]))
      this.offsets.push(this.length)
    }
  }
  at(s: number): Point {
    if (s <= 0) return this.points[0]
    if (s >= this.length) return this.points[this.points.length - 1]
    let lo = 0,
      hi = this.offsets.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >>> 1
      if (this.offsets[mid] <= s) lo = mid
      else hi = mid
    }
    return mix(
      this.points[lo],
      this.points[hi],
      (s - this.offsets[lo]) / (this.offsets[hi] - this.offsets[lo]),
    )
  }
  direction(s: number, span = 0.6) {
    const a = this.at(s - span),
      b = this.at(s + span)
    const d = Math.sqrt(dist2(a, b)) || 1
    return V((b.x - a.x) / d, (b.z - a.z) / d, (b.y - a.y) / d)
  }
}

const lane = 2.55
// Distances to and from the same junction, in road coordinates.
// Both near and far approaches are occupied from t = 0.
function drive(id: number) {
  const start = [14, 19, 92, 97, 16, 21, 99, 104, 22, 27, 24, 29, 106, 111, 164, 169, 171, 176, 178, 183][id]
  const end = [85, 86, 67, 68, 85, 86, 53, 54, 76, 77, 76, 77, 42, 43, 32, 33, 22, 23, 12, 13][id]
  const sign = id === 4 || id === 5 || id === 10 || id === 11 ? -1 : 1
  const n = Math.ceil((start + end) / 0.2)
  return new Route(
    Array.from({ length: n + 1 }, (_, k) => {
      const d = sign * (-start + ((start + end) * k) / n)
      return id % 2 === 0 ? roadPoint(d, lane * sign) : roadPoint(lane * sign, -d)
    }),
  )
}

// Connect the central street to the outer roads with tangent quarter turns.
// A segment excludes its endpoint so consecutive pieces share just one vertex.
function corridorDrive(id: number) {
  const nodes: Point[] = []
  const step = id === 0 || id === 1 || id === 4 || id === 7 ? 0.18 : 0.16
  function part(length: number, point: (t: number) => Point) {
    const n = Math.max(1, Math.ceil(length / step))
    for (let j = 0; j < n; j++) nodes.push(point(j / n))
  }
  const [west, middle, east] = centers('road')
  const leftRadius = 7.8 + lane
  const quarter = Math.PI / 2
  if (id >= 8) {
    const [[x, z], [u, v]] = outerRoutes[id - 8]
    part(Math.hypot(x - u, z - v), (t) => avenue(x + t * (u - x), z + t * (v - z)))
    nodes.push(avenue(u, v))
  } else if (id === 0 || id === 7) {
    const start = id === 0 ? -49.8 : 41,
      end = id === 0 ? 47.5 : -46,
      z = id === 0 ? lane : -lane
    part(Math.abs(end - start), (t) => avenue(start + t * (end - start), z))
    nodes.push(avenue(end, z))
  } else if (id === 1 || id === 4) {
    const sign = id === 1 ? 1 : -1,
      start = id === 1 ? -18.7 : 23.9,
      end = id === 1 ? -4 : -49
    const cx = west + sign * 7.8,
      cz = sign * (outerRoad - 7.8)
    part(Math.abs(cz - start), (t) => avenue(west - sign * lane, start + t * (cz - start)))
    part(leftRadius * quarter, (t) =>
      avenue(cx - sign * leftRadius * Math.cos(t * quarter), cz + sign * leftRadius * Math.sin(t * quarter)),
    )
    part(Math.abs(end - cx), (t) => avenue(cx + (end - cx) * t, sign * (outerRoad + lane)))
    nodes.push(avenue(end, sign * (outerRoad + lane)))
  } else {
    const [start, end, junction] = (
      {
        2: [-14, -26, middle],
        3: [-23, 20.7, east],
        5: [-16, 26, middle],
        6: [-24, -15.6, east],
      } as const
    )[id as 2 | 3 | 5 | 6]
    const sign = Math.sign(end),
      approach = -sign * outerRoad
    // Ease out from the curb on the inside turns to clear the corner.
    const shift = sign === 1 ? 1.46 : lane,
      radius = sign === 1 ? 3.45 : leftRadius
    const cx = junction - sign * shift - radius,
      cz = approach + shift + sign * radius
    const offset = (d: number) => {
      const t = Math.max(0, Math.min(1, d / 9))
      return lane + (shift - lane) * (1 - t * t * (3 - 2 * t))
    }
    part(cx - start, (t) => {
      const x = start + (cx - start) * t
      return avenue(x, approach + offset(cx - x))
    })
    part(radius * quarter, (t) =>
      avenue(cx + radius * Math.sin(t * quarter), cz - sign * radius * Math.cos(t * quarter)),
    )
    part(Math.abs(end - cz), (t) => {
      const z = cz + (end - cz) * t
      return avenue(junction - sign * offset(Math.abs(z - cz)), z)
    })
    nodes.push(avenue(junction - sign * lane, end))
  }
  return new Route(nodes)
}

export function distanceToSegment(a: Point, b: Point, o: Disc) {
  const x = b.x - a.x,
    z = b.z - a.z
  const t = Math.min(1, Math.max(0, ((o.x - a.x) * x + (o.z - a.z) * z) / (x * x + z * z || 1)))
  return Math.sqrt((a.x + x * t - o.x) ** 2 + (a.z + z * t - o.z) ** 2)
}
function clear(a: Point, b: Point, discs: Disc[], radius: number) {
  return discs.every((o) => distanceToSegment(a, b, o) > o.r + radius)
}

// Visibility graph of circumscribed polygons around inflated cylinders. No peer
// route or peer state is read when building an individual's static path.
function corners(map: Disc[], radius: number) {
  const n = 16
  const pts: Point[] = []
  for (const o of map) {
    const d = (o.r + radius + 0.025) / Math.cos(Math.PI / n)
    for (let k = 0; k < n; k++) {
      const t = (2 * Math.PI * k) / n
      const p = V(o.x + Math.cos(t) * d, o.z + Math.sin(t) * d)
      if (clear(p, p, map, radius)) pts.push(p)
    }
  }
  return pts
}

// The vertices of inflated obstacles depend only on this static map and
// footprint. Share them within one setup, never between mutable scenarios.
function navigation(map: Disc[], radius: number) {
  let vertices: Point[] | undefined
  return (start: Point, end: Point) => {
    if (clear(start, end, map, radius)) return [start, end]
    vertices ??= corners(map, radius)
    const pts = [start, end, ...vertices]
    const costs = new Float64Array(pts.length).fill(Infinity)
    costs[0] = 0
    const prev = new Int32Array(pts.length).fill(-1)
    const done = new Uint8Array(pts.length)
    for (;;) {
      let best = -1,
        min = Infinity
      for (let i = 0; i < pts.length; i++) {
        if (done[i]) continue
        const estimate = costs[i] + Math.sqrt(dist2(pts[i], end))
        if (estimate < min) {
          min = estimate
          best = i
        }
      }
      if (best === 1) break
      if (best < 0) throw new Error('静态障碍未留出可行通道')
      done[best] = 1
      for (let j = 0; j < pts.length; j++) {
        if (done[j]) continue
        const value = costs[best] + Math.sqrt(dist2(pts[best], pts[j]))
        if (value < costs[j] && clear(pts[best], pts[j], map, radius)) {
          prev[j] = best
          costs[j] = value
        }
      }
    }
    const path: Point[] = []
    for (let i = 1; i !== -1; i = prev[i]) path.unshift(pts[i])
    return path
  }
}

function smooth(nodes: Point[], map: Disc[], radius: number) {
  // Only replace a corner when the entire replacement clears every obstacle.
  for (let iteration = 0; iteration < 4; iteration++) {
    const result: Point[] = [nodes[0]]
    for (let k = 1; k < nodes.length - 1; k++) {
      const a = mix(nodes[k], nodes[k - 1], 0.24),
        b = mix(nodes[k], nodes[k + 1], 0.24)
      if (clear(a, b, map, radius + 0.22)) result.push(a, b)
      else result.push(nodes[k])
    }
    result.push(nodes[nodes.length - 1])
    nodes = result
  }
  return nodes
}

function staticMap(mode: Mode, scenario: Scenario) {
  const map = scenario === 'chain' ? chainObstacles(mode) : obstacles(mode)
  if (mode !== 'sea') return map
  return scenario === 'chain'
    ? [...map, channelTower, ...channelIslets, ...channelBuoys]
    : [...map, lightRock, ...islets, ...buoys]
}

export function checkAgentCount(count: number) {
  if (!Number.isInteger(count) || count < 1 || count > maxAgents)
    throw new RangeError(`智能体数量应为 1 到 ${maxAgents} 的整数`)
}

type Lane = { path: Route; center: number }
const environments = new WeakMap<Route, { chain: boolean; obstacles: Disc[] }>()
export const environmentOf = (route: Route) => environments.get(route)
export function makeRoutes(mode: Mode, count: number, scenario: Scenario = 'single', prior: Route[] = []) {
  checkAgentCount(count)
  const map = staticMap(mode, scenario)
  const navigate = navigation(map, specs[mode].radius + 0.5)
  const common = new Map<number, Lane>()
  const env = { chain: scenario === 'chain', obstacles: map }
  return Array.from({ length: count }, (_, i) => {
    if (prior[i]) return prior[i]
    const route = routeFor(mode, i, scenario, navigate, common)
    environments.set(route, env)
    return route
  })
}

// Nearest projected point on the smoothed polyline to the crossing at (0,0).
function crossing(path: Route) {
  let center = 0,
    best = Infinity
  for (let j = 1; j < path.points.length; j++) {
    const a = path.points[j - 1],
      b = path.points[j],
      dx = b.x - a.x,
      dz = b.z - a.z
    const u = Math.min(1, Math.max(0, -(a.x * dx + a.z * dz) / (dx * dx + dz * dz || 1)))
    const d = (a.x + u * dx) ** 2 + (a.z + u * dz) ** 2
    if (d < best) {
      best = d
      center = path.offsets[j - 1] + u * (path.offsets[j] - path.offsets[j - 1])
    }
  }
  return { path, center }
}

function sectionOf({ path, center }: Lane, inbound: number, outbound: number) {
  const from = center - inbound,
    to = center + outbound
  if (from < 0 || to > path.length) throw new RangeError('任务端点超出通道')
  const points = path.points.filter((_, j) => path.offsets[j] > from + 1e-6 && path.offsets[j] < to - 1e-6)
  return new Route([path.at(from), ...points, path.at(to)])
}

export function routeFor(
  mode: Mode,
  id: number,
  scenario: Scenario = 'single',
  navigator?: ReturnType<typeof navigation>,
  common = new Map<number, Lane>(),
) {
  const chained = scenario === 'chain'
  if (mode === 'road') return chained ? corridorDrive(id) : drive(id)
  function courseFor(gates: Point[]) {
    const map = staticMap(mode, scenario),
      radius = specs[mode].radius
    const navigate = navigator ?? navigation(map, radius + 0.5)
    const course: Point[] = []
    for (let j = 1; j < gates.length; j++) {
      const a = gates[j - 1],
        b = gates[j]
      const section = navigate(V(a.x, a.z), V(b.x, b.z))
      course.push(...section.slice(j === 1 ? 0 : 1))
    }
    return new Route(smooth(course, map, radius))
  }
  let planar: Route
  if (chained) planar = courseFor(mission(mode, scenario, id))
  else {
    const channel = id % 2
    let lane = common.get(channel)
    if (!lane) {
      lane = crossing(courseFor(mission(mode, scenario, id)))
      common.set(channel, lane)
    }
    const { inbound, outbound } = singleSpan(mode, id)
    planar = sectionOf(lane, inbound, outbound)
  }
  if (mode === 'sea') return planar
  // Fly in a band below the canopy. Include every horizontal corner in the
  // altitude lift so that resampling never cuts through a trunk.
  const points: Point[] = []
  for (let i = 0; i < planar.points.length - 1; i++) {
    const a = planar.offsets[i],
      length = planar.offsets[i + 1] - a
    const n = Math.ceil(length / 0.2)
    for (let k = 0; k < n; k++) {
      const s = a + (length * k) / n,
        t = s / planar.length
      const p = planar.at(s)
      const y =
        4.6 +
        (id % 2 ? -1 : 1) * Math.sin(t * Math.PI) * (chained ? 0.58 : 0.9) +
        0.46 * Math.sin(3 * t * Math.PI)
      points.push(V(p.x, p.z, y))
    }
  }
  const end = planar.points[planar.points.length - 1]
  points.push(V(end.x, end.z, 4.6))
  return new Route(points)
}
