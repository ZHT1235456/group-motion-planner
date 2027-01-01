// Metres, seconds. Three.js convention: +Y up, XZ the local horizontal plane.
export type Mode = 'road' | 'sea' | 'forest'
export interface Point {
  x: number
  y: number
  z: number
}
export interface Disc {
  x: number
  z: number
  r: number
}
export const V = (x: number, z: number, y = 0): Point => ({ x, y, z })
export function mix(a: Point, b: Point, u: number): Point {
  return V(a.x + (b.x - a.x) * u, a.z + (b.z - a.z) * u, a.y + (b.y - a.y) * u)
}
export function dist2(a: Point, b: Point) {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2
}
// Distinct centres in a valid snapshot give a total order without task IDs.
export function comparePosition(a: Point, b: Point) {
  return a.x - b.x || a.z - b.z || a.y - b.y
}
export function distanceXZ(a: Disc | Point, b: Disc | Point) {
  return Math.hypot(a.x - b.x, a.z - b.z)
}
export function seedRandom(seed: number) {
  return function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

export const modes: Mode[] = ['road', 'sea', 'forest']
export const palettes = [
  '#ff743c',
  '#11ccde',
  '#ffbc20',
  '#8981ff',
  '#44ddb1',
  '#ff6991',
  '#387dff',
  '#cd78db',
  '#248f91',
  '#f65945',
  '#4ba6fb',
  '#b44587',
  '#f09249',
  '#495fbb',
  '#48ba83',
  '#efb599',
  '#8664cb',
  '#96b8df',
  '#b7683b',
  '#d54871',
]
export const minAgents = 4
export const maxAgents = 20
export const ids = Array.from({ length: maxAgents }, (_, id) => String(id + 1).padStart(2, '0'))
export const sizes = Array.from({ length: maxAgents - minAgents + 1 }, (_, i) => minAgents + i)
export const ranges = [14, 18, 22]
export const specs = {
  road: {
    name: '乡村公路',
    kind: '无人车',
    unit: '辆',
    code: 'UGV',
    radius: 2.12,
    topSpeed: 3.7,
    accel: 2.25,
    horizon: 4.25,
    trailY: 0.065,
  },
  sea: {
    name: '近海礁群',
    kind: '无人船',
    unit: '艘',
    code: 'USV',
    radius: 2.14,
    topSpeed: 3.6,
    accel: 1.85,
    horizon: 4.5,
    trailY: 0.16,
  },
  forest: {
    name: '丛林穿梭',
    kind: '四旋翼无人机',
    unit: '架',
    code: 'UAV',
    radius: 1.12,
    topSpeed: 3.1,
    accel: 2.1,
    horizon: 3.8,
    trailY: 0,
  },
} as const
export interface Spec {
  radius: number
  topSpeed: number
  accel: number
  horizon: number
}
export function motionLimits(mode: Mode, range: number): Spec {
  const spec = specs[mode]
  if (mode !== 'road') return spec
  // Symmetric right-angle approaches, 2.55 m offset, 7.5 m keep-clear zone.
  // This speed cap is an approach heuristic, not a worst-case safety proof.
  const approach = Math.sqrt(Math.max(0, range ** 2 / 2 - 2.55 ** 2))
  const cap = Math.sqrt(2 * spec.accel * Math.max(0.5, approach - 7.5))
  return { ...spec, topSpeed: Math.min(spec.topSpeed, cap) }
}

// A common deformation maps the lane graph and the road surface to world space.
export function bend(s: number, axis: number) {
  const u = Math.max(0, Math.abs(s) - 8)
  return (
    Math.sign(s) *
    (axis === 0 ? 2.15 * (1 - Math.cos(u * 0.13)) + u * 0.058 : -2.65 * (1 - Math.cos(u * 0.112)) + u * 0.072)
  )
}
// The long approaches turn through a quarter circle, with arc length
// measured on the actual lane. The same centre lines define the curb test.
const westTurn = 90,
  southTurn = 82,
  bendRadius = 18
const westZ = bend(-westTurn, 1) - bendRadius,
  southX = bend(southTurn, 0) + bendRadius
export function roadPoint(x: number, z: number) {
  if (x < -westTurn && Math.abs(z) < 8) {
    const u = -westTurn - x,
      r = bendRadius + z,
      t = Math.min(u / r, Math.PI / 2)
    return V(-westTurn - r * Math.sin(t), westZ + r * Math.cos(t) - Math.max(0, u - (r * Math.PI) / 2))
  }
  if (z > southTurn && Math.abs(x) < 8) {
    const u = z - southTurn,
      r = bendRadius - x,
      t = Math.min(u / r, Math.PI / 2)
    return V(southX - r * Math.cos(t) + Math.max(0, u - (r * Math.PI) / 2), southTurn + r * Math.sin(t))
  }
  return V(x + bend(z, 0), z + bend(x, 1))
}
export function junctionOffset(x: number, z: number) {
  const horizontal =
    x >= -westTurn
      ? Math.abs(z - bend(x, 1))
      : z >= westZ
        ? Math.abs(Math.hypot(x + westTurn, z - westZ) - bendRadius)
        : Math.abs(x + westTurn + bendRadius)
  const vertical =
    z <= southTurn
      ? Math.abs(x - bend(z, 0))
      : x <= southX
        ? Math.abs(Math.hypot(z - southTurn, x - southX) - bendRadius)
        : Math.abs(z - southTurn - bendRadius)
  return Math.min(horizontal, vertical)
}

const discs = (a: number[][]): Disc[] => a.map(([x, z, r]) => ({ x, z, r }))
export const reefs = discs([
  [-0.5, 13.7, 2.85],
  [13.6, 1.2, 3.0],
  [-13.6, -2, 3.6],
  [2, -14.2, 3.15],
  [-13, 12, 2.65],
  [14.4, -13, 2.5],
  [-14.2, -12.3, 2.8],
  [12.8, 14.7, 2.3],
])
export const lightRock: Disc = { x: -37.1, z: -3.1, r: 7.29 }
export const islets = discs([
  [-25, -24, 4.511],
  [-6, -32, 3.46],
  [18, -30, 5.29],
  [34, -9, 4.24],
  [31, 17, 5.18],
  [5, 36, 5.47],
  [-19, 29, 4.16],
  [-33, 13, 2.33],
])
export const buoys: Disc[] = [
  [-8, 24],
  [11, 26],
  [-11, -26],
  [8, -23],
  [25, 10],
  [24, -9],
  [-26, -11],
  [-24, 7],
].map(([x, z]) => ({ x, z, r: 0.43 }))
export const trunks = discs([
  [0.4, 9.2, 0.86],
  [1.2, -9.4, 0.9],
  [-10.7, -0.9, 0.95],
  [9.5, 2.1, 0.88],
  [7.6, -6.7, 0.87],
  [-7.6, 7.5, 0.79],
  [-8.2, -9.7, 0.91],
  [7.8, 9.6, 0.88],
  [5.9, 14.7, 0.7],
  [-5.1, -15, 0.78],
  [-15.2, 4.1, 0.84],
  [15, -5.9, 1.07],
  [-4.3, 2.3, 0.87],
  [4.7, -2.2, 0.79],
  [-9.1, 14.8, 0.83],
  [9, -15, 0.81],
])
export function obstacles(mode: Mode) {
  return mode === 'road' ? [] : mode === 'sea' ? reefs : trunks
}
