import { ids } from '../simulation/scenes.ts'
import * as T from 'three'
import { Kit, PI, tau, shade, contact } from './kit'
import type { XYZ, Paint } from './kit'
import { finish, plate, profile, skin, sweep } from './coachwork'
import type { Sample } from '../simulation/planner.ts'

const white = '#e3e8de',
  edge = '#f6f4e8',
  carbon = '#101922',
  steel = '#a4b2b7',
  alloy = '#b5ced1',
  graphite = '#2d3840',
  azure = '#0c2230'
const sides = [-1, 1]
const zero: XYZ = [0, 0, 0],
  unit: XYZ = [1, 1, 1]
const beam = (z: number) =>
  profile(
    [
      [-1.763, 0.638],
      [-1.68, 0.75],
      [-1.49, 0.816],
      [-0.89, 0.866],
      [-0.044, 0.88],
      [0.59, 0.833],
      [1.1, 0.711],
      [1.5, 0.526],
      [1.871, 0.255],
      [2.064, 0.015],
    ],
    z,
  )
const rise = (z: number) => 0.63 + 0.245 * Math.max(0, (z + 0.34) / 2.4) ** 2.4 + 0.015 * Math.max(-z, 0)
const width = (z: number) => Math.min(0.999, Math.max(0, (2.064 - z) / 1.48))

// Fair longitudinal chines. The bow climbs both in plan and at the keel,
// while the rail follows exactly the same sheer line as the deck.
function lowerHull(hull: Kit, rubber: Kit, metal: Kit, c: Paint) {
  const rows: XYZ[][] = []
  for (let i = 0; i <= 80; i++) {
    const z = -1.763 + (i * (2.064 + 1.763)) / 80
    const b = beam(z),
      h = rise(z),
      f = width(z),
      lift = 0.845 * (1 - f) ** 3
    const side: XYZ[] = [
      [0, -0.442 + lift, z],
      [0.496 * b, -0.28 + lift, z],
      [0.728 * b, -0.119 + lift, z],
      [0.868 * b, 0.019 + lift, z],
      [0.899 * b, h * 0.189 + lift * 0.684, z],
      [0.91 * b, h * 0.208 + lift * 0.685, z],
      [0.937 * b, h * 0.391 + lift * 0.525, z],
      [0.986 * b, h * 0.658 + lift * 0.283, z],
      [0.996 * b, h * 0.757 + lift * 0.167, z],
      [b, h - 0.083, z],
      [b, h - 0.033, z],
      [b * 0.981, h - 0.011, z],
      [b * 0.96, h, z],
      [b * 0.84, h + 0.003, z],
      [0, h + 0.017, z],
    ]
    rows.push(side)
  }
  const strips: [number, number, Paint, Kit][] = [
    [0, 3, carbon, rubber],
    [3, 4, '#283e48', hull],
    [4, 5, white, hull],
    [5, 7, c, hull],
    [7, 9, white, hull],
    [9, 10, carbon, rubber],
    [10, 12, edge, hull],
    [12, 13, white, hull],
    [13, 14, '#b8bcb1', hull],
  ]
  for (const s of sides) {
    for (const [i, j, color, kit] of strips) {
      kit.put(
        skin(
          rows.map((row) => row.slice(i, j + 1).map(([x, y, z]): XYZ => [x * s, y, z])),
          s === 1,
        ),
        color,
        zero,
        unit,
      )
      for (const row of [rows[0], rows.at(-1)!]) {
        for (let k = i; k < j; k++) {
          const a = row[k],
            b = row[k + 1]
          kit.quad(color, [s * a[0], a[1], a[2]], [s * b[0], b[1], b[2]], [0, b[1], b[2]], [0, a[1], a[2]])
        }
      }
    }
    const gunwale = rows
      .filter((_, i) => i % 2 === 0)
      .map((row) => [s * row[9][0], row[9][1] + 0.018, row[9][2]] as XYZ)
    sweep(rubber, carbon, gunwale, 0.069)
    sweep(
      metal,
      steel,
      gunwale.map(([x, y, z]): XYZ => [1.027 * x, y + 0.015, z]),
      0.02,
    )
    const rail: XYZ[] = [],
      cable: XYZ[] = []
    for (const z of [-1.706, -1.37, -0.96, -0.54, -0.16, 0.238, 0.64, 1, 1.37, 1.65, 1.86, 2.012]) {
      const h = rise(z),
        b = beam(z) * s * 0.928
      const top: XYZ = [b * 0.993, h + 0.309, z]
      rail.push(top)
      cable.push([b, h + 0.155, z])
      if (rail.length % 2 === 1 || z > 1.99) {
        metal.beam(alloy, [b, h, z], top, 0.021, 'pipe')
        metal.put('pipe', steel, [b, h + 0.009, z], [0.062, 0.021, 0.062])
      }
    }
    sweep(metal, alloy, rail, 0.028)
    sweep(metal, steel, cable, 0.012)
    metal.beam(alloy, rail[0], [s * 0.193, 0.96, -1.706], 0.026, 'pipe')
    metal.beam(steel, [s * 0.193, 0.96, -1.706], [s * 0.19, 0.634, -1.706], 0.024)
    metal.beam(alloy, rail.at(-1)!, [0, 1.18, 2.036], 0.027, 'pipe')
    // Stainless fairleads, hollow mooring cleats and two scuppers.
    for (const z of [-1.484, 1.376]) {
      const x = s * beam(z) * 0.782,
        y = rise(z) + 0.018
      metal.put('round', steel, [x, y, z], [0.073, 0.029, 0.187])
      for (const b of [-0.047, 0.047]) metal.put('pipe', alloy, [x, y + 0.029, z + b], [0.028, 0.064, 0.028])
      metal.put('pill', alloy, [x, y + 0.061, z], [0.035, 0.032, 0.211])
    }
    for (const z of [-1.178, -0.904])
      rubber.put('pill', graphite, [s * beam(z) * 0.986, rise(z) * 0.693, z], [0.023, 0.032, 0.166])
  }
}

function pilotHouse(hull: Kit, glass: Kit, rubber: Kit, metal: Kit, lights: Kit, c: Paint) {
  const level = (t: number, theta: number): XYZ => {
    const lift = 0.883 + 0.614 * t
    const pw = (v: number) => Math.sign(v) * Math.abs(v) ** 0.36
    const x = (0.641 - 0.075 * t) * pw(Math.cos(theta)),
      z = (0.883 - 0.21 * t) * pw(Math.sin(theta)) + 0.089 - 0.061 * t
    return [x, lift + 0.047 * Math.cos(theta) ** 2 * t, z]
  }
  // Continuous tinted wraparound windscreen with a soft radius at each corner.
  const rows: XYZ[][] = []
  for (const t of [0, 0.094, 0.147, 0.175, 0.824, 0.912, 0.968, 1]) {
    rows.push(Array.from({ length: 97 }, (_, i) => level(t, (i * tau) / 96)))
  }
  for (const [a, b, kit, col] of [
    [0, 1, hull, white],
    [1, 2, rubber, carbon],
    [2, 5, glass, azure],
    [5, 7, rubber, graphite],
  ] as const)
    kit.put(skin(rows.slice(a, b + 1)), col, zero, unit)
  hull.put('pill', white, [0, 0.784, 0.083], [1.342, 0.365, 1.821])
  hull.put('pill', c, [0, 0.842, 0.081], [1.368, 0.071, 1.782])
  rubber.put('pill', carbon, [0, 1.49, 0.014], [1.281, 0.081, 1.496])
  hull.put('pill', edge, [0, 1.544, 0.014], [1.403, 0.113, 1.618])
  hull.put('pill', c, [0, 1.598, 0.014], [1.32, 0.054, 1.541])
  for (const s of sides) {
    for (const angle of [-0.718, -0.021, 0.819]) {
      const pts = [0.109, 0.35, 0.64, 0.945].map((t): XYZ => {
        const [x, y, z] = level(t, angle)
        return [x * s, y, z]
      })
      sweep(hull, angle === -0.021 ? graphite : edge, pts, angle === -0.021 ? 0.041 : 0.062)
    }
    const gridX = s * 0.389
    metal.put('round', steel, [gridX, 1.634, -0.02], [0.391, 0.029, 1.193])
    rubber.put('round', carbon, [gridX, 1.651, -0.02], [0.368, 0.018, 1.166])
    for (let i = 0; i < 7; i++)
      for (const j of [-1, 1]) {
        const z = -0.509 + i * 0.163,
          x = gridX + j * 0.087
        glass.put('round', '#08213e', [x, 1.666, z], [0.167, 0.014, 0.15])
        for (let k = -1; k <= 1; k++) metal.box('#668097', x + k * 0.045, 1.675, z, 0.002, 0.003, 0.144)
      }
    // Tinted windscreen, dual wipers and external corner cameras.
    rubber.beam(carbon, [s * 0.413, 1.004, 0.935], [s * 0.217, 1.366, 0.821], 0.018)
    rubber.beam(graphite, [s * 0.19, 1.061, 0.931], [s * 0.239, 1.45, 0.79], 0.023)
    rubber.put('pill', graphite, [s * 0.528, 1.547, 0.755], [0.16, 0.093, 0.112])
    lights.put('round', '#ecf9ff', [s * 0.528, 1.548, 0.815], [0.125, 0.049, 0.014])
    metal.put('pipe', steel, [s * 0.562, 1.627, -0.644], [0.066, 0.079, 0.066])
    metal.beam(steel, [s * 0.562, 1.664, -0.64], [s * 0.576, 2.246, -0.784], 0.018)
    rubber.beam(carbon, [s * 0.576, 2.246, -0.784], [s * 0.581, 2.49, -0.85], 0.009)
    metal.beam(steel, [s * 0.48, 1.65, 0.592], [s * 0.48, 1.72, 0.592], 0.023)
    metal.beam(steel, [s * 0.48, 1.72, 0.592], [s * 0.48, 1.72, 0.095], 0.023)
    metal.beam(steel, [s * 0.48, 1.72, 0.095], [s * 0.48, 1.65, 0.095], 0.023)
    hull.put('round', white, [s * 0.58, 1.083, -0.706], [0.053, 0.454, 0.09])
  }
  hull.beam(white, [0, 0.963, 0.955], [0, 1.521, 0.713], 0.052, 'round')
  // Recessed service hatch under the aft canopy.
  rubber.put('round', carbon, [0, 1.122, -0.779], [0.556, 0.759, 0.071], [0.218, 0, 0])
  hull.put('round', white, [0, 1.128, -0.808], [0.524, 0.715, 0.045], [0.218, 0, 0])
  glass.put('round', azure, [0, 1.239, -0.819], [0.424, 0.385, 0.038], [0.218, 0, 0])
  metal.put('round', steel, [-0.162, 0.995, -0.867], [0.119, 0.021, 0.028])
  for (const x of [-0.34, 0.34])
    sweep(
      metal,
      steel,
      [
        [x, 0.923, -0.821],
        [x, 0.978, -0.846],
        [x, 1.311, -0.788],
        [x, 1.389, -0.719],
      ],
      0.019,
    )
  // Aft A-frame and survey radar with a separate GNSS puck.
  for (const s of sides) {
    metal.beam(steel, [s * 0.178, 1.647, -0.286], [s * 0.057, 2.071, -0.383], 0.049, 'pipe')
    metal.put('pipe', silver, [s * 0.179, 1.639, -0.286], [0.102, 0.032, 0.102])
    hull.put('pill', white, [s * 0.482, 1.953, -0.362], [0.143, 0.047, 0.147])
    rubber.put('pipe', carbon, [s * 0.492, 1.996, -0.362], [0.092, 0.049, 0.092])
    lights.put('pipe', s < 0 ? '#29ffbd' : '#ff4630', [s * 0.492, 2.032, -0.362], [0.084, 0.043, 0.084])
  }
  hull.put('round', white, [0, 1.941, -0.362], [1.05, 0.051, 0.093])
  metal.put('pipe', steel, [0, 2.063, -0.381], [0.169, 0.13, 0.169])
  hull.put('pipe', white, [0, 2.148, -0.381], [0.354, 0.123, 0.354])
  rubber.put('pipe', graphite, [0, 2.184, -0.381], [0.36, 0.032, 0.36])
  hull.put('sphere', white, [0, 2.214, -0.381], [0.351, 0.082, 0.351])
  metal.put('pipe', steel, [0, 1.696, 0.433], [0.064, 0.146, 0.064])
  rubber.put('pipe', graphite, [0, 1.752, 0.433], [0.191, 0.044, 0.191])
  hull.put('sphere', edge, [0, 1.797, 0.433], [0.201, 0.099, 0.201])
}
const silver = '#c6d0d0'
function stern(hull: Kit, rubber: Kit, metal: Kit, c: Paint) {
  for (let i = -7; i <= 7; i++)
    hull.put('round', i % 2 ? '#aa7856' : '#bd906e', [i * 0.088, 0.674, -1.288], [0.082, 0.034, 0.757])
  hull.put('round', white, [0, 0.726, -1.248], [0.666, 0.072, 0.508])
  rubber.put('round', graphite, [0, 0.766, -1.248], [0.619, 0.025, 0.472])
  hull.put('round', c, [0, 0.782, -1.248], [0.593, 0.025, 0.443])
  metal.put('round', steel, [0, 0.802, -1.397], [0.156, 0.025, 0.039])
  for (const s of sides) {
    // Twin stern drives and their flexible cable runs.
    metal.put('round', steel, [s * 0.306, 0.356, -1.771], [0.208, 0.368, 0.103])
    rubber.put('round', carbon, [s * 0.306, 0.178, -1.868], [0.202, 0.62, 0.183], [-0.067, 0, 0])
    rubber.put('pill', graphite, [s * 0.306, 0.547, -1.848], [0.319, 0.416, 0.32], [-0.104, 0, 0])
    rubber.put('pill', carbon, [s * 0.306, 0.605, -1.853], [0.331, 0.117, 0.328], [-0.104, 0, 0])
    hull.put('pill', c, [s * 0.306, 0.627, -1.853], [0.336, 0.026, 0.329], [-0.104, 0, 0])
    rubber.put('round', carbon, [s * 0.306, 0.71, -1.843], [0.178, 0.056, 0.238])
    sweep(
      rubber,
      carbon,
      [
        [s * 0.306, 0.731, -1.796],
        [s * 0.371, 0.817, -1.707],
        [s * 0.492, 0.685, -1.556],
      ],
      0.029,
    )
    for (let j = 0; j < 3; j++) metal.box(steel, s * 0.306, 0.505 - j * 0.029, -2.01, 0.174, 0.009, 0.011)
    // Life ring and its rope rail.
    const x = s * 0.864,
      y = 0.817,
      z = -1.236
    hull.put('tire', '#ff561b', [x, y, z], [0.435, 0.435, 0.403], [0, PI / 2, 0])
    hull.put('rim', '#d4b687', [x, y, z], [0.514, 0.514, 0.134], [0, PI / 2, 0])
    for (let j = 0; j < 4; j++) {
      const a = (tau * j) / 4 + 0.59,
        dy = Math.cos(a),
        dz = Math.sin(a)
      hull.put('round', edge, [x, y + 0.167 * dy, z + 0.167 * dz], [0.099, 0.113, 0.079], [a, 0, 0])
      hull.beam(edge, [x, y + 0.191 * dy, z + 0.191 * dz], [x, y + 0.244 * dy, z + 0.244 * dz], 0.021)
    }
    for (let j = 0; j < 5; j++)
      hull.put(
        'rim',
        '#ceb489',
        [s * 0.486, 0.701 + j * 0.012, -1.019],
        [0.168, 0.168, 0.196],
        [PI / 2, 0, 0],
      )
  }
  hull.put('round', edge, [0, 0.804, 1.349], [0.463, 0.092, 0.409], [-0.129, 0, 0])
  rubber.put('round', graphite, [0, 0.851, 1.349], [0.405, 0.049, 0.36], [-0.129, 0, 0])
  metal.put('pipe', steel, [0, 0.874, 1.662], [0.132, 0.138, 0.132])
  metal.put('round', silver, [0, 0.931, 1.666], [0.249, 0.057, 0.077])
}

export function vessel(parent: T.Group, c: Paint, id: number) {
  const hull = new Kit(),
    rubber = new Kit(),
    metal = new Kit(),
    glass = new Kit(),
    lights = new Kit()
  const craft = new T.Group()
  parent.add(craft)
  lowerHull(hull, rubber, metal, shade(c, 1.12))
  pilotHouse(hull, glass, rubber, metal, lights, c)
  stern(hull, rubber, metal, c)
  plate(craft, 'SV  ' + ids[id], [0, 1.566, -0.799], PI, 0.294, '#122533', '#e6eadd')
  finish(hull, craft, 'lacquer')
  finish(rubber, craft, 'plastic')
  finish(metal, craft, 'alloy')
  finish(glass, craft, 'glass')
  finish(lights, craft, 'led')
  contact(parent, 3, 5.32, 0.57, 0.067)
  const spray = contact(parent, 3.36, 4.926, 0.17, 0.071)
  return (s: Sample, t: number, yaw: number) => {
    if (s.drive.kind !== 'sea') return
    const p = s.p
    const phase = p.x * 0.8 + p.z * 1.3 + t * 1.46
    const phase2 = p.z * 2.77 + p.x * 0.89 - t * 1.17
    craft.position.y = 0.035 * Math.sin(phase) + 0.013 * Math.sin(phase2)
    craft.rotation.x = -0.016 * Math.cos(phase) - s.speed * 0.009
    craft.rotation.z =
      T.MathUtils.clamp(s.drive.surge * s.drive.yawRate * 0.035, -0.105, 0.105) + 0.02 * Math.cos(phase2)
    spray.position.x = 0.41 * Math.cos(yaw) + 0.21 * Math.sin(yaw)
    spray.position.z = 0.41 * Math.sin(yaw) - 0.21 * Math.cos(yaw)
  }
}
