import { avenue, avenues, crossStreets } from '../simulation/encounters.ts'
import { surface } from './materials'
import * as T from 'three'
import { roadPoint, bend, junctionOffset } from '../simulation/scenes.ts'
import { Kit, Land, random, shade, lerpColor, PI, tau } from './kit'
import type { XYZ } from './kit'
import { Plants, meadow } from './landscape'
import type { Random } from './landscape'

const wood = '#855435',
  timber = '#563826',
  wall = '#f6efdc',
  tile = '#465566',
  stone = '#908b79'
const map = (x: number, z: number) => {
  const p = roadPoint(x, z)
  return [p.x, p.z]
}
const roundCorner = (g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  g.beginPath()
  g.roundRect(x, y, w, h, r)
  g.fill()
}

function lanes(x: number, z: number) {
  const v = avenue(x, z)
  return [v.x, v.z]
}
function pavedSurface(land: Land, r: Random, chain = false) {
  const mapXY = chain ? lanes : map
  const crossings = chain ? avenues : [0]
  const streets = chain ? crossStreets : [0]
  const intersections = crossings.flatMap((c) => streets.map((b) => [c, b]))
  const roads = [
    ...streets.map((x) => ({ along: true, x, junctions: crossings })),
    ...crossings.map((x) => ({ along: false, x, junctions: streets })),
  ]
  const lines = roads.map(({ along, x, junctions }) => {
    const at = (d: number, shift: number) => (along ? mapXY(d, x + shift) : mapXY(x + shift, d))
    const startAt = chain || !along ? -150 : -245
    const endAt = chain || along ? 150 : 245
    const line = (shift: number, start = startAt, end = endAt) => {
      const pts: number[][] = []
      for (let d = start; d < end; d += 0.25) pts.push(at(d, shift))
      pts.push(at(end, shift))
      return pts
    }
    const spans = junctions
      .concat(endAt + 7.75)
      .map((c, i) => [i ? junctions[i - 1] + 7.75 : startAt, c - 7.75])
    return { along, x, junctions, at, line, spans }
  })
  const g = land.ctx
  for (const [w, col] of [
    [12.12, '#98a558'],
    [11.3, '#b3a372'],
    [10.43, '#c6b587'],
    [9.95, '#676b63'],
    [9.64, '#727573'],
  ] as const) {
    for (const { line } of lines) land.path(line(0), col, w)
    const h = w / 2
    for (const [c, b] of intersections) {
      const [cx, cz] = mapXY(c, b)
      g.save()
      g.translate(cx, cz)
      g.fillStyle = col
      const p = 3.5
      g.beginPath()
      g.moveTo(-h - p, -h)
      g.quadraticCurveTo(-h, -h, -h, -h - p)
      g.lineTo(h, -h - p)
      g.quadraticCurveTo(h, -h, h + p, -h)
      g.lineTo(h + p, h)
      g.quadraticCurveTo(h, h, h, h + p)
      g.lineTo(-h, h + p)
      g.quadraticCurveTo(-h, h, -h - p, h)
      g.fill()

      g.restore()
    }
  }
  for (const { along, junctions, at, line, spans } of lines) {
    for (let j = 0; j < (chain && !along ? 240 : 480); j++) {
      const [x, z] = at(r(-69, 69), r(-4.66, 4.66))
      land.stain(
        x,
        z,
        r(0.17, 1.32),
        r(0.26, 2.17),
        j % 2 ? 'rgba(55,58,52,.16)' : 'rgba(193,186,160,.19)',
        along ? PI / 2 : 0,
      )
    }
    for (const sign of [-1, 1]) {
      for (const b of [1.7, 3.23]) land.path(line(sign * b), 'rgba(52,51,45,.083)', 0.37)
      for (const [from, to] of spans) {
        land.path(line(sign * 4.34, from, to), '#e4dfc9', 0.126)
        land.path(line(sign * 4.21, from, to), '#9e9d8e', 0.038)
      }
      for (const c of junctions) {
        const dir = along ? -sign : sign
        land.path([at(c + 6.31 * sign, dir * 0.13), at(c + 6.31 * sign, dir * 4.31)], '#ebe9d5', 0.224)
        land.path(line(0, c + (sign > 0 ? 6.45 : -10.6), c + (sign > 0 ? 10.6 : -6.45)), '#ebbc5d', 0.155)
      }
    }
    for (const [from, to] of spans) land.path(line(0, from + 0.5, to - 0.5), '#e8bd64', 0.155, [2.75, 3.1])
    for (let j = 0; j < (chain && !along ? 3200 : 5000); j++) {
      const d = r(-58, 58),
        side = j % 2 ? 1 : -1
      const k = j % 4 === 0 ? r(-4.66, 4.66) : r(4.7, 5.96) * side
      if (Math.abs(k) > 4.6 && junctions.some((c) => Math.abs(d - c) < 7)) continue
      const [x, z] = at(d, k),
        w = r(0.019, 0.11)
      g.fillStyle = j % 3 ? 'rgba(53,50,36,.22)' : 'rgba(222,220,203,.28)'
      g.fillRect(x, z, w, w * 0.87)
    }
  }
  for (const [c, b] of intersections) {
    const [cx, cz] = mapXY(c, b)
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const arc: number[][] = []
        for (let i = 0; i <= 18; i++) {
          const a = (PI * i) / 36
          arc.push(mapXY(c + sx * (7.75 - 3.41 * Math.cos(a)), b + sz * (7.75 - 3.41 * Math.sin(a))))
        }
        land.path(arc, '#ece8d5', 0.126)
      }
    g.save()
    g.translate(cx, cz)
    // Inset rectangular road drains and short painted direction chevrons.
    for (let i = 0; i < 4; i++) {
      g.save()
      g.rotate((PI * i) / 2)
      g.fillStyle = '#454d4d'
      g.fillRect(4.6, 8.2, 0.19, 0.71)
      for (let j = 0; j < 6; j++) {
        g.fillStyle = '#84877e'
        g.fillRect(4.6, 8.25 + 0.11 * j, 0.19, 0.04)
      }
      g.fillStyle = 'rgba(247,244,221,.82)'
      g.translate(2.56, 10.55)
      g.beginPath()
      g.moveTo(0, -1.48)
      g.lineTo(0.48, -0.11)
      g.lineTo(0.126, -0.43)
      g.lineTo(0.126, 1.31)
      g.lineTo(-0.126, 1.31)
      g.lineTo(-0.126, -0.43)
      g.lineTo(-0.48, -0.11)
      g.fill()
      g.restore()
    }

    g.restore()
  }
}
function house(
  k: Kit,
  land: Land,
  x: number,
  z: number,
  w: number,
  l: number,
  h: number,
  yaw: number,
  r: Random,
  simple = false,
) {
  land.stain(x, z, w * 0.95, l * 0.98, 'rgba(52,42,30,.72)', -yaw)
  const g = land.ctx
  g.save()
  g.translate(x, z)
  g.rotate(-yaw)
  g.fillStyle = '#b8ac93'
  roundCorner(g, -w * 0.55, -l * 0.59, w * 1.1, l * 1.5, 0.7)
  g.restore()
  const roof = shade(tile, r(0.66, 1.06))
  k.local([x, 0, z], yaw, () => {
    const d = l / 2
    k.box(stone, 0, 0.22, 0, w + 0.26, 0.44, l + 0.22)
    k.box(wall, 0, h * 0.5 + 0.15, 0, w, h - 0.19, l)
    k.box(wood, 0, h - 0.065, 0, w + 0.173, 0.16, l + 0.21)
    const rise = l * 0.264,
      angle = Math.atan2(rise, d + 0.563),
      span = Math.hypot(rise, d + 0.563)
    for (const side of [-1, 1]) {
      k.tri(
        wall,
        [(side * w) / 2, h - 0.12, -d],
        [(side * w) / 2, h - 0.12, d],
        [(side * w) / 2, h + rise - 0.13, 0],
      )
      k.put(
        'box',
        roof,
        [0, h + rise * 0.5, side * (d + 0.563) * 0.5],
        [w + 1.28, 0.188, span],
        [side * angle, 0, 0],
      )
      k.box('#354454', 0, h - 0.105, side * (d + 0.59), w + 1.44, 0.19, 0.154)
      if (!simple) {
        for (let u = -w / 2 - 0.54; u < w / 2 + 0.64; u += 0.29) {
          k.beam(
            shade(roof, r(0.82, 1.32)),
            [u, h + rise + 0.118, 0],
            [u, h + 0.105, side * (d + 0.596)],
            0.112,
            'bar',
          )
        }
        for (const s of [-1, 1]) {
          k.beam(
            '#dfd8c7',
            [s * (w * 0.5 + 0.28), h + rise + 0.139, 0],
            [s * (w * 0.5 + 0.28), h + 0.133, side * (d + 0.619)],
            0.151,
            'box',
          )
        }
      }
      // Dark eaves, ridge end caps and masonry gable walls.
      k.beam(
        '#36404c',
        [side * (w / 2 + 0.36), h + rise + 0.11, 0],
        [side * (w / 2 + 0.95), h + rise + 0.39, 0],
        0.216,
      )
      k.box(wood, side * (w * 0.5 - 0.12), h * 0.5, d + 0.05, 0.196, h, 0.138)
      for (let fl = 0; fl < (h > 5 ? 2 : 1); fl++) {
        const y = fl * 2.67 + 1.69
        for (const sidewall of [false, true]) {
          k.local(
            sidewall ? [side * (w * 0.5 + 0.043), y, 0] : [side * w * 0.298, y, d + 0.044],
            sidewall ? (side * PI) / 2 : 0,
            () => {
              k.box(timber, 0, 0, 0, 1.473, 1.413, 0.125)
              k.box('#36606b', 0, 0, 0.077, 1.24, 1.195, 0.035)
              k.box(wood, 0, 0, 0.114, 0.077, 1.283, 0.061)
              k.box(wood, 0, 0.286, 0.115, 1.353, 0.072, 0.064)
              k.box('#b3a58b', 0, -0.713, 0, 1.688, 0.142, 0.383)
              if (!simple) for (const s of [-1, 1]) k.box(timber, s * 0.402, 0, 0.124, 0.03, 1.22, 0.062)
            },
          )
        }
      }
    }
    k.box('#354352', 0, h + rise + 0.149, 0, w + 1.451, 0.294, 0.341)
    k.box(timber, 0, 1.32, d + 0.045, 1.72, 2.64, 0.142)
    for (const a of [-1, 1]) {
      k.box(wood, a * 0.38, 1.3, d + 0.139, 0.719, 2.37, 0.074)
      k.box('#b98a54', a * 0.14, 1.276, d + 0.2, 0.053, 0.312, 0.064)
      if (!simple) {
        k.box('#b62e17', a * 0.935, 1.581, d + 0.072, 0.115, 1.945, 0.043)
        k.beam(timber, [a * 1.05, 2.83, d + 0.066], [a * 1.05, 2.83, d + 0.733], 0.108)
        k.put('globe', '#e64e21', [a * 1.05, 2.568, d + 0.592], [0.392, 0.465, 0.392])
        k.box('#ecb337', a * 1.05, 2.335, d + 0.592, 0.106, 0.19, 0.105)
      }
    }
    if (h > 5) k.box(timber, 0, 2.985, d + 0.057, w + 0.19, 0.113, 0.13)
    k.box(stone, 0, 0.097, d + 0.408, 2.1, 0.194, 0.781)
    k.box('#c3bbac', 0, 0.23, d + 0.211, 1.91, 0.087, 0.421)
    if (!simple) {
      const ang = 0.24
      k.put('box', tile, [0, 2.906, d + 0.446], [2.7, 0.102, 1.12], [ang, 0, 0])
      k.box(stone, w * 0.304, h + rise * 0.7, -l * 0.25, 0.594, 1.821, 0.59)
      k.box('#606261', w * 0.304, h + rise * 0.7 + 0.94, -l * 0.25, 0.751, 0.18, 0.74)
    }
  })
}

function fence(k: Kit, r: Random, points: number[][], color = '#b39566') {
  let prev: XYZ | undefined
  for (const p of points) {
    const h = r(0.86, 1.07)
    const a: XYZ = [p[0], 0, p[1]]
    k.box(shade(color, r(0.88, 1.06)), a[0], h / 2, a[2], 0.12, h, 0.118)
    if (prev)
      for (const d of [0.34, 0.747]) {
        k.beam(shade(color, r(0.86, 1.08)), [prev[0], d, prev[2]], [a[0], d, a[2]], 0.091, 'box', 0.127)
      }
    prev = a
  }
}
function pathBetween(x: number, z: number, u: number, v: number, count: number, project = map) {
  return Array.from({ length: count + 1 }, (_, i) =>
    project(x + ((u - x) * i) / count, z + ((v - z) * i) / count),
  )
}

function patch(
  land: Land,
  p: Plants,
  r: Random,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  type: number,
  full: boolean,
  project = map,
) {
  const green = type === 1,
    golden = type === 0,
    water = type === 3
  const tint = ['#cfa447', '#82a544', '#96b44d', '#789f8b', '#ad8a56', '#769033'][type]
  const to = (a: number, b: number) => project(x0 + (x1 - x0) * a, z0 + (z1 - z0) * b)
  const outline = pathBetween(x0, z0, x1, z0, 24, project).concat(
    pathBetween(x1, z0, x1, z1, 24, project),
    pathBetween(x1, z1, x0, z1, 24, project),
    pathBetween(x0, z1, x0, z0, 24, project),
  )
  land.path(outline, '#bfa46a', 1.03)
  land.path(outline, '#849246', 0.67)
  land.path(outline, tint)
  const rows = Math.round(Math.abs(x1 - x0) / (water ? 0.79 : golden ? 0.41 : 0.644))
  const height = golden ? 0.63 : water ? 0.17 : green ? 0.42 : 0.32
  const lowColor = golden ? '#c59534' : water ? '#659c43' : green ? '#588835' : '#709236'
  const highColor = golden ? '#ffdf73' : water ? '#c3d45e' : green ? '#98c445' : '#cdd953'
  for (let i = 0; i < rows; i++) {
    const t = (i + 0.5) / rows
    const line = Array.from({ length: 40 }, (_, j) => to(t, 0.012 + (0.977 * j) / 39))
    land.path(
      line,
      golden ? 'rgba(251,215,106,.66)' : water ? 'rgba(113,162,75,.63)' : 'rgba(64,95,28,.55)',
      water ? 0.21 : 0.28,
    )
    if (!full) continue
    const n = Math.round(Math.abs(z1 - z0) / (golden ? 0.265 : 0.395))
    for (let j = 0; j < n; j++) {
      const a = (j + 0.5) / n
      const [x, z] = to(t + r(-0.139, 0.139) / rows, a + r(-0.27, 0.27) / n)
      const h = height * r(0.74, 1.21),
        color = lerpColor(lowColor, highColor, r(0.22, 1))
      if (type === 4) {
        if (j % 3 === 0) p.leaves.put('gem', color, [x, 0.141, z], [0.55, 0.386, 0.571])
      } else {
        p.tuft(x, z, h, color, golden ? 3 : 4)
        if (golden) {
          p.grass.tri(
            shade('#ffe594', r(0.74, 1.09)),
            [x - 0.05, h * 0.72, z - 0.04],
            [x + 0.095, h * 1.23, z + 0.05],
            [x + 0.1, h * 0.75, z],
          )
        }
      }
    }
  }
}

function straw(k: Kit, land: Land, x: number, z: number, yaw: number) {
  k.local([x, 0.691, z], yaw, () => {
    k.put('pipe', '#d7a447', [0, 0, 0], [1.38, 1.54, 1.38], [0, 0, PI / 2])
    for (const s of [-1, 1]) {
      k.put('pipe', '#98753a', [0.47 * s, 0, 0], [1.4, 0.052, 1.4], [0, 0, PI / 2])
      for (let i = 0; i < 5; i++)
        k.put(
          'pipe',
          i % 2 ? '#ca903a' : '#e6b355',
          [(0.773 + i * 0.007) * s, 0, 0],
          [1.24 - 0.245 * i, 0.015, 1.24 - 0.245 * i],
          [0, 0, PI / 2],
        )
    }
  })
  land.stain(x, z, 1.58, 1.537)
}

export function village(scene: T.Scene, chain = false) {
  if (chain) return corridorVillage(scene)
  const land = new Land(300, '#90aa55', 3584),
    r = random(63924),
    plants = new Plants(land, 6903)
  const props = new Kit(),
    thin = new Kit()
  meadow(land, r, 133, 3150)
  // Leave field boundaries outside the folded ends of the two roads.
  const fieldsAt = (x: number, z: number) => [x + bend(z, 0), z + bend(x, 1)]
  // Crop beds follow the same bent road graph as the inbound and exit lanes.
  const paddies = [
    [7.2, -7, 21.4, -18.6, 3],
    [22.7, -7, 34.2, -18.6, 1],
    [7.2, -19.8, 22, -31, 2],
    [-7, 7.1, -19.5, 20.5, 0],
    [-20.7, 7.1, -33.6, 20.5, 0],
    [-7, 21.8, -25.8, 35.6, 1],
    [7.4, 7.4, 18.6, 15.3, 1],
    [7.4, 16.6, 18.6, 27, 2],
    [19.8, 7.4, 31.6, 22.4, 0],
    [-7.15, -25.1, -28.7, -37.6, 4],
    [-29.6, -7, -41, -22.5, 2],
  ]
  for (const [x, z, u, v, c] of paddies) patch(land, plants, r, x, z, u, v, c, true)
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      for (const d of [55, 72, 89]) {
        // Distant approach lanes continue into planted fields.
        if (sz < 0 || d < 72)
          patch(land, plants, r, sx * 7, sz * d, sx * 21, sz * (d + 15), d % 5, false, fieldsAt)
        if (sx > 0 || d < 89)
          patch(land, plants, r, sx * d, sz * 7, sx * (d + 15), sz * 21, (d + 1) % 5, false, fieldsAt)
      }
      for (const [x, z, w, h, c] of [
        [28, 55, 18, 15, 1],
        [48, 55, 18, 15, 3],
        [70, 54, 16, 18, 2],
        [56, 26, 16, 11, 0],
        [74, 26, 13, 16, 1],
        [32, 73, 19, 13, 2],
        [53, 73, 16, 15, 4],
        [71, 74, 17, 13, 3],
      ])
        patch(land, plants, r, x * sx, z * sz, (x + w) * sx, (z + h) * sz, c, false, fieldsAt)
      for (let i = 0; i < 5; i++) {
        const x = i < 2 ? 7 + i * 16 : 39 + (i - 2) * 0.3,
          z = i < 2 ? 39 : 7 + (i - 2) * 16
        patch(land, plants, r, sx * x, sz * z, sx * (x + 15), sz * (z + 15), Math.floor(r(0, 6)), false)
      }
    }
  pavedSurface(land, r)
  // Whitewashed houses with grey tiled roofs, planted courtyard and lanes.
  house(props, land, -15.9, -14.45, 8.32, 6.25, 4.12, -0.055, r)
  house(props, land, -25.63, -14.86, 6.41, 8.15, 5.87, PI / 2 - 0.053, r)
  house(props, land, -21.62, -21.19, 7.77, 4.92, 3.36, 0.018, r)
  house(props, land, 24.9, -24.08, 8.9, 6.6, 4.59, -0.104, r)
  house(props, land, 35.9, -22.37, 6.6, 5.7, 3.43, -0.13, r)
  house(props, land, 35, 15.66, 7.4, 6.5, 5.2, 0.23, r)
  house(props, land, 37.6, 27.11, 10.7, 6.67, 3.98, -0.4, r)
  for (const [x, z] of [
    [-41, 19],
    [-49, 23],
    [-49, 15],
    [-34, -27],
    [-47, -24],
    [-12, 43],
    [22, 36],
    [12, -46],
    [25, -38],
    [33, -45],
  ])
    house(props, land, x, z, r(6, 10), r(5.4, 7.9), r(3.4, 6.5), r(-0.2, 0.2), r, true)
  land.path(
    [
      [-16, -10],
      [-16.2, -8.6],
      [-16.1, -4.97],
    ],
    '#b2a58a',
    2.63,
  )
  land.path(
    [
      [-16, -10],
      [-16.2, -8.6],
      [-16.1, -4.97],
    ],
    '#d2c5ac',
    2.04,
  )
  const walls = [
    [-26.1, -7.5, 16, 0.0],
    [-8.15, -15.7, 0.0, 15.45],
    [-11.34, -7.5, 5.79, 0.0],
  ]
  for (const [x, z, w, l] of walls) {
    props.box(wall, x, 0.651, z, w + 0.33, 1.303, l + 0.33)
    props.box(tile, x, 1.36, z, w + 0.52, 0.148, l + 0.54)
    land.stain(x, z, w * 0.8 + 1.21, l * 0.8 + 1.21)
  }
  for (let i = 0; i < 22; i++) {
    const x = r(-32, -8.7),
      z = r(-9.5, -7.95)
    if (Math.abs(x + 16) < 2.65) continue
    plants.bush(x, z, r(0.53, 1.4), r(0.56, 1.43), i % 3 ? '#4e822e' : '#a3ac35')
    if (i % 4 === 0) plants.tree(x, z, r(3.2, 5.1), '#759838')
  }
  for (const [x, z, h] of [
    [-9.8, -9.4, 6.8],
    [-27, -10.5, 5.3],
    [-10.1, -17.3, 8.1],
    [-14, -22.5, 6.4],
    [-32, -18.4, 8],
    [-31, -21.2, 7.3],
  ])
    plants.tree(x, z, h, r() < 0.3 ? '#d0aa43' : '#6f9b40', 0.77)
  // Plank fences, hay bales, a field gate and hand-painted roadside posts.
  fence(props, r, pathBetween(-7.7, 6.58, -23, 6.58, 9))
  fence(props, r, pathBetween(-6.44, 7.5, -6.44, 18.34, 6))
  fence(props, r, pathBetween(6.6, -7.5, 6.6, -24, 10))
  fence(props, r, pathBetween(7.6, 6.58, 18.23, 6.58, 6))
  fence(props, r, pathBetween(6.53, 8.4, 6.53, 19.5, 6))
  for (const [x, z] of [
    [-17.27, 19.61],
    [-15.37, 19.3],
    [-26.1, 14.3],
    [-28, 15.44],
    [22.31, 22.6],
    [27.7, -16.36],
  ])
    straw(props, land, x, z, r(-0.41, 0.26))
  for (let a = 0; a < 2; a++)
    for (const sign of [-1, 1])
      for (const side of [-1, 1]) {
        for (let d = 8.26; d < ((a && side < 0) || (!a && side > 0) ? 198 : 114); d += 8.69) {
          const [x, z] = a ? map(d * side, sign * 5.32) : map(sign * 5.32, d * side)
          props.box('#e5e4cf', x, 0.385, z, 0.143, 0.77, 0.143)
          props.box('#343e39', x, 0.605, z, 0.148, 0.193, 0.148)
          props.box('#ffb733', x, 0.625, z, 0.15, 0.085, 0.15)
          land.stain(x, z, 0.42, 0.43)
        }
      }
  poles(props, thin, map, [-65, -44, -26, -8.65, 11.5, 31, 52, 72])
  // The road shoulders are kept clear of crops and trees.
  for (let j = 0; j < 4700; j++) {
    const s = r() < 0.5 ? 1 : -1,
      d = r(-44, 44),
      q = s * r(5.63, 6.91)
    if (Math.abs(d) < 7.68) continue
    const [x, z] = j % 2 ? map(q, d) : map(d, q)
    const h = r(0.081, 0.37)
    plants.tuft(x, z, h, r() < 0.54 ? '#748b2a' : '#b1b744', 3)
    if (j % 16 === 0) {
      const c = j % 5 ? '#fff7d6' : '#ffbf40'
      props.put('gem', c, [x, h * 0.96, z], [0.135, 0.064, 0.129])
    }
  }
  for (let a = 0; a < 4; a++)
    for (let j = 0; j < 10; j++) {
      const t = 8.2 + j * 3.4 + r(-0.8, 1.25),
        u = (a % 2 ? 1 : -1) * r(6.95, 7.5)
      const [x, z] = a < 2 ? map(u, t * (a ? -1 : 1)) : map(t * (a === 2 ? -1 : 1), u)
      if (j % 3 === 0 && !(x > 0 && z > 0) && !(j === 0 && x < 0 && z < 0))
        plants.tree(x, z, r(3.1, 5.6), r() < 0.42 ? '#98b644' : '#759c33', 0.52)
      else plants.bush(x, z, r(0.53, 1.54), r(0.47, 1.18), r() < 0.54 ? '#6e9b31' : '#9ea636')
    }
  for (let j = 0; j < 280; j++) {
    const a = r(0, tau),
      d = r(32, 77),
      x = d * Math.sin(a),
      z = d * Math.cos(a)
    const shoulder = d < 40 ? 7.5 : 14
    if (junctionOffset(x, z) < shoulder) continue
    const k = r()
    const c = k < 0.18 ? '#b1a53f' : k < 0.46 ? '#577e37' : k < 0.78 ? '#6e9735' : '#89a542'
    plants.tree(x, z, r(4.61, 10), shade(c, r(0.8, 1.15)), r(0.51, 0.91), d < 40)
  }
  for (const [x, z, h] of [
    [-23, 11.6, 4.6],
    [-31, 10.9, 6.9],
    [15, -24, 6.4],
    [23, -16, 6.03],
    [22.26, -21, 8.7],
    [-4, 41, 8],
    [18, 29, 5.42],
    [29, 24, 6.6],
  ])
    plants.tree(x, z, h, '#729735', 0.73)
  for (let j = 0; j < 822; j++) {
    const a = r(0, tau),
      d = r(55, 147),
      x = d * Math.sin(a),
      z = d * Math.cos(a)
    const shoulder = d < 40 ? 7.5 : 14
    if (junctionOffset(x, z) < shoulder) continue
    plants.tree(x, z, r(5, 13), r() < 0.6 ? '#51803c' : '#739742', r(0.7, 1.03), false)
  }
  // Break the silhouette where the incoming roads continue into the hills.
  for (const sign of [-1, 1])
    for (let i = 0; i < 64; i++) {
      const [x, z] = map(sign * r(9, 51) * Math.sign((i % 2) - 0.5), sign * r(89, 106))
      if (junctionOffset(x, z) > 8) plants.tree(x, z, r(6, 12), '#5c823e', r(0.72, 0.91), false)
      if (junctionOffset(z, x) > 8) plants.tree(z, x, r(6, 12), '#739338', r(0.63, 0.89), false)
    }
  land.finish(scene, 27)
  plants.finish(scene)
  surface(props.finish(scene), 'building')
  thin.finish(scene, { cast: false })
}
function poles(props: Kit, thin: Kit, project: typeof map, positions: number[]) {
  // A narrow line of timber power poles skirts just one side of the road.
  let last: number[] | undefined
  for (const v of positions) {
    const q = project(v, -6.64),
      [x, z] = q
    props.beam('#847057', [x, 0, z], [x, 6.36, z], 0.21, 'tapered')
    props.box('#604934', x, 5.972, z, 0.15, 0.139, 1.91)
    for (const b of [-0.809, 0.785]) {
      props.put('rod', '#c4d8c7', [x, 6.119, z + b], [0.118, 0.23, 0.117])
      if (last) {
        let prev: XYZ = [last[0], 6.24, last[1] + b]
        for (let i = 1; i <= 15; i++) {
          const t = i / 15
          const pt: XYZ = [
            x * t + last[0] * (1 - t),
            6.24 - 0.73 * Math.sin(PI * t),
            z * t + last[1] * (1 - t) + b,
          ]
          thin.beam('#2a3836', prev, pt, 0.026, 'bar')
          prev = pt
        }
      }
    }
    last = q
  }
}

// A continuous corridor with three independently traversable side roads.
// Houses, field boundaries and lane markings use the same warp as the solver.
function corridorVillage(scene: T.Scene) {
  const land = new Land(300, '#99ac5b', 3584),
    r = random(1037),
    plants = new Plants(land, 2415)
  const props = new Kit(),
    thin = new Kit()
  meadow(land, r, 133, 3150)
  const fields = [
    [-58, -7.3, -46, -19, 1],
    [-58, -20.4, -45, -33, 2],
    [-43, -21, -33, -33, 3],
    [-19, 7, -7, 20, 0],
    [-19, 21.3, -7, 34, 1],
    [7, -7, 19, -19.1, 3],
    [7, -20.4, 19, -34, 0],
    [7, 7.1, 19, 15, 1],
    [7, 16.4, 19, 25, 2],
    [-43, 7, -33, 18, 0],
    [-57, 7, -44.5, 18, 2],
    [-57, 19.3, -45, 32, 3],
    [33, -7, 44, -19, 1],
    [45, -7, 58, -19, 0],
    [46, -20.1, 58, -34, 3],
    [33, 7, 48, 19, 0],
    [49.5, 7, 61, 19, 3],
    [50, 20, 61, 32, 1],
    [-19, -26, -7, -36, 2],
  ]
  for (const [x, z, u, v, c] of fields) patch(land, plants, r, x, z, u, v, c, Math.abs(x) < 52, lanes)
  for (const sign of [-1, 1])
    for (const side of [-1, 1]) {
      for (const [x, z, w, h] of [
        [7, 49, 12, 13],
        [33, 49, 13, 15],
        [47, 49, 14, 15],
        [76, 7, 15, 14],
        [76, 22, 15, 13],
        [76, 49, 15, 16],
        [93, 8, 18, 12],
        [93, 21, 18, 14],
        [93, 50, 18, 15],
        [7, 66, 12, 12],
        [33, 66, 13, 15],
        [47, 66, 14, 15],
      ]) {
        if (x === 7 && z === 49 && side < 0) continue
        patch(
          land,
          plants,
          r,
          x * sign,
          z * side,
          (x + w) * sign,
          (z + h) * side,
          Math.floor(r(0, 5)),
          false,
          lanes,
        )
      }
    }
  pavedSurface(land, r, true)
  const homes = [
    [-13.2, -13.4, 8.13, 6, 4.36, 0.02],
    [-13.4, -21.28, 7.14, 5.39, 5.4, -0.04],
    [-37.32, -12.84, 7.22, 5.9, 5.46, 0.11],
    [-43.85, -13.24, 4.34, 5.56, 3.23, -0.02],
    [37.53, -26.45, 8, 6.25, 4.51, -0.15],
    [41.23, 24.68, 8.45, 6.21, 4.28, 0.05],
    [-38.15, 24.96, 8.26, 5.33, 3.95, 0.04],
    [12.8, 31.4, 7.43, 6.68, 4.7, -0.01],
    [36.8, 32.3, 6.42, 5.62, 5.68, 0.18],
    [-37.74, 32.1, 6.8, 5.7, 5.4, 0.11],
    [12, -54, 8.7, 5.84, 5.02, 0.13],
    [-13, -54, 8.3, 6.77, 3.96, -0.21],
  ]
  for (const [index, [u, v, w, l, h, yaw]] of homes.entries()) {
    const [x, z] = lanes(u, v)
    house(props, land, x, z, w, l, h, yaw, r, index > 6)
    if (index === 0 || index === 2) {
      const entry = pathBetween(u, v + l * 0.5, u, -5.07, 10, lanes)
      land.path(entry, '#b2a58a', 2.84)
      land.path(entry, '#d2c5ac', 2.12)
    }
  }
  // Courtyard walls with a tiled cap and a break at the entrance.
  for (const [x, z, w, l] of [
    [-17.2, -7.7, 4, 0],
    [-9.59, -7.7, 4.37, 0],
    [-7.49, -14.6, 0, 13.9],
    [-18.63, -15.28, 0, 15.2],
    [-42.9, -7.6, 7.21, 0],
    [-33.6, -7.6, 3.48, 0],
  ]) {
    props.box(wall, x, 0.65, z, w + 0.29, 1.3, l + 0.29)
    props.box(tile, x, 1.348, z, w + 0.53, 0.14, l + 0.53)
    land.stain(x, z, w * 0.78 + 1.25, l * 0.78 + 1.25)
  }
  for (const [x, z, u, v] of [
    [-18.67, 6.6, -7.5, 6.6],
    [6.5, 8.1, 6.5, 23.7],
    [7.84, 6.62, 18.1, 6.62],
    [18.94, -6.57, 7.85, -6.57],
    [32.54, 7.52, 32.54, 19.43],
    [-45.88, 6.65, -33.66, 6.65],
    [33.5, -6.57, 45.85, -6.57],
    [-19.56, 8.07, -19.56, 22.71],
  ]) {
    fence(props, r, pathBetween(x, z, u, v, Math.ceil(Math.hypot(u - x, v - z) / 1.76), lanes))
  }
  for (const [u, v] of [
    [-17, 19.4],
    [-15.25, 19.21],
    [-12.5, 20.1],
    [44.4, -17.3],
    [38.9, 19.83],
    [40.5, 19.7],
    [-37.8, 17.8],
    [-35.9, 17.6],
  ]) {
    const [x, z] = lanes(u, v)
    straw(props, land, x, z, r(-0.39, 0.32))
  }
  poles(props, thin, lanes, [-102, -82, -58, -45, -34, -17.9, 8.04, 18.22, 35.3, 53, 80, 101])
  const sites = avenues
  const nearRoad = (u: number, v: number, d: number) =>
    crossStreets.some((c) => Math.abs(v - c) < d) || sites.some((c) => Math.abs(u - c) < d)
  for (const { x0, along } of [
    ...sites.map((x0) => ({ x0, along: false })),
    ...crossStreets.map((x0) => ({ x0, along: true })),
  ]) {
    const edge = (d: number, b: number) => (along ? lanes(d, x0 + b) : lanes(x0 + b, d))
    const crossing = (d: number) => (along ? sites : crossStreets).some((c) => Math.abs(d - c) < 7.5)
    for (const side of [-1, 1]) {
      for (let d = along ? -112 : -82; d <= (along ? 113 : 81); d += along ? 8.8 : 8.1) {
        if (crossing(d)) continue
        const [x, z] = edge(d, side * 5.29)
        props.box('#e5e4cf', x, 0.385, z, 0.143, 0.77, 0.143)
        props.box('#343e39', x, 0.605, z, 0.148, 0.193, 0.148)
        props.box('#ffb733', x, 0.625, z, 0.15, 0.085, 0.15)
        land.stain(x, z, 0.42, 0.43)
      }
      for (let j = 0; j < (along && x0 === 0 ? 1500 : 805); j++) {
        const d = along ? r(-109, 109) : r(-80, 80)
        if (crossing(d)) continue
        const [x, z] = edge(d, r(5.67, 6.81) * side)
        const h = r(0.076, 0.37)
        plants.tuft(x, z, h, r() < 0.54 ? '#748b2a' : '#b1b744', 3)
        if (j % 17 === 0)
          props.put('gem', j % 3 ? '#fff6ce' : '#ffb94c', [x, h * 0.96, z], [0.133, 0.064, 0.134])
        if (j % 31 === 0) plants.bush(x, z, r(0.52, 1.25), r(0.47, 1.01), j % 3 ? '#6c982e' : '#a2af3d')
      }
    }
  }
  for (const [u, v, h] of [
    [-45, -8.4, 5.4],
    [-33.71, -9.25, 6.55],
    [-18, -10.26, 6.21],
    [-9.16, -9.13, 4.87],
    [-8, -18, 6.68],
    [-17.5, -24, 6.1],
    [8.25, -14.5, 6.33],
    [18.23, -7.68, 4.4],
    [32.9, -10.16, 6.75],
    [43, -7.23, 5.81],
    [45.56, -19, 7.42],
    [-46.43, 9.75, 5.26],
    [-43.6, 18.81, 7.28],
    [-32.77, 15.52, 4.8],
    [-18.29, 16.52, 5.64],
    [-7.4, 23, 6.56],
    [18.86, 18.54, 6.08],
    [13.2, 26.52, 5.65],
    [34.32, 22, 7.52],
    [47.21, 11.3, 6.42],
  ]) {
    const [x, z] = lanes(u, v)
    plants.tree(x, z, h, r() < 0.21 ? '#d3ae48' : '#749939', r(0.58, 0.76))
  }
  for (let j = 0; j < 1700; j++) {
    const a = r(0, tau),
      d = r(35, 147),
      u = d * Math.sin(a),
      v = d * Math.cos(a)
    if ((Math.abs(u) < 55 && Math.abs(v) < 34) || nearRoad(u, v, 7.5)) continue
    if (homes.some(([x, z, w, l]) => Math.abs(x - u) < w / 2 + 1.3 && Math.abs(z - v) < l / 2 + 1.3)) continue
    const [x, z] = lanes(u, v)
    const c = ['#a8a743', '#588236', '#729239', '#88a33b'][j % 4]
    plants.tree(x, z, r(5, 11.92), shade(c, r(0.8, 1.12)), r(0.58, 0.94), d < 42)
  }
  // Belt of mature trees along the distant field boundaries. Place the
  // gaps in the windbreak on the incoming lanes themselves.
  for (const side of [-1, 1])
    for (let j = 0; j < 136; j++) {
      const u = r(-120, 120),
        v = side * r(53, 101)
      if (nearRoad(u, v, 6.83)) continue
      const [x, z] = lanes(u, v)
      plants.tree(x, z, r(7.2, 15.2), r() > 0.5 ? '#547830' : '#739337', r(0.81, 1.06), false)
    }
  land.finish(scene, 27)
  plants.finish(scene)
  surface(props.finish(scene), 'building')
  thin.finish(scene, { cast: false })
}
