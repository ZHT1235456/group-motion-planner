import * as T from 'three'
import type { Disc } from '../simulation/scenes.ts'
import { tau, shade, lerpColor } from './kit'
import type { Paint } from './kit'
import type { Random } from './landscape'
import { surface } from './materials'

export const coastSize = 264
export type Outline = [number, number][]

// Build a solid outcrop from boulders sharing a dominant geological strike.
// The waterline of each one is also the contour used for the coastal foam.
export class Outcrops {
  private pos: number[] = []
  private col: number[] = []
  private idx: number[] = []
  contours: Outline[] = []
  constructor(private rand: Random) {}
  boulder(x: number, z: number, r: number, h: number, base: Paint, az: number, flat = false, far = false) {
    const rand = this.rand
    const n = flat ? 63 : far ? 15 : r > 1.8 ? 36 : r > 0.75 ? 21 : 12
    const levels = flat ? 10 : far ? 5 : r > 1.8 ? 13 : r > 0.75 ? 8 : 5
    const begin = this.pos.length / 3
    const p = rand(0, tau),
      q = rand(0, tau),
      w = rand(0, tau)
    const u = Math.cos(az),
      v = Math.sin(az)
    const squeeze = flat ? 1 : rand(0.64, 0.98)
    const ledge = flat ? 0.6 : rand(0.08, 0.5),
      skew = flat ? 0 : rand(-0.28, 0.28)
    const lean = flat ? 0 : rand(-0.17, 0.1)
    const roundness = rand(0.68, 1.47),
      rim: Outline = []
    const tint = new T.Color(base)
    const add = (x: number, y: number, z: number, light: number) => {
      this.pos.push(x, y, z)
      this.col.push(tint.r * light, tint.g * light, tint.b * light)
    }
    for (let k = 0; k <= levels; k++) {
      const t = (k - 1) / (levels - 1),
        a = Math.max(t, 0)
      const height = 1 - Math.pow(1 - a, 1.52)
      const scale = ledge + (1 - ledge) * Math.cos(a ** roundness * 1.433)
      const terrace = Math.cos(a * 23 + p) * 0.033 + Math.sin(a * 11 + q) * 0.031
      for (let j = 0; j < n; j++) {
        const ang = (tau * j) / n
        const sn = Math.sin(ang),
          cs = Math.cos(ang)
        const ridge =
          0.078 * Math.sin(ang * 3 + p + 0.64 * a) +
          0.071 * Math.sin(5 * ang + q - 0.7 * a) +
          0.046 * Math.cos(ang * 8 + w - 1.73 * a)
        const block = 0.044 * Math.sin(ang * 12 + p + a * 2.6) + rand(-0.027, 0.027)
        const sc = scale * (0.863 + ridge + block + terrace) * (k === 0 ? 1.06 : 1)
        let dx = cs * sc + a * skew,
          dz = sn * sc * squeeze + a * lean
        const clamp = Math.max(1, Math.sqrt(dx * dx + dz * dz))
        dx /= clamp
        dz /= clamp
        const sx = x + r * (dx * u - dz * v),
          sz = z + r * (dz * u + dx * v)
        const fracture =
          0.087 * cs +
          0.064 * Math.sin(ang * 3 + w + 0.73 * a) +
          0.034 * Math.cos(ang * 6 + p) +
          0.026 * Math.cos(ang * 12 + q)
        const b = flat ? height : height * (1 + fracture + rand(-0.036, 0.036))
        const y = k === 0 ? -0.33 : h * b
        const light =
          (0.54 + 0.52 * height + rand(-0.045, 0.045)) * (1 + 0.57 * ridge + 0.41 * block + terrace)
        add(sx, y, sz, light)
        if (k === 1) rim.push([sx, sz])
        if (k > 0) {
          const i = begin + k * n + j,
            next = begin + k * n + ((j + 1) % n)
          this.idx.push(i - n, i, next, next, next - n, i - n)
        }
      }
    }
    const peak = this.pos.length / 3
    add(x + r * (skew * u - lean * v), h * (flat ? 1 : 1.028), z + r * (lean * u + skew * v), 1.14)
    for (let i = 0; i < n; i++) this.idx.push(peak, peak - n + ((i + 1) % n), peak - n + i)
    if (!far || Math.max(Math.abs(x), Math.abs(z)) < coastSize / 2 - 2) this.contours.push(rim)
  }
  cluster(o: Disc, far = false) {
    const rand = this.rand
    const strike = rand(-0.9, 0.55),
      a = rand(0, tau)
    const base = lerpColor('#555854', '#bdb49f', rand(0.27, 0.86))
    const h = o.r * rand(far ? 0.51 : 0.39, far ? 1.16 : 0.89)
    const d = rand(0.04, 0.19) * o.r
    this.boulder(o.x + d * Math.cos(a), o.z + d * Math.sin(a), o.r - d, h, base, strike, false, far)
    const count = far ? 7 : 15
    for (let j = 0; j < count; j++) {
      const angle = a + 2.4 * (j + 1) + rand(-0.17, 0.17)
      const radius = o.r * (j < 3 ? rand(0.32, 0.55) : j < 7 ? rand(0.19, 0.37) : rand(0.069, 0.205))
      const dist = (o.r - radius) * rand(0.74, 1)
      const x = o.x + dist * Math.cos(angle),
        z = o.z + dist * Math.sin(angle)
      const y = radius * rand(0.49, j < 5 ? 1.73 : 1.28)
      this.boulder(x, z, radius, y, shade(base, rand(0.65, 1.24)), strike + rand(-0.52, 0.56), false, far)
    }
  }
  finish(scene: T.Scene) {
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3))
    geo.setAttribute('color', new T.Float32BufferAttribute(this.col, 3))
    geo.setIndex(this.idx)
    geo.computeVertexNormals()
    const rock = new T.Mesh(
      geo,
      new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.87, metalness: 0.016 }),
    )
    rock.castShadow = rock.receiveShadow = true
    rock.name = 'Windward granite'
    surface(rock, 'rock')
    scene.add(rock)
    return this.contours
  }
}

// Two-pass chamfer distance transform, independent of the number of boulders.
// Distance zero is the actual intersecting polygon at mean sea level.
export function coastline(contours: Outline[]) {
  const n = 2048,
    k = n / coastSize
  const cv = document.createElement('canvas')
  cv.width = cv.height = n
  const g = cv.getContext('2d', { willReadFrequently: true })!
  g.translate(n / 2, n / 2)
  g.scale(k, k)
  for (const poly of contours) {
    g.beginPath()
    g.moveTo(...poly[0])
    for (let j = 1; j < poly.length; j++) g.lineTo(...poly[j])
    g.closePath()
    g.fill()
  }
  const mask = g.getImageData(0, 0, n, n).data
  const field = new Float32Array(n * n)
  const pixels = new Uint8Array(n * n * 4)
  for (let i = 0; i < field.length; i++) field[i] = mask[4 * i + 3] > 95 ? 0 : 9999
  const diag = 1.41421356
  for (let z = 1; z < n; z++) {
    for (let x = 1; x < n - 1; x++) {
      const i = z * n + x
      field[i] = Math.min(
        field[i],
        field[i - 1] + 1,
        field[i - n] + 1,
        field[i - n - 1] + diag,
        field[i - n + 1] + diag,
      )
    }
  }
  for (let z = n - 2; z >= 0; z--) {
    for (let x = n - 2; x > 0; x--) {
      const i = z * n + x
      const gap =
        (field[i] = Math.min(
          field[i],
          field[i + 1] + 1,
          field[i + n] + 1,
          field[i + n + 1] + diag,
          field[i + n - 1] + diag,
        )) / k
      pixels[i * 4] = Math.max(0, (2.5 - gap) * 73)
      pixels[i * 4 + 1] = Math.max(0, (12.45 - gap) * 19)
      pixels[i * 4 + 2] = Math.max(0, 255 - gap * 70)
      pixels[i * 4 + 3] = 255
    }
  }
  return new T.DataTexture(pixels, n, n)
}
