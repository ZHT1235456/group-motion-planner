import { ids } from '../simulation/scenes.ts'
import { groundShadow } from './shadow'
import * as T from 'three'
import { Kit, PI, tau, shade, contact } from './kit'
import type { XYZ, Paint } from './kit'
import type { Sample } from '../simulation/planner.ts'

export type Finish = 'lacquer' | 'anodized' | 'rubber' | 'glass' | 'alloy' | 'led' | 'plastic'
export function finish(k: Kit, parent: T.Object3D, kind: Finish) {
  const g = k.finish(parent, { cast: false, merge: true, receive: true, basic: kind === 'led' })
  if (kind === 'led') return g
  const common = { vertexColors: true, side: T.DoubleSide, envMapIntensity: 1 }
  const material =
    kind === 'lacquer'
      ? new T.MeshPhysicalMaterial({
          ...common,
          metalness: 0.29,
          roughness: 0.28,
          clearcoat: 0.79,
          clearcoatRoughness: 0.18,
        })
      : kind === 'glass'
        ? new T.MeshPhysicalMaterial({
            ...common,
            roughness: 0.11,
            metalness: 0.35,
            clearcoat: 0.94,
            clearcoatRoughness: 0.057,
            envMapIntensity: 1.82,
          })
        : kind === 'alloy'
          ? new T.MeshStandardMaterial({
              ...common,
              metalness: 0.77,
              roughness: 0.284,
              envMapIntensity: 1.29,
            })
          : kind === 'anodized'
            ? new T.MeshStandardMaterial({ ...common, metalness: 0.52, roughness: 0.39 })
            : kind === 'rubber'
              ? new T.MeshStandardMaterial({ ...common, roughness: 0.943, metalness: 0.008 })
              : new T.MeshStandardMaterial({ ...common, roughness: 0.493, metalness: 0.141 })
  g.traverse((node) => {
    if (node instanceof T.Mesh) {
      node.material.dispose()
      node.material = material
    }
  })
  return g
}
export function skin(rows: XYZ[][], reverse = false) {
  const n = rows[0].length,
    pos: number[] = [],
    idx: number[] = []
  for (let j = 0; j < rows.length; j++)
    for (let i = 0; i < n; i++) {
      pos.push(...rows[j][i])
      if (j > 0 && i > 0) {
        const a = j * n + i,
          b = a - n
        if (reverse) idx.push(b - 1, b, a, b - 1, a, a - 1)
        else idx.push(b - 1, a, b, b - 1, a - 1, a)
      }
    }
  const geo = new T.BufferGeometry()
  geo.setIndex(idx)
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  geo.computeVertexNormals()
  return geo
}
export function sweep(kit: Kit, c: Paint, pts: XYZ[], diameter: number, count = 0) {
  const curve = new T.CatmullRomCurve3(pts.map((p) => new T.Vector3(...p)))
  kit.put(
    new T.TubeGeometry(curve, count || Math.max(6, 2 * pts.length), diameter * 0.5, 6, false),
    c,
    [0, 0, 0],
    [1, 1, 1],
  )
}
export function profile(keys: [number, number][], z: number) {
  if (z <= keys[0][0]) return keys[0][1]
  for (let i = 1; i < keys.length; i++) {
    if (z > keys[i][0]) continue
    const a = keys[i - 1],
      b = keys[i],
      p = keys[Math.max(0, i - 2)],
      q = keys[Math.min(i + 1, keys.length - 1)]
    const len = b[0] - a[0],
      t = (z - a[0]) / len
    const da = ((b[1] - p[1]) / (b[0] - p[0])) * len,
      db = ((q[1] - a[1]) / (q[0] - a[0])) * len
    return (1 - t) * (1 - t) * ((1 + 2 * t) * a[1] + t * da) + t * t * ((3 - 2 * t) * b[1] + (t - 1) * db)
  }
  return keys.at(-1)![1]
}
export function plate(
  parent: T.Object3D,
  text: string,
  pos: XYZ,
  ang: number,
  width: number,
  bg = '#183642',
  ink = '#e1f8f1',
) {
  const canvas = document.createElement('canvas')
  canvas.width = 320
  canvas.height = 94
  const g = canvas.getContext('2d')!
  g.fillStyle = bg
  g.fillRect(0, 0, 320, 94)
  g.lineWidth = 3
  g.strokeStyle = ink
  g.strokeRect(5, 5, 310, 84)
  g.font = 'bold 68px Arial'
  g.textAlign = 'center'
  g.fillStyle = ink
  g.fillText(text, 160, 72, 283)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  const m = new T.Mesh(new T.PlaneGeometry(width, (width * 94) / 320), new T.MeshLambertMaterial({ map }))
  m.position.set(...pos)
  m.rotation.y = ang
  parent.add(m)
}
const trim = '#182126',
  piano = '#090f14',
  silver = '#c4ced0',
  night = '#08161f',
  sides = [-1, 1]
const zeros: XYZ = [0, 0, 0],
  ones: XYZ = [1, 1, 1]
function wheel(parent: T.Group, s: number, z: number) {
  const g = new T.Group()
  parent.add(g)
  g.position.set(s * 0.815, 0.368, z)
  const tire = new Kit(),
    metal = new Kit()
  const ring = (k: Kit, c: Paint, r: number, w: number, x: number, y = 0, z = 0) => {
    k.put('pipe', c, [s * x, y, z], [2 * r, w, 2 * r], [0, 0, PI / 2])
  }
  ring(tire, '#181d20', 0.358, 0.19, 0)
  tire.put('tire', '#151a1d', [0, 0, 0], [0.735, 0.735, 1.03], [0, PI / 2, 0])
  tire.put('rim', '#272e32', [s * 0.104, 0, 0], [0.636, 0.636, 0.39], [0, PI / 2, 0])
  ring(metal, '#65747b', 0.269, 0.053, 0.093)
  ring(metal, '#181c20', 0.247, 0.011, 0.121)
  ring(metal, '#899399', 0.19, 0.008, 0.129)
  ring(metal, '#43545b', 0.116, 0.006, 0.134)
  for (let i = 0; i < 48; i++) {
    const a = (i * tau) / 48,
      c = Math.cos(a),
      sn = Math.sin(a)
    tire.put(
      'box',
      '#13181b',
      [0, 0.356 * c, 0.356 * sn],
      [0.178, 0.017, 0.022],
      new T.Quaternion().setFromEuler(new T.Euler(a, 0.17, 0, 'XYZ')),
    )
    if (i % 2 === 0) ring(metal, '#152225', 0.008, 0.009, 0.136, c * 0.163, sn * 0.163)
  }
  for (let i = 0; i < 5; i++) {
    const a = (tau * i) / 5
    for (const d of [-1, 1]) {
      metal.beam(
        '#dae1e2',
        [s * 0.146, 0.064 * Math.cos(a), 0.064 * Math.sin(a)],
        [s * 0.132, 0.247 * Math.cos(a + d * 0.267), 0.247 * Math.sin(a + d * 0.267)],
        0.028,
        'box',
        0.035,
      )
    }
    ring(metal, silver, 0.011, 0.013, 0.159, 0.057 * Math.cos(a), 0.057 * Math.sin(a))
  }
  ring(metal, trim, 0.082, 0.031, 0.141)
  ring(metal, silver, 0.038, 0.018, 0.161)
  ring(metal, '#243238', 0.029, 0.016, 0.166)
  finish(tire, g, 'rubber')
  finish(metal, g, 'alloy')
  return g
}

// The two outlines are coupled to the axle stations. A scallop in the side
// panel makes a real wheel arch, so the tread never sits over a slab.
export function automobile(parent: T.Group, c: Paint, id: number) {
  const paint = new Kit(),
    plastic = new Kit(),
    chrome = new Kit(),
    windows = new Kit(),
    lamp = new Kit(),
    stop = new Kit()
  const wheels: T.Group[] = []
  const color = shade(c, 0.91)
  const w = (z: number) =>
    profile(
      [
        [-1.91, 0.695],
        [-1.839, 0.833],
        [-1.61, 0.912],
        [-1.19, 0.947],
        [-0.46, 0.903],
        [0.31, 0.9],
        [1.16, 0.934],
        [1.61, 0.909],
        [1.827, 0.83],
        [1.948, 0.63],
      ],
      z,
    )
  const height = (z: number) =>
    profile(
      [
        [-1.91, 0.967],
        [-1.722, 1.027],
        [-1.14, 1.086],
        [-0.55, 1.041],
        [0.63, 1.008],
        [1.12, 0.992],
        [1.612, 0.928],
        [1.814, 0.871],
        [1.948, 0.742],
      ],
      z,
    )
  const arch = (z: number) => {
    const delta = Math.abs(Math.abs(z) - 1.165)
    return delta < 0.423 ? 0.357 + Math.sqrt(0.423 ** 2 - delta ** 2) : 0.281
  }
  const top = (z: number) =>
    profile(
      [
        [-1.64, 1.074],
        [-1.493, 1.26],
        [-1.223, 1.503],
        [-0.976, 1.568],
        [-0.47, 1.604],
        [-0.035, 1.585],
        [0.248, 1.526],
        [0.645, 1.345],
        [1.097, 1.022],
      ],
      z,
    )
  const roofW = (z: number) =>
    profile(
      [
        [-1.64, 0.722],
        [-1.26, 0.689],
        [-0.65, 0.685],
        [0.18, 0.68],
        [0.73, 0.739],
        [1.097, 0.777],
      ],
      z,
    )
  const belt = (z: number) => w(z) * 0.878
  const rows: XYZ[][] = [],
    glass: XYZ[][] = []
  for (let i = 0; i <= 136; i++) {
    const z = -1.91 + (3.858 * i) / 136,
      b = w(z),
      lo = arch(z),
      hi = height(z),
      span = hi - lo
    const side: XYZ[] = [
      [b * 0.926, lo, z],
      [b * 0.985, lo + 0.047, z],
      [b, lo + span * 0.31, z],
      [b * 0.976, lo + span * 0.482, z],
      [b * 0.986, lo + span * 0.653, z],
      [b, hi - 0.118, z],
      [b * 0.994, hi - 0.056, z],
      [b * 0.965, hi - 0.014, z],
      [b * 0.885, hi + 0.015, z],
      [b * 0.762, hi + 0.027, z],
      [b * 0.652, hi + 0.019, z],
      [b * 0.52, hi + 0.027, z],
      [b * 0.15, hi + 0.038, z],
    ]
    rows.push([
      ...side,
      ...side
        .slice()
        .reverse()
        .map(([x, y, z]): XYZ => [-x, y, z]),
    ])
  }
  paint.put(skin(rows), color, zeros, ones)
  for (const row of [rows[0], rows.at(-1)!]) {
    const mid: XYZ = [0, 0.602, row[0][2]]
    for (let i = 0; i < row.length; i++) paint.tri(color, mid, row[i], row[(i + 1) % row.length])
  }
  for (let j = 0; j <= 74; j++) {
    const z = -1.64 + ((1.097 + 1.64) * j) / 74
    const base = height(z),
      h = top(z),
      b = belt(z),
      r = roofW(z),
      q = h - base
    const side: XYZ[] = [
      [b, base - 0.024, z],
      [b + 0.006, base + 0.029, z],
      [b + (r - b) * 0.22, base + 0.22 * q, z],
      [r + 0.023, h - 0.057, z],
      [r, h - 0.012, z],
      [r * 0.937, h + 0.018, z],
      [r * 0.66, h + 0.036, z],
      [r * 0.31, h + 0.048, z],
    ]
    glass.push([
      ...side,
      ...side
        .slice()
        .reverse()
        .map(([x, y, z]): XYZ => [-x, y, z]),
    ])
  }
  windows.put(skin(glass), night, zeros, ones)
  for (const b of [glass[0], glass.at(-1)!])
    for (let i = 1; i < b.length; i++) windows.tri(night, [0, height(b[0][2]), b[0][2]], b[i - 1], b[i])
  plastic.put('round', trim, [0, 0.307, 0], [1.677, 0.19, 3.71])
  for (const s of sides) {
    for (const a of [-1, 1]) {
      const pts: XYZ[] = []
      for (let i = 0; i <= 28; i++) {
        const u = (i / 28) * PI,
          z = a * 1.165 + 0.435 * Math.cos(u)
        pts.push([s * (w(z) - 0.004), 0.343 + 0.443 * Math.sin(u), z])
      }
      sweep(plastic, trim, pts, 0.081)
      sweep(
        paint,
        color,
        pts.map(([x, y, z]): XYZ => [x * 0.99, y + 0.049, z]),
        0.029,
      )
      wheels.push(wheel(parent, s, a * 1.165))
      plastic.put('pipe', piano, [s * 0.74, 0.363, a * 1.165], [0.714, 0.18, 0.714], [0, 0, PI / 2])
    }
    plastic.put('round', trim, [s * 0.85, 0.286, 0], [0.151, 0.121, 1.412])
    chrome.box(silver, s * 0.914, 0.343, 0, 0.021, 0.027, 1.43)
    const bodyAt = (z: number, level: number): XYZ => {
      const q = ((z + 1.91) / 3.858) * 136,
        k = Math.floor(q),
        u = q - k
      const a = rows[k][level],
        b = rows[k + 1][level]
      return [s * (a[0] * (1 - u) + b[0] * u + 0.003), a[1] * (1 - u) + b[1] * u, z]
    }
    for (const z of [-0.78, -0.139, 0.654]) {
      const pts: XYZ[] = []
      for (let i = 1; i <= 8; i++) {
        const end = z < -0.6 ? -0.822 : z
        const start = z < -0.6 ? -0.691 : z
        pts.push(bodyAt(start + (end - start) * Math.min(1, (i - 1) / 4), i))
      }
      sweep(plastic, trim, pts, 0.009)
    }
    for (const z of [-0.632, 0.042]) {
      plastic.put('pill', piano, [s * (w(z) - 0.005), height(z) - 0.128, z], [0.035, 0.047, 0.201])
      chrome.box(silver, s * (w(z) + 0.012), height(z) - 0.124, z, 0.012, 0.012, 0.153)
    }
    const rim: XYZ[] = [],
      seal: XYZ[] = [],
      sil: XYZ[] = []
    for (let i = 0; i <= 37; i++) {
      const z = -1.604 + (2.687 * i) / 37
      rim.push([s * roofW(z), top(z) - 0.002, z])
      seal.push([s * belt(z), height(z) + 0.033, z])
      sil.push([s * (w(z) - 0.003), height(z) - 0.058, z])
    }
    rim.unshift([s * belt(-1.623), height(-1.623) + 0.023, -1.623])
    rim.push([s * belt(1.089), height(1.089) + 0.027, 1.089])
    sweep(paint, color, rim, 0.062)
    sweep(chrome, silver, seal, 0.018)
    sweep(paint, shade(c, 0.75), sil, 0.016)
    for (const z of [-1.294, -0.236, 0.62]) {
      const cap = z < -0.7 ? z + 0.164 : z < 0.1 ? z + 0.008 : 0.274
      const p0: XYZ = [s * belt(z), height(z) + 0.019, z]
      const p1: XYZ = [s * (roofW(cap) + 0.009), top(cap), cap]
      const pt: XYZ = [s * ((belt(z) + roofW(cap)) * 0.5 + 0.037), 0.5 * (p0[1] + p1[1]), (cap + z) / 2]
      sweep(z < -0.7 ? paint : plastic, z < -0.7 ? color : piano, [p0, pt, p1], z < -0.7 ? 0.121 : 0.061)
    }
    // Door mirrors, sensors, roof runners, bumper vents and side repeaters.
    plastic.beam(trim, [s * 0.773, 1.059, 0.663], [s * 0.967, 1.082, 0.568], 0.057)
    paint.put('pill', color, [s * 0.99, 1.135, 0.558], [0.236, 0.123, 0.162], [0, s * 0.226, 0])
    windows.put('pill', night, [s * 0.987, 1.142, 0.49], [0.193, 0.091, 0.022], [0, s * 0.226, 0])
    lamp.box('#efffef', s * 1.037, 1.144, 0.632, 0.094, 0.012, 0.014)
    plastic.put('round', trim, [s * 0.608, 1.626, -0.557], [0.066, 0.048, 1.06])
    chrome.put('round', silver, [s * 0.608, 1.646, -0.557], [0.038, 0.024, 1.07])
    sweep(
      paint,
      shade(c, 0.53),
      Array.from({ length: 19 }, (_, j): XYZ => {
        const z = 1.093 + (0.728 * j) / 18
        return [s * w(z) * 0.535, height(z) + 0.028, z]
      }),
      0.012,
    )
    // Wraparound headlight clusters.
    const front: XYZ[] = [
      [s * 0.201, 0.754, 1.958],
      [s * 0.626, 0.757, 1.942],
      [s * 0.812, 0.787, 1.814],
      [s * 0.893, 0.809, 1.607],
    ]
    sweep(plastic, piano, front, 0.104)
    sweep(
      lamp,
      '#e4fcff',
      front.map(([x, y, z]): XYZ => [x * 1.046, y + 0.015, z + 0.037]),
      0.029,
    )
    lamp.put('pill', '#ff9623', [s * 0.89, 0.77, 1.673], [0.027, 0.044, 0.132])
    for (let j = 0; j < 3; j++)
      lamp.put('pill', '#ecffff', [s * (0.409 + 0.072 * j), 0.698, 1.956], [0.053, 0.04, 0.018])
    plastic.put('round', trim, [s * 0.65, 0.51, 1.906], [0.216, 0.255, 0.106], [0, s * 0.371, 0.183 * s])
    lamp.put('round', '#fffde1', [s * 0.664, 0.537, 1.956], [0.11, 0.026, 0.023], [0, s * 0.37, 0])
    // Rear blade lamps are recessed in a piano black panel.
    const pts: XYZ[] = [
      [s * 0.002, 0.878, -1.928],
      [s * 0.49, 0.875, -1.928],
      [s * 0.709, 0.908, -1.911],
      [s * 0.856, 0.932, -1.771],
      [s * 0.902, 0.933, -1.566],
    ]
    sweep(plastic, piano, pts, 0.104)
    sweep(
      stop,
      '#ff2617',
      pts.map(([x, y, z]): XYZ => [x * 1.028, y + 0.011, z - 0.047]),
      0.029,
    )
    sweep(
      stop,
      '#dc150b',
      [
        [s * 0.42, 0.837, -1.972],
        [s * 0.699, 0.866, -1.951],
        [s * 0.835, 0.889, -1.855],
      ],
      0.025,
    )
    plastic.put('pill', piano, [s * 0.621, 0.384, -1.913], [0.296, 0.096, 0.071])
    lamp.box('#b8190d', s * 0.648, 0.407, -1.962, 0.201, 0.024, 0.02)
    for (let j = 0; j < 3; j++)
      plastic.box('#34434a', s * (0.234 + j * 0.127), 0.245, -1.862, 0.038, 0.116, 0.186)
    plastic.put('sphere', trim, [s * 0.532, 0.573, -1.918], [0.037, 0.037, 0.019])
  }
  plastic.put('round', trim, [0, 0.338, -1.891], [1.467, 0.183, 0.123])
  chrome.put('round', silver, [0, 0.269, -1.926], [1.053, 0.059, 0.117])
  plastic.put('round', piano, [0, 0.501, 1.946], [1.072, 0.19, 0.07])
  for (let j = 0; j < 4; j++) plastic.box('#485255', 0, 0.438 + j * 0.043, 1.986, 0.938, 0.011, 0.008)
  plastic.put('round', trim, [0, 0.614, -1.918], [0.591, 0.216, 0.065])
  plate(parent, 'DM  ' + ids[id], [0, 0.618, -1.954], PI, 0.529)
  plastic.put('round', trim, [0, 0.532, 1.998], [0.51, 0.155, 0.021])
  plate(parent, 'DM  ' + ids[id], [0, 0.532, 2.011], 0, 0.479)
  plastic.put('pipe', trim, [0.355, 1.111, -1.657], [0.063, 0.046, 0.063], [PI / 2, 0, 0])
  sweep(
    plastic,
    trim,
    [
      [0.355, 1.111, -1.67],
      [0.188, 1.162, -1.615],
      [-0.38, 1.161, -1.615],
    ],
    0.02,
  )
  paint.put('round', color, [0, 1.56, -1.212], [1.398, 0.074, 0.315], [-0.073, 0, 0])
  plastic.box(piano, 0, 1.521, -1.336, 1.211, 0.021, 0.048)
  stop.box('#ff3426', 0, 1.557, -1.375, 0.581, 0.021, 0.017)
  chrome.put('rim', silver, [0, 0.763, -1.919], [0.122, 0.088, 0.195])
  // Low-profile lidar, front stereo pack and independent laser windows.
  plastic.put('pill', trim, [0, 1.653, -0.116], [0.719, 0.116, 0.321])
  chrome.put('pipe', silver, [0, 1.721, -0.124], [0.292, 0.065, 0.292])
  windows.put('pipe', '#06526b', [0, 1.779, -0.124], [0.296, 0.102, 0.296])
  chrome.put('pipe', '#e0e4e5', [0, 1.843, -0.124], [0.289, 0.043, 0.289])
  plastic.put('pipe', piano, [0, 1.869, -0.124], [0.143, 0.011, 0.143])
  for (const s of sides) {
    windows.put('pipe', '#074857', [s * 0.259, 1.675, -0.274], [0.068, 0.057, 0.068], [PI / 2, 0, 0])
    lamp.put('sphere', '#54ffdf', [s * 0.317, 1.676, -0.255], [0.025, 0.017, 0.015])
  }
  finish(paint, parent, 'lacquer')
  finish(plastic, parent, 'plastic')
  finish(chrome, parent, 'alloy')
  finish(windows, parent, 'glass')
  finish(lamp, parent, 'led')
  const brake = finish(stop, parent, 'led')
  contact(parent, 2.99, 5.34, 0.91, 0.025)
  const silhouette: XYZ[] = []
  for (const side of sides) {
    for (const z of [-1.89, -1.785, -1.63, -1.16, 1.16, 1.61, 1.821, 1.94]) {
      silhouette.push([side * w(z), height(z) - 0.072, z], [side * w(z) * 0.941, 0.25, z])
    }
    for (const z of [-1.55, -1.27, -0.98, 0.12, 0.52, 1.047]) silhouette.push([side * roofW(z), top(z), z])
    for (const z of [-1.165, 1.165]) silhouette.push([side * 0.895, 0.003, z])
  }
  const cast = groundShadow(parent, silhouette, 0.019, 0.48)
  return (s: Sample, _t: number, yaw: number) => {
    if (s.drive.kind !== 'road') return
    const steer = s.speed > 0.005 ? Math.atan((-2.33 * s.drive.yawRate) / s.speed) : 0
    for (const wheel of wheels) {
      wheel.rotation.order = 'YXZ'
      wheel.rotation.x = s.s / 0.366
      wheel.rotation.y = wheel.position.z > 0 ? steer : 0
    }
    const braking = s.drive.acceleration < -0.1 || s.speed < 0.04
    for (const o of brake.children) if (o instanceof T.Mesh) o.material.color.setScalar(braking ? 1.35 : 0.68)
    cast(yaw)
  }
}
