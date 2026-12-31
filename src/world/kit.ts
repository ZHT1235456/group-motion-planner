import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { seedRandom } from '../simulation/scenes.ts'

export const PI = Math.PI,
  tau = 2 * PI
export type XYZ = [number, number, number]
export type Paint = string | number | T.Color
const Y = new T.Vector3(0, 1, 0)
const primitive = {
  box: new T.BoxGeometry(),
  round: new RoundedBoxGeometry(1, 1, 1, 1, 0.105),
  pill: new RoundedBoxGeometry(1, 1, 1, 2, 0.235),
  stone: new T.DodecahedronGeometry(0.5, 0),
  gem: new T.IcosahedronGeometry(0.5, 0),
  globe: new T.IcosahedronGeometry(0.5, 1),
  sphere: new T.SphereGeometry(0.5, 16, 10),
  rod: new T.CylinderGeometry(0.5, 0.5, 1, 8),
  bar: new T.CylinderGeometry(0.5, 0.5, 1, 5),
  pipe: new T.CylinderGeometry(0.5, 0.5, 1, 24),
  tapered: new T.CylinderGeometry(0.29, 0.5, 1, 7),
  cone: new T.ConeGeometry(0.5, 1, 8),
  tire: new T.TorusGeometry(0.385, 0.115, 8, 28),
  rim: new T.TorusGeometry(0.46, 0.04, 6, 32),
} satisfies Record<string, T.BufferGeometry>
type Shape = keyof typeof primitive
const shared = new Set<T.BufferGeometry>(Object.values(primitive))
export const shade = (base: Paint, k: number) => new T.Color(base).multiplyScalar(k)
export const lerpColor = (a: Paint, b: Paint, u: number) => new T.Color(a).lerp(new T.Color(b), u)
export function random(seed: number) {
  const r = seedRandom(seed)
  return (a = 0, b = 1) => a + (b - a) * r()
}
const vec = (v: XYZ) => new T.Vector3(...v)
const orient = (rot: XYZ | T.Quaternion) =>
  rot instanceof T.Quaternion ? rot : new T.Quaternion().setFromEuler(new T.Euler(...rot, 'YXZ'))

type Item = { m: T.Matrix4; c: T.Color }

// The same modelling primitives work in two modes. A moving vehicle is
// baked down to one mesh. Trees and architecture reuse instanced geometry.
export class Kit {
  private parts = new Map<T.BufferGeometry, Item[]>()
  private positions: number[] = []
  private colors: number[] = []
  private transform = new T.Matrix4()
  private p = new T.Vector3()
  private col = new T.Color()
  local(pos: XYZ, yaw: number, fn: () => void, scale: XYZ = [1, 1, 1]) {
    const prev = this.transform
    this.transform = prev.clone().multiply(new T.Matrix4().compose(vec(pos), orient([0, yaw, 0]), vec(scale)))
    fn()
    this.transform = prev
  }
  put(kind: Shape | T.BufferGeometry, c: Paint, pos: XYZ, size: XYZ, rot: XYZ | T.Quaternion = [0, 0, 0]) {
    const g = typeof kind === 'string' ? primitive[kind] : kind
    if (!this.parts.has(g)) this.parts.set(g, [])
    const m = new T.Matrix4().compose(vec(pos), orient(rot), vec(size)).premultiply(this.transform)
    this.parts.get(g)!.push({ m, c: new T.Color(c) })
  }
  box(c: Paint, x: number, y: number, z: number, w: number, h: number, l: number, yaw = 0) {
    this.put('box', c, [x, y, z], [w, h, l], [0, yaw, 0])
  }
  beam(c: Paint, a: XYZ, b: XYZ, d: number, shape: Shape = 'rod', width = d) {
    const p = vec(a),
      v = vec(b).sub(p),
      len = v.length()
    if (len < 1e-6) return
    p.addScaledVector(v, 0.5)
    this.put(shape, c, p.toArray(), [d, len, width], new T.Quaternion().setFromUnitVectors(Y, v.normalize()))
  }
  tri(c: Paint, a: XYZ, b: XYZ, d: XYZ) {
    this.col.set(c)
    for (const v of [a, b, d]) {
      this.p.fromArray(v).applyMatrix4(this.transform)
      this.positions.push(this.p.x, this.p.y, this.p.z)
      this.colors.push(this.col.r, this.col.g, this.col.b)
    }
  }
  quad(c: Paint, a: XYZ, b: XYZ, d: XYZ, e: XYZ) {
    this.tri(c, a, b, d)
    this.tri(c, a, d, e)
  }
  finish(
    parent: T.Object3D,
    options: {
      cast?: boolean
      receive?: boolean
      merge?: boolean
      shiny?: boolean
      basic?: boolean
      side?: T.Side
    } = {},
  ) {
    const {
      cast = true,
      receive = true,
      merge = false,
      shiny = false,
      basic = false,
      side = T.FrontSide,
    } = options
    const group = new T.Group()
    let plain: T.Material | undefined, tinted: T.Material | undefined
    const material = (colored: boolean, doubleSide = false) => {
      const props = { vertexColors: colored, side: doubleSide ? T.DoubleSide : side }
      return basic
        ? new T.MeshBasicMaterial(props)
        : shiny
          ? new T.MeshPhongMaterial({ ...props, specular: 0x494d4f, shininess: 28 })
          : new T.MeshLambertMaterial(props)
    }
    const add = (mesh: T.Mesh) => {
      mesh.castShadow = cast
      mesh.receiveShadow = receive
      group.add(mesh)
    }
    const positions: number[] = [],
      normals: number[] = [],
      colors: number[] = [],
      indices: number[] = []
    for (const [geo, items] of this.parts) {
      if (!merge) {
        plain ??= material(false)
        const mat = geo.getAttribute('color') ? (tinted ??= material(true)) : plain
        const mesh = new T.InstancedMesh(geo, mat, items.length)
        items.forEach((p, i) => {
          mesh.setMatrixAt(i, p.m)
          mesh.setColorAt(i, p.c)
        })
        add(mesh)
        continue
      }
      const pos = geo.getAttribute('position'),
        norm = geo.getAttribute('normal')
      const v = new T.Vector3(),
        m3 = new T.Matrix3()
      for (const { m, c } of items) {
        const base = positions.length / 3
        m3.getNormalMatrix(m)
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(m)
          positions.push(v.x, v.y, v.z)
          v.fromBufferAttribute(norm, i).applyNormalMatrix(m3)
          normals.push(v.x, v.y, v.z)
          colors.push(c.r, c.g, c.b)
        }
        if (geo.index) {
          for (let i = 0; i < geo.index.count; i++) indices.push(base + geo.index.getX(i))
        } else for (let i = 0; i < pos.count; i++) indices.push(i + base)
      }
    }
    if (positions.length) {
      const geo = new T.BufferGeometry()
      geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
      geo.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
      geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
      geo.setIndex(indices)
      add(new T.Mesh(geo, material(true)))
    }
    if (this.positions.length) {
      const geo = new T.BufferGeometry()
      geo.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3))
      geo.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3))
      geo.computeVertexNormals()
      add(new T.Mesh(geo, material(true, true)))
    }
    parent.add(group)
    return group
  }
}

// A world-coordinate paint surface for terrain. Paths and ambient occlusion
// are drawn in metres, so road markings use exactly the planning coordinates.
export class Land {
  canvas = document.createElement('canvas')
  ctx: CanvasRenderingContext2D
  size: number
  res: number
  constructor(size: number, base: string, res = 2048) {
    this.size = size
    this.res = res
    this.canvas.width = this.canvas.height = res
    const g = (this.ctx = this.canvas.getContext('2d', { willReadFrequently: true })!)
    g.fillStyle = base
    g.fillRect(0, 0, res, res)
    g.translate(res / 2, res / 2)
    g.scale(res / size, res / size)
  }
  path(points: number[][], color: string, width = 0, dash: number[] = []) {
    if (!points.length) return
    const g = this.ctx
    g.beginPath()
    g.moveTo(points[0][0], points[0][1])
    for (let j = 1; j < points.length; j++) g.lineTo(points[j][0], points[j][1])
    if (width) {
      g.lineWidth = width
      g.strokeStyle = color
      g.setLineDash(dash)
      g.stroke()
    } else {
      g.fillStyle = color
      g.fill()
    }
  }
  stain(x: number, z: number, wx: number, wz: number, color = 'rgba(28,32,18,.52)', angle = 0) {
    const g = this.ctx
    g.save()
    g.translate(x, z)
    g.rotate(angle)
    g.scale(wx, wz)
    const grad = g.createRadialGradient(0, 0, 0.05, 0, 0, 1)
    grad.addColorStop(0, color)
    grad.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = grad
    g.fillRect(-1, -1, 2, 2)
    g.restore()
  }
  finish(scene: T.Object3D, grain = 16, y = 0) {
    const r = seedRandom(2986),
      size = this.res
    const pixels = this.ctx.getImageData(0, 0, size, size)
    const { data } = pixels
    for (let i = 0; i < data.length; i += 4) {
      const a = (r() - 0.5) * grain
      data[i] += a
      data[i + 1] += a
      data[i + 2] += a
    }
    this.ctx.putImageData(pixels, 0, 0)
    const map = new T.CanvasTexture(this.canvas)
    map.anisotropy = 8
    map.colorSpace = T.SRGBColorSpace
    const mat = new T.MeshLambertMaterial({ map })
    const ground = new T.Mesh(new T.PlaneGeometry(this.size, this.size), mat)
    ground.userData.land = true
    ground.renderOrder = 8
    ground.receiveShadow = true
    ground.rotation.x = -PI / 2
    ground.position.y = y
    scene.add(ground)
  }
}

export function contact(parent: T.Object3D, w: number, l: number, opacity: number, y: number) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 96
  const ctx = canvas.getContext('2d')!
  const grad = ctx.createRadialGradient(48, 48, 0, 48, 48, 48)
  grad.addColorStop(0, 'rgba(8,16,21,1)')
  grad.addColorStop(0.45, 'rgba(8,16,21,.82)')
  grad.addColorStop(0.78, 'rgba(8,16,21,.29)')
  grad.addColorStop(1, 'rgba(8,16,21,0)')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 96, 96)
  const mat = new T.MeshBasicMaterial({
    map: new T.CanvasTexture(canvas),
    transparent: true,
    opacity,
    depthWrite: false,
  })
  const m = new T.Mesh(new T.PlaneGeometry(w, l), mat)
  m.rotation.x = -PI / 2
  m.position.y = y
  parent.add(m)
  return m
}

export function cleanup(root: T.Object3D) {
  const materials = new Set<T.Material>()
  const textures = new Set<T.Texture>()
  const geometries = new Set<T.BufferGeometry>()
  root.traverse((o) => {
    const m = o as T.Mesh
    if (m.geometry && !shared.has(m.geometry)) geometries.add(m.geometry)
    if (m.material) {
      if (Array.isArray(m.material)) m.material.forEach((mat) => materials.add(mat))
      else materials.add(m.material)
    }
    if (m instanceof T.InstancedMesh) m.dispose()
    if (o instanceof T.DirectionalLight) o.shadow.dispose()
  })
  materials.forEach((m) => {
    for (const v of m.userData.maps ?? []) if (v instanceof T.Texture) textures.add(v)
    for (const v of Object.values(m)) if (v instanceof T.Texture) textures.add(v)
    if (m instanceof T.ShaderMaterial)
      for (const u of Object.values(m.uniforms)) if (u.value instanceof T.Texture) textures.add(u.value)
    m.dispose()
  })
  textures.forEach((t) => t.dispose())
  geometries.forEach((g) => g.dispose())
  root.clear()
  root.removeFromParent()
}
