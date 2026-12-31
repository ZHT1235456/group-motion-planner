import { surface, crownMesh, leaves } from './materials'
import * as T from 'three'
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js'
import type { Mode } from '../simulation/scenes.ts'
import { Kit, PI, tau, shade, random, lerpColor } from './kit'
import type { Land, Paint, XYZ } from './kit'

export type Random = ReturnType<typeof random>
const climate = {
  road: {
    haze: 0xdbe7df,
    sky: 0x74bce5,
    horizon: 0xfff1ce,
    soil: 0xa7aa8f,
    sun: 0xffebcc,
    power: 2.39,
    fill: 1.68,
    density: 0.0051,
  },
  sea: {
    haze: 0xc8e7f1,
    sky: 0x5eace5,
    horizon: 0xfff6dc,
    soil: 0x90bfcf,
    sun: 0xffefd4,
    power: 2.44,
    fill: 2.15,
    density: 0.0042,
  },
  forest: {
    haze: 0x97bda2,
    sky: 0x78bee1,
    horizon: 0xfff0d1,
    soil: 0x8faba5,
    sun: 0xffefc4,
    power: 2.54,
    fill: 2.14,
    density: 0.0036,
  },
}

export function illuminate(scene: T.Scene, mode: Mode, chain = false) {
  const env = climate[mode]
  scene.background = new T.Color(env.haze)
  scene.fog =
    mode === 'forest'
      ? new T.FogExp2(env.haze, env.density)
      : new T.Fog(env.haze, chain ? 116 : 144, chain ? 300 : 370)
  scene.add(new T.HemisphereLight(0xfffcf4, env.soil, env.fill))
  const sunlight = new T.DirectionalLight(env.sun, env.power)
  sunlight.position.set(-41, 63, 25).multiplyScalar(1.5)
  sunlight.castShadow = true
  const size = chain ? (mode === 'forest' ? 56 : 71) : 91
  Object.assign(sunlight.shadow.camera, {
    top: size,
    bottom: -size,
    left: -size,
    right: size,
    near: 0.1,
    far: 250,
  })
  sunlight.shadow.camera.updateProjectionMatrix()
  sunlight.shadow.mapSize.set(3072, 3072)
  sunlight.shadow.bias = -0.00015
  sunlight.shadow.normalBias = 0.026
  sunlight.shadow.radius = 2.1
  sunlight.shadow.autoUpdate = false
  sunlight.shadow.needsUpdate = true
  scene.add(sunlight)
  const rim = new T.DirectionalLight(0xc5ebff, 0.61)
  rim.position.set(16, 11, -25)
  scene.add(rim)
  // The sky belongs to the viewing direction, including in the reflected
  // camera and the six environment probe views. Ignore view translation and
  // project at the far depth so zooming out cannot clip a hole in the sky.
  const sky = new T.Mesh(
    new T.BoxGeometry(2, 2, 2),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: {
        sky: { value: new T.Color(env.sky) },
        horizon: { value: new T.Color(env.horizon) },
        fogTint: { value: new T.Color(env.haze) },
      },
      vertexShader: `
      varying vec3 vDirection;
      void main(){
        vDirection=position;
        vec4 clip=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
        gl_Position=clip.xyww;
      }`,
      fragmentShader: `
      uniform vec3 sky, horizon,fogTint;
      varying vec3 vDirection;
      // Dyadic coefficients keep adjacent noise cells in exact agreement.
      float hash(vec2 p){return fract(sin(dot(p,vec2(36.25,113.5)))*19563.918);}
      float noise(vec2 p){
        vec2 i=floor(p),f=fract(p);
        f=f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
      }
      void main(){
        vec3 dir=normalize(vDirection);
        float h=max(0.,dir.y);
        vec3 col=mix(fogTint,sky,1.-exp(-4.7*h));
        vec2 p=dir.xz/(h+.025);
        float cloud=noise(p*.78)*.52+noise(p*1.54)*.28+noise(p*3.5)*.15+noise(p*8.)*.05;
        col=mix(col,vec3(1.,.991,.965),smoothstep(.51,.78,cloud)*smoothstep(.015,.26,h)*.86);
        float sun=max(0.,dot(dir,normalize(vec3(-.77,.51,.58))));
        col+=horizon*(.45*pow(sun,8.)+.76*pow(sun,90.)+1.8*pow(sun,1700.));
        gl_FragColor=vec4(mix(fogTint,col,smoothstep(.012,.10,h)),1.);
        #include <colorspace_fragment>
      }`,
    }),
  )
  sky.frustumCulled = false
  // Draw the procedural sky last in the opaque pass. The depth test rejects
  // pixels already covered by terrain, foliage or vehicles before cloud noise.
  sky.renderOrder = 60
  scene.add(sky)
  return sunlight
}

// Terrain outside the navigable map, sampled more sparsely toward the
// horizon. A continuous surface has no open backs when orbiting outside
// the first ridge. All relief is below sea level or soil at its inner rim.
export function mountainRing(parent: T.Object3D, mode: Mode) {
  const sea = mode === 'sea',
    forest = mode === 'forest'
  const grid = new ImprovedNoise()
  const r = random(924),
    grove = random(681300)
  const points: number[] = [],
    colors: number[] = [],
    indices: number[] = []
  const near = new T.Color(sea ? '#656d59' : forest ? '#24472f' : '#526b40')
  const far = new T.Color(sea ? '#5b7581' : forest ? '#426551' : '#54714b')
  const count = forest ? 192 : sea ? 432 : 320
  const steps = 64
  const inner = sea ? 152 : forest ? 124 : 144
  const ridge = sea ? undefined : new Kit()
  const canopy = sea ? undefined : crownMesh(false, 138)
  for (let i = 0; i <= steps; i++) {
    // The sea continues beyond the outer islands. Let the last row
    // descend below the waves before it can expose its underside.
    const distance = inner + (sea ? i * 3.375 : i * 3.8 + 0.004 * i ** 3 + 3000 * (i / steps) ** 10)
    const rise = sea
      ? T.MathUtils.smoothstep(distance, inner, 202) * (1 - T.MathUtils.smoothstep(distance, 250, 368))
      : T.MathUtils.smoothstep(distance, inner, inner + 68)
    for (let j = 0; j < count; j++) {
      const a = ((j + r(-0.23, 0.23)) * tau) / count
      // Leave room for the outer bend at the corners of the rural map,
      // including the width of the tree crowns on the first ridge.
      const radius = distance + r(-1.2, 1.2) + (mode === 'road' ? 17 * Math.abs(Math.sin(2 * a)) : 0)
      const x = Math.cos(a) * radius,
        z = Math.sin(a) * radius
      // Vary the coast in world space, so widening the view reveals
      // scattered islets instead of concentric bands around the fleet.
      const large = grid.noise(x / 81, z / 81, 0.38)
      const medium = grid.noise(x / 38, z / 38, 3.61)
      const detail = grid.noise(x / 15, z / 15, 7.3)
      const field = large + medium * 0.52 + detail * 0.23 + grid.noise(x / 5.8, z / 5.8, 1.34) * 0.1
      const relief = Math.min(38, (radius - 86) * 0.098)
      const height = sea
        ? -3 + rise * (3 + relief * Math.tanh(2.45 * (field - 0.22)))
        : -1.5 + rise * (2.3 + relief * T.MathUtils.smoothstep(field, -0.54, 0.73))
      const tint = T.MathUtils.clamp((radius - inner) / 260 + 0.24 * field + 0.24, 0, 1)
      const tone = near
        .clone()
        .lerp(far, tint)
        .multiplyScalar((0.94 + 0.3 * detail + 0.23 * medium) * r(0.86, 1.08))
      points.push(x, height, z)
      colors.push(tone.r, tone.g, tone.b)
      if (i > 0) {
        const k = i * count + j,
          b = i * count + ((j + 1) % count)
        indices.push(k - count, b - count, k, k, b - count, b)
      }
      if (ridge && canopy && i < 13 && grove() < 0.67 - 0.029 * i) {
        for (let k = 0; k < (forest ? 3 : 2); k++) {
          const size = grove(4, 8.7) * (1 - i * 0.021)
          const base = forest
            ? lerpColor('#1c4832', '#547738', grove())
            : lerpColor('#335c32', '#80a145', grove())
          ridge.put(
            canopy,
            shade(base, grove(0.77, 1.13)),
            [x + grove(-3, 3), Math.max(0, height) + size * 0.42, z + grove(-3, 3)],
            [size, size * grove(0.88, 1.4), size],
            [grove(-0.25, 0.25), a, 0],
          )
        }
      }
    }
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(points, 3))
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  const mesh = new T.Mesh(geo, new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }))
  surface(mesh, sea ? 'rock' : 'road')
  if (ridge) {
    leaves(ridge.finish(parent, { cast: false, receive: false }))
    const foothills = new T.Mesh(
      new T.CircleGeometry(inner + 75, 128),
      new T.MeshLambertMaterial({ color: forest ? '#314f31' : '#456339' }),
    )
    foothills.rotation.x = -Math.PI / 2
    foothills.position.y = -0.13
    parent.add(foothills)
  }
  mesh.renderOrder = 20
  parent.add(mesh)
}

export class Plants {
  r: Random
  trunk = new Kit()
  leaves = new Kit()
  grass = new Kit()
  crowns = [crownMesh(true, 123), crownMesh(false, 541)]
  land: Land
  constructor(land: Land, seed: number) {
    this.land = land
    this.r = random(seed)
  }
  tree(x: number, z: number, h: number, c: Paint, slender = 0.57, detailed = true) {
    const { r, trunk, leaves, land } = this
    const dx = r(-0.073, 0.073) * h,
      dz = r(-0.063, 0.063) * h
    const bark = shade('#775234', r(0.81, 1.21))
    const root: XYZ = [x, 0, z],
      p: XYZ = [x + dx, h * 0.57, z + dz]
    trunk.beam(bark, root, p, h * 0.064, 'tapered')
    const n = detailed ? 8 : 4
    for (let j = 0; j < n; j++) {
      const a = j * 2.4 + r(-0.34, 0.34)
      const d = j === 0 ? 0 : h * slender * r(0.18, 0.33)
      const q: XYZ = [p[0] + d * Math.cos(a), h * (j === 0 ? 0.846 : r(0.55, 0.805)), p[2] + d * Math.sin(a)]
      if (detailed)
        trunk.beam(
          shade(bark, 0.78),
          [p[0] - dx * 0.24, h * r(0.32, 0.48), p[2] - dz * 0.24],
          q,
          h * 0.025,
          'bar',
        )
      const rad = h * (j === 0 ? 0.55 : r(0.31, 0.54)) * slender
      const sy = h * r(0.32, 0.49)
      leaves.put(
        this.crowns[+!detailed],
        shade(c, r(0.73, 1.26)),
        q,
        [rad, sy, rad * r(0.73, 1.24)],
        [r(-0.49, 0.49), a, 0.15],
      )
      if (detailed) {
        const size = rad * 0.48
        leaves.put(
          this.crowns[1],
          lerpColor(c, '#cee361', r(0.025, 0.24)),
          [q[0] + rad * 0.28, q[1] + sy * 0.27, q[2] + rad * 0.1],
          [size, size * 0.95, size],
          [0.15, a + 0.2, 0],
        )
      }
    }
    land.stain(x, z, h * slender * 0.84, h * slender * 0.84)
    land.stain(x, z, h * 0.165, h * 0.16, 'rgba(27,27,11,.69)')
  }
  bush(x: number, z: number, w: number, h: number, c: Paint) {
    const { r } = this
    this.leaves.put(
      this.crowns[0],
      c,
      [x, h * 0.39, z],
      [w, h, w * r(0.68, 1.134)],
      [0, r(0, tau), r(-0.24, 0.24)],
    )
    this.land.stain(x, z, w * 0.77, w * 0.69)
  }
  tuft(x: number, z: number, h: number, c: Paint, n = 5) {
    const { grass, r } = this
    for (let j = 0; j < n; j++) {
      const a = r(0, tau),
        d = h * r(0.13, 0.71),
        w = h * r(0.039, 0.153)
      const dx = Math.cos(a),
        dz = Math.sin(a)
      const b = x + dx * d * 0.46,
        t = z + dz * d * 0.46
      grass.tri(
        shade(c, r(0.79, 1.3)),
        [b - dz * w, 0.004, t + dx * w],
        [b + dz * w, 0.004, t - dx * w],
        [b + dx * d, h * r(0.44, 1.19), t + dz * d],
      )
    }
  }
  fern(x: number, z: number, h: number, width: number, c: Paint) {
    const { r, grass } = this
    for (let j = 0; j < 10; j++) {
      const a = j * 2.4,
        d = width * r(0.49, 1.16)
      const dx = Math.cos(a),
        dz = Math.sin(a)
      const w = d * r(0.075, 0.173),
        y = h * r(0.46, 1.05)
      const k = shade(c, r(0.76, 1.19))
      const tip: XYZ = [x + dx * d, y * r(0.38, 1.19), z + dz * d]
      const edge0: XYZ = [x + dx * d * 0.47 - dz * w, y * 0.93, z + dz * d * 0.47 + dx * w]
      const edge1: XYZ = [x + dx * d * 0.47 + dz * w, y * 0.93, z + dz * d * 0.47 - dx * w]
      const mid: XYZ = [x + dx * d * 0.49, y, z + dz * d * 0.49]
      grass.tri(k, [x, 0.035, z], edge0, mid)
      grass.tri(k, mid, edge0, tip)
      grass.tri(shade(k, 0.83), [x, 0.035, z], edge1, mid)
      grass.tri(shade(k, 0.83), mid, edge1, tip)
    }
    this.land.stain(x, z, width, width)
  }
  finish(parent: T.Object3D) {
    surface(this.trunk.finish(parent), 'wood')
    leaves(this.leaves.finish(parent))
    this.grass.finish(parent, { cast: false })
  }
}
export function meadow(land: Land, r: Random, span: number, count: number) {
  const colors = ['rgba(76,93,33,.38)', 'rgba(185,187,94,.4)', 'rgba(123,139,62,.43)', 'rgba(209,180,97,.42)']
  for (let i = 0; i < count; i++) {
    const x = r(-span, span),
      z = r(-span, span),
      d = r(0.57, 7)
    land.stain(x, z, d, d * r(0.25, 1.21), colors[i % 4], r(0, PI))
  }
}
