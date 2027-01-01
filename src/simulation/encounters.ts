import { V } from './scenes.ts'
import type { Disc, Mode } from './scenes.ts'

export type Scenario = 'single' | 'chain'
export const scenarios: Scenario[] = ['chain', 'single']

// Primary crossing coordinates on the common east-west route.
export const spacing = (mode: Mode) => (mode === 'forest' ? 22 : 26)
export function centers(mode: Mode) {
  const w = spacing(mode)
  return [-w, 0, w]
}
const sites = (a: number[][]): Disc[] => a.map(([x, z, r]) => ({ x, z, r }))

// obstacles common to the map, route finder and collision checks.
export const channel = sites([
  [-13, -1.9, 2.67],
  [13, 1.43, 2.28],
  [-13, 14.1, 3.22],
  [13, -13.5, 3.04],
  [13.69, 14.43, 2.1],
  [-13.7, -13.7, 2.17],
  [-36.1, -11, 2.07],
  [35.9, 11, 2.61],
  [-38.1, 9.6, 2.32],
  [38, -10.3, 2.04],
  [-48.3, 10.2, 2.74],
  [48.52, -10.17, 2.35],
  [-2.55, -27, 2.13],
  [5.63, 28.6, 3.54],
  [-29.3, 27.6, 2.6],
  [27.56, -28.7, 3.11],
])
export const channelTower = { x: -14.8, z: -26.9, r: 7.29 }
export const channelIslets = sites([
  [-42, -23.2, 5.48],
  [39, -24, 4.35],
  [45.54, 20.1, 4.1],
  [-41.3, 22.54, 4.29],
  [-13.8, 27.23, 4.03],
  [17.5, 27.2, 4.62],
  [13.9, -27.6, 5.32],
  [-63, 1, 4.72],
  [56, 4.25, 3.41],
])
export const channelBuoys = sites([
  [-33, 8, 0.43],
  [-19, -7, 0.43],
  [-6.8, 9, 0.43],
  [6.5, -9, 0.43],
  [19.2, 7.5, 0.43],
  [33, -8, 0.43],
  [-42, -6, 0.43],
  [42, 6, 0.43],
])
export const grove = sites([
  [-11, -0.43, 0.91],
  [11, 0.37, 0.82],
  [-11.8, 7.35, 0.86],
  [11.1, -7.6, 0.95],
  [-12.1, -8.3, 0.85],
  [10.25, 9.5, 0.88],
  [-15.98, -11.3, 0.72],
  [15.76, 11.3, 0.71],
  [-6.61, 14.3, 0.73],
  [6.6, -14.7, 0.91],
  [-30.7, 5.4, 0.82],
  [-29.8, -5.73, 0.96],
  [30.3, -6.4, 0.88],
  [29.4, 5.52, 0.86],
  [-37, 8.21, 0.93],
  [37.51, -7.3, 0.89],
  [-36.4, -8.2, 0.78],
  [36.4, 7.53, 0.79],
  [-6, -5.69, 0.84],
  [6, 5.4, 0.82],
  [-15.96, 4.2, 0.78],
  [15.65, -5.7, 0.91],
  [-28.8, 15.1, 0.86],
  [29.4, -14.4, 0.98],
  [-18.21, -19.62, 1],
  [18.57, 20.27, 0.94],
  [-4.17, 21.7, 0.84],
  [5.37, -20, 0.76],
])
export function chainObstacles(mode: Mode) {
  return mode === 'sea' ? channel : mode === 'forest' ? grove : []
}
export function longitudinal(x: number) {
  // Straight junction footprints, with gently curved stretches in between.
  const t = Math.max(0, Math.abs(x) - 34)
  return Math.sign(x) * 1.56 * (1 - Math.cos(t * 0.125))
}
export function transverse(z: number) {
  const t = Math.max(0, Math.abs(z) - 8)
  return Math.sign(z) * 1.05 * (1 - Math.cos(t * 0.113))
}
export function avenue(x: number, z: number) {
  return V(x + transverse(z), z + longitudinal(x) * Math.max(0, Math.min(1, (22 - Math.abs(z)) / 12)))
}
export function siteFor(id: number) {
  return id === 0 || id >= 7 ? -1 : (id - 1) % 3
}
// A common departure clock. Each row describes only spatial mission data,
// in member order. Intermediate coordinates are bends in the fairway or
// flight corridor. No meeting time or group assignment is stored here.
export const outerRoad = 42
export const outerColumn = 68
export const avenues = [-outerColumn, ...centers('road'), outerColumn]
export const crossStreets = [-outerRoad, 0, outerRoad]
type Gates = [number, number][][]
const seaChain: Gates = [
  [
    [-47.8, 0],
    [0, 0],
    [47.5, 0],
  ],
  [
    [-28.82, -18.98],
    [-28.82, 18.15],
    [-25, 39],
    [2, 40],
  ],
  [
    [-28.53, 37.75],
    [2.82, 22],
    [2.82, -18.15],
  ],
  [
    [-27.23, -45.36],
    // Enter west of the southern islet. Approaching its east edge from
    // the west used to force a hairpin on the next visibility-graph leg.
    [-13, -60.8],
    [6.2, -39],
    [6.2, -22],
    [23.18, -18],
    [23.18, 18.15],
  ],
  [
    [-23.18, 24.62],
    [-23.18, -18.15],
    [-36, -36],
    [-55, -32],
  ],
  [
    [-19.62, -37.32],
    [-2.82, -19],
    [-2.82, 18.15],
  ],
  [
    [-16, 41],
    [28.82, 41],
    [28.82, -18.15],
  ],
  [
    [-5, 39],
    [33, -36],
  ],
  [
    [80.3, 26.88],
    [37.55, 42],
  ],
  [
    [57.15, 16.45],
    [70.67, 54.68],
  ],
  [
    [87.51, 24.33],
    [46.03, 39],
  ],
  [
    [-38.53, -31.99],
    [-90.22, -45.19],
  ],
  [
    [-59.18, -65.69],
    [-72.93, -11.87],
  ],
  [
    [-57.09, -73.88],
    [-70.45, -21.56],
  ],
  [
    [100.77, -26.55],
    [41.21, -44.98],
  ],
  [
    [56.79, -3.99],
    [73.8, -58.97],
  ],
  [
    [108.08, -24.29],
    [49.8, -42.32],
  ],
  [
    [-40.01, 38],
    [-86.6, 46.48],
  ],
  [
    [-58.14, 63.2],
    [-67.01, 14.45],
  ],
  [
    [-56.63, 71.52],
    [-65.22, 24.29],
  ],
]
const forestChain: Gates = [
  [
    [-39, 0],
    [0, 0],
    [38.7, 0],
  ],
  [
    [-23.65, -15.35],
    [-23.65, 13.35],
    [-23, 31],
    [4, 31],
  ],
  [
    [-13.36, 37.79],
    [1.65, 37],
    [1.65, -13.35],
  ],
  [
    [-27.7, -38],
    [20.35, -38],
    [20.35, 13.35],
  ],
  [
    [-20.35, 18.65],
    [-20.35, -13.35],
    [-21, -31],
    [-42, -26],
  ],
  [
    [-13.36, -37.75],
    [-1.65, -37],
    [-1.65, 13.35],
  ],
  [
    [-24.7, 38],
    [23.65, 38],
    [23.65, -13.35],
  ],
  [
    [-44.8, 0],
    [0, 0],
    [32.9, 0],
  ],
  [
    [70.02, 22.74],
    [35, 38.38],
  ],
  [
    [50.07, 15.71],
    [63.75, 46.35],
  ],
  [
    [77, 19.62],
    [43.22, 34.71],
  ],
  [
    [-35.24, -25.69],
    [-79.49, -35.58],
  ],
  [
    [-53.86, -53.98],
    [-64.24, -7.58],
  ],
  [
    [-52.02, -62.23],
    [-62.06, -17.34],
  ],
  [
    [83.5, -22.21],
    [31.32, -40.67],
  ],
  [
    [42.48, -3.26],
    [59.34, -50.91],
  ],
  [
    [90.71, -19.66],
    [39.8, -37.67],
  ],
  [
    [-36.22, 26.46],
    [-74.35, 36.2],
  ],
  [
    [-49.66, 48],
    [-59.94, 7.75],
  ],
  [
    [-47.57, 56.19],
    [-57.46, 17.44],
  ],
]
// Additional approaches continue beyond the three central crossings.
// Each pair is a start and goal in unwarped road coordinates.
export const outerRoutes: Gates = [
  [
    [83.75, 39.45],
    [37.45, 39.45],
  ],
  [
    [65.45, 22.05],
    [65.45, 61.45],
  ],
  [
    [91.45, 39.45],
    [47.45, 39.45],
  ],
  [
    [-48.25, -44.55],
    [-92.55, -44.55],
  ],
  [
    [-70.55, -65.95],
    [-70.55, -16.55],
  ],
  [
    [-70.55, -74.55],
    [-70.55, -26.55],
  ],
  [
    [99.85, -44.55],
    [42.55, -44.55],
  ],
  [
    [70.55, -16.15],
    [70.55, -66.55],
  ],
  [
    [107.55, -44.55],
    [52.55, -44.55],
  ],
  [
    [-39.15, 39.45],
    [-87.45, 39.45],
  ],
  [
    [-65.6, 64.85],
    [-65.6, 11.45],
  ],
  [
    [-65.6, 73.45],
    [-65.6, 21.45],
  ],
]

// Two navigable corridors through a shared crossing. Only geometry is
// shared, with each mission specified by its own entry and exit distances.
const lanes: Record<Exclude<Mode, 'road'>, Gates> = {
  sea: [
    [
      [5, -84],
      [-98, -82],
      [-91, 6],
      [-65, 18],
      [-48, 14],
      [-23, 2],
      [-14, 5.1],
      [0, 0],
      [14, -5.1],
      [22, -4],
      [43, 11],
      [94, -1],
    ],
    [
      [94, -32],
      [109, 72],
      [28, 66],
      [9, 52],
      [-2, 29],
      [6, 14],
      [0, 0],
      [-5.8, -14],
      [0, -30],
      [12, -54],
      [-6, -97],
    ],
  ],
  forest: [
    [
      [-22, -85],
      [-87, -79],
      [-83, 5],
      [-62, 19],
      [-25, 7],
      [-9, 4],
      [0, 0],
      [10, -4],
      [27, -4],
      [49, 6],
      [90, 5],
    ],
    [
      [104, -19],
      [99, 71],
      [32, 58],
      [9, 43],
      [-2, 25],
      [4.2, 9],
      [0, 0],
      [-4.2, -9],
      [-2, -23],
      [8, -46],
      [-6, -86],
    ],
  ],
}

export function mission(mode: Exclude<Mode, 'road'>, scenario: Scenario, id: number) {
  const coordinates =
    scenario === 'chain' ? (mode === 'sea' ? seaChain : forestChain)[id] : lanes[mode][id % 2]
  return coordinates.map(([x, z]) => V(x, z, mode === 'forest' ? 4.6 : 0))
}
export function singleSpan(mode: Exclude<Mode, 'road'>, id: number) {
  const rank = [0, 3, 1, 4, 2, 5, 6, 7, 8, 9][Math.floor(id / 2)]
  const sea = mode === 'sea'
  const inbound = sea
    ? [18, 25.3, 32.6, 102, 109.3, 116.6, 181, 188.3, 195.6, 202.9]
    : [16, 21.6, 27.2, 82, 87.6, 93.2, 152, 157.6, 163.2, 168.8]
  const outbound = sea ? [91, 82, 73, 63, 54, 46, 37, 29, 21, 13] : [82, 75, 69, 62, 55, 48, 40, 31, 22, 13]
  return { inbound: inbound[rank] + (id % 2) * (sea ? 0.8 : 0.45), outbound: outbound[rank] }
}
