import * as T from 'three'
import { Kit, random, PI, shade } from './kit'
import type { Paint, XYZ } from './kit'

type Herb = 'fern' | 'palm' | 'broad' | 'ivy'
const species: Herb[] = ['fern', 'palm', 'broad', 'ivy']

// The four atlas cells are drawn at load time. Each blade is bent in 3D,
// with the midrib, veins, leaflets and torn edges in the alpha channel.
function leafAtlas() {
  const atlas = document.createElement('canvas')
  atlas.width = atlas.height = 1024
  const g = atlas.getContext('2d')!
  const r = random(7503)
  for (let j = 0; j < 4; j++) {
    g.save()
    g.translate(256 + (j % 2) * 512, 502 + Math.floor(j / 2) * 512)
    const stem = (x: number, y: number, w: number) => {
      g.strokeStyle = '#dae399'
      g.lineWidth = w
      g.beginPath()
      g.moveTo(0, 3)
      g.lineTo(x, y)
      g.stroke()
    }
    if (j < 2) {
      const count = j === 0 ? 27 : 38
      stem(0, -486, j === 0 ? 6 : 8)
      for (let i = 0; i < count; i++) {
        for (const s of [-1, 1]) {
          const t = i / count,
            y = -(53 + t * 388 + r(-3.7, 3.7))
          const w =
            (j === 0 ? 216 : 235) * Math.max(0.07, Math.sin(PI * (t * 0.849 + 0.141))) ** 0.72 * r(0.84, 1.02)
          const h = (j === 0 ? 49 : 71) + t * 12
          const gap = j === 0 ? 8.7 : 9.3
          g.save()
          g.translate(0, y)
          g.scale(s, 1)
          g.beginPath()
          g.moveTo(-1, gap)
          g.bezierCurveTo(w * 0.41, gap - h * 0.478, w * 0.81, gap - h * 1.12, w, -h)
          g.quadraticCurveTo(w * 0.68, -h - 17, w * 0.45, -h * 0.78 - gap)
          g.quadraticCurveTo(w * 0.11, -h * 0.24 - gap, -1, -gap)
          const grad = g.createLinearGradient(0, 0, w, -h)
          grad.addColorStop(0, i % 3 === 0 ? '#89947f' : '#b2c193')
          grad.addColorStop(0.53, s > 0 ? '#e2efd1' : '#eff2e1')
          grad.addColorStop(1, i % 4 === 0 ? '#d3d7a6' : '#b9c28c')
          g.fillStyle = grad
          g.fill()
          g.strokeStyle = '#f6f3b0'
          g.lineWidth = 1.26
          g.beginPath()
          g.moveTo(0, 0)
          g.quadraticCurveTo(w * 0.68, -h, w, -h)
          g.stroke()
          g.restore()
        }
      }
      g.fillStyle = '#d9ecbc'
      g.beginPath()
      g.moveTo(0, -408)
      g.quadraticCurveTo(-39, -449, 0, -486)
      g.quadraticCurveTo(32, -449, 0, -408)
      g.fill()
      stem(0, -466, 3)
    } else {
      g.beginPath()
      if (j === 2) {
        g.moveTo(0, -61)
        g.bezierCurveTo(-233, -33, -306, -378, 0, -489)
        g.bezierCurveTo(291, -373, 256, -47, 0, -61)
      } else {
        g.moveTo(0, -99)
        g.bezierCurveTo(-153, 25, -287, -109, -202, -233)
        g.bezierCurveTo(-142, -324, -33, -355, 0, -486)
        g.bezierCurveTo(30, -354, 134, -326, 203, -233)
        g.bezierCurveTo(277, -113, 169, 31, 0, -99)
      }
      g.closePath()
      const grad = g.createLinearGradient(-206, 0, 219, 8)
      for (const [u, col] of [
        [0, '#ced388'],
        [0.29, '#feffec'],
        [0.492, '#c0cfb3'],
        [0.501, '#839f86'],
        [0.853, '#c2dbc1'],
        [1, '#f0f4b5'],
      ] as const)
        grad.addColorStop(u, col)
      g.fillStyle = grad
      g.fill()
      g.save()
      g.clip()
      for (const s of [-1, 1])
        for (let i = 0; i < 35; i++) {
          const y = -67 - i * 11.75
          g.lineWidth = i % 3 === 0 ? 2.4 : 1.25
          g.strokeStyle = i % 3 === 0 ? 'rgba(255,252,197,.61)' : 'rgba(36,57,31,.26)'
          g.beginPath()
          g.moveTo(0, y)
          g.quadraticCurveTo(s * 134, y - 42, s * 226, y - 138)
          g.stroke()
          if (j === 2 && r() < 0.152) {
            g.globalCompositeOperation = 'destination-out'
            g.beginPath()
            g.moveTo(s * r(42, 138), y - 56)
            g.lineTo(s * 229, y - 99)
            g.lineTo(s * 212, y - 84)
            g.fill()
            g.globalCompositeOperation = 'source-over'
          }
        }
      g.restore()
      stem(0, -469, 5.1)
    }
    g.restore()
  }
  const tex = new T.CanvasTexture(atlas)
  tex.anisotropy = 8
  return tex
}

function blade(key: Herb, index: number) {
  const pos: number[] = [],
    colors: number[] = [],
    uv: number[] = [],
    faces: number[] = []
  const palm = key === 'palm',
    ivy = key === 'ivy'
  const steps = ivy ? 7 : palm ? 14 : 8
  for (let j = 0; j <= steps; j++) {
    const t = j / steps
    const y = ivy ? -t : palm ? 1.785 * t - 2.007 * t * t : 2.45 * t - 1.869 * t * t
    const d = ivy ? t * 0.276 + 0.081 * Math.sin(PI * t) : t
    for (let k = 0; k < 3; k++) {
      const across = k - 1
      const dark = 0.53 + 0.51 * t + 0.154 * Math.sin(PI * t) + (k === 1 ? 0.082 : 0)
      const droop = ivy ? 0 : Math.abs(across) * (palm ? 0.131 : 0.062) * Math.sin(PI * t)
      pos.push(
        across * 0.5 + (ivy ? 0.137 : 0.029) * Math.sin(t * PI),
        y - droop,
        d - (ivy ? 0.071 * across * across : 0),
      )
      colors.push(dark, dark, dark * 0.915)
      uv.push(
        ((index % 2) + 0.011 + (0.978 * k) / 2) / 2,
        (1 - Math.floor(index / 2) + 0.011 + 0.978 * t) / 2,
      )
      if (j > 0 && k > 0) {
        const i = j * 3 + k
        faces.push(i - 4, i - 1, i, i - 4, i, i - 3)
      }
    }
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geo.setIndex(faces)
  geo.computeVertexNormals()
  if (!ivy && !palm) {
    // Keep the same textured blade and normals at all distances. From an
    // aerial view only its two edges and the curve of the leaf are visible.
    const levels = [{ start: 0, count: faces.length }]
    for (const stride of [2, 4]) {
      const start = faces.length
      for (let j = stride; j <= steps; j += stride) {
        const a = (j - stride) * 3,
          b = j * 3
        faces.push(a, a + 2, b + 2, a, b + 2, b)
      }
      levels.push({ start, count: faces.length - start })
    }
    geo.userData.levels = levels
    geo.setIndex(faces)
    geo.setDrawRange(0, levels[0].count)
  }
  return geo
}

export class Understory {
  private r = random(8924)
  private kit = new Kit()
  private shapes = species.map(blade)
  detail(height: number) {
    // Eight bent sections close up, four for intermediate distances
    // and two in distant views. Draw only one index range per mesh.
    const level = height > 82 ? 2 : height > 44 ? 1 : 0
    for (const geometry of this.shapes) {
      if (!geometry.userData.levels) continue
      const { start, count } = geometry.userData.levels[level]
      geometry.setDrawRange(start, count)
    }
  }
  palm(p: XYZ, angle: number, l: number, h: number, color: Paint) {
    this.kit.put(this.shapes[1], color, p, [l * 0.317, h * 0.814, l], [0, angle, this.r(-0.096, 0.096)])
  }
  ivy(p: XYZ, a: number, tint: Paint) {
    for (const s of [-1, 1]) {
      const size = this.r(0.19, 0.367)
      this.kit.put(
        this.shapes[3],
        shade(tint, this.r(0.73, 1.41)),
        p,
        [size * 0.804, size, size],
        [-0.395, PI / 2 - a + s * 0.489, s * 0.618],
      )
    }
  }
  plant(x: number, z: number, h: number, w: number, c: Paint, broad = false) {
    const r = this.r
    const n = broad ? 8 : 10
    for (let j = 0; j < n; j++) {
      const y = r(0.58, 1.22) * h
      const l = r(0.459, 1.09) * w
      const angle = j * 2.398 + r(-0.236, 0.216)
      this.kit.put(
        this.shapes[broad ? 2 : 0],
        shade(c, r(0.662, 1.236)),
        [x, 0.016, z],
        [l * (broad ? 0.66 : 0.492), y, l],
        [r(-0.159, 0.147), angle, r(-0.169, 0.169)],
      )
    }
  }
  finish(scene: T.Scene) {
    const layer = this.kit.finish(scene)
    const mat = new T.MeshLambertMaterial({
      map: leafAtlas(),
      alphaTest: 0.4,
      side: T.DoubleSide,
      alphaToCoverage: true,
      vertexColors: true,
      emissive: 0x050c02,
    })
    const ground = mat.clone()
    ground.userData.groundCover = true
    const old = new Set<T.Material>()
    layer.traverse((o) => {
      if (o instanceof T.Mesh) {
        old.add(o.material)
        o.material = o.geometry === this.shapes[0] || o.geometry === this.shapes[2] ? ground : mat
      }
    })
    old.forEach((m) => m.dispose())
    return layer
  }
}
