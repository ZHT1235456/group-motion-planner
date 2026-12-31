import * as T from 'three'
import type { XYZ } from './kit'

// The route surface is planar. Project the main sections into its tangent
// plane, then triangulate their convex hull, with a translucent penumbra.
// No need to re-render the entire village shadow map on every physics tick.
export function groundShadow(parent: T.Group, sections: XYZ[], y = 0.014, opacity = 0.44) {
  const n = sections.length,
    geo = new T.BufferGeometry()
  const pos = new T.BufferAttribute(new Float32Array(3 * (1 + 2 * n)), 3)
  const color = new T.BufferAttribute(new Float32Array(4 * (1 + 2 * n)), 4)
  const ix = new T.BufferAttribute(new Uint16Array(9 * n), 1)
  pos.setUsage(T.DynamicDrawUsage)
  for (let i = 0; i <= n * 2; i++) color.setXYZW(i, 0.012, 0.023, 0.032, i > n ? 0 : 1)
  geo.setIndex(ix)
  geo.setAttribute('position', pos)
  geo.setAttribute('color', color)
  const obj = new T.Mesh(
    geo,
    new T.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      opacity,
      side: T.DoubleSide,
      forceSinglePass: true,
    }),
  )
  obj.frustumCulled = false
  obj.position.y = y
  parent.add(obj)
  type V = { x: number; z: number }
  const projected = sections.map((p) => ({ x: 0, z: 0, p })),
    hull: V[] = []
  const cross = (a: V, b: V, c: V) => (b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z)
  let last = Infinity
  return (yaw: number) => {
    if (Math.abs(yaw - last) < 0.0001) return
    last = yaw
    const dx = 0.65 * Math.cos(yaw) + 0.397 * Math.sin(yaw)
    const dz = 0.65 * Math.sin(yaw) - 0.397 * Math.cos(yaw)
    for (const v of projected) {
      v.x = v.p[0] + v.p[1] * dx
      v.z = v.p[2] + v.p[1] * dz
    }
    projected.sort((a, b) => a.x - b.x || a.z - b.z)
    hull.length = 0
    const push = (v: V, min: number) => {
      while (hull.length >= min && cross(hull[hull.length - 2], hull[hull.length - 1], v) <= 0) hull.pop()
      hull.push(v)
    }
    for (const v of projected) push(v, 2)
    const split = hull.length + 1
    for (let i = n - 2; i >= 0; i--) push(projected[i], split)
    hull.pop()
    let centerX = 0,
      centerZ = 0
    for (const v of hull) {
      centerX += v.x
      centerZ += v.z
    }
    centerX /= hull.length
    centerZ /= hull.length
    pos.setXYZ(0, centerX, 0, centerZ)
    for (let i = 0; i < hull.length; i++) {
      const v = hull[i],
        a = i + 1,
        b = ((i + 1) % hull.length) + 1
      const ex = (v.x - centerX) * 0.073,
        ez = (v.z - centerZ) * 0.073
      pos.setXYZ(a, v.x - ex * 0.24, 0, v.z - ez * 0.24)
      pos.setXYZ(a + n, v.x + ex, 0, v.z + ez)
      ix.array.set([0, a, b, a, a + n, b, b, a + n, b + n], 9 * i)
    }
    geo.setDrawRange(0, hull.length * 9)
    pos.needsUpdate = ix.needsUpdate = true
  }
}
