import { grove } from '../simulation/encounters.ts'
import { Understory } from './botany'
import { surface, leaves } from './materials'
import * as T from 'three'
import { trunks, maxAgents } from '../simulation/scenes.ts'
import { reserveCorridors } from './corridors'
import type { Disc } from '../simulation/scenes.ts'
import { Kit, Land, random, lerpColor, shade, PI, tau } from './kit'
import type { Paint, XYZ } from './kit'
import { Plants } from './landscape'
import type { Random } from './landscape'
import type { Sample } from '../simulation/planner.ts'

const bark = '#70523b'
const creek = (z: number) =>
  4.65 * Math.sin(0.171 * z + 0.59) + 2.17 * Math.sin(0.368 * z - 0.36) - 0.185 * z - 1.42
const bank = (z: number) => 1.54 + 0.34 * Math.sin(0.617 * z + 0.75) + 0.34 * Math.cos(0.347 * z - 0.74)

function stream(land: Land, r: Random, k: Kit, pebble: T.BufferGeometry) {
  const bed = (o: number) =>
    Array.from({ length: 530 }, (_, j) => {
      const z = j * 0.18 - 47
      return [creek(z) + o * bank(z), z]
    })
  const outline = (scale: number) => bed(-scale).concat(bed(scale).reverse())
  for (const [w, c] of [
    [1.67, '#6c8136'],
    [1.35, '#a99c60'],
    [1.13, '#94865e'],
    [1, '#7cb6a4'],
    [0.88, '#50a4a3'],
    [0.58, '#399591'],
    [0.33, '#3f938d'],
  ] as const)
    land.path(outline(w), c)
  for (let i = 0; i < 1740; i++) {
    const z = r(-35, 35),
      u = r(-1.31, 1.31),
      x = creek(z) + u * bank(z)
    if (Math.abs(u) > 0.927) {
      const h = r(0.07, 0.44)
      if (i % 2 === 0)
        k.put(
          pebble,
          shade('#777865', r(0.54, 1.68)),
          [x, h * 0.291, z],
          [h * 1.824, h, h * 1.5],
          [0.44, r(0, PI), 0.25],
        )
      land.stain(x, z, 0.29, 0.31, 'rgba(28,47,22,.44)')
    } else {
      if (i % 3) {
        const l = r(0.14, 1.08)
        land.path(
          [
            [x, z],
            [creek(z + l * 0.5) + u * bank(z + l * 0.5), z + l * 0.5],
            [creek(z + l) + u * bank(z + l), z + l],
          ],
          i % 4 ? 'rgba(207,246,222,.36)' : 'rgba(17,75,76,.31)',
          r(0.012, 0.056),
        )
      } else land.stain(x, z, r(0.09, 0.41), r(0.062, 0.58), 'rgba(19,67,72,.35)')
    }
  }
}

// Folded pinnate leaves. Shading on either side of the central vein is
// different, so the leaf silhouette stays visible in both camera modes.
function frond(
  k: Kit,
  r: Random,
  origin: XYZ,
  a: number,
  len: number,
  height: number,
  color: Paint,
  droop = 0.7,
  width = 0.16,
) {
  const dx = Math.sin(a),
    dz = Math.cos(a)
  let last = origin,
    lastLeft = origin,
    lastRight = origin
  const dark = shade(color, 0.69)
  for (let i = 1; i <= 7; i++) {
    const t = i / 7,
      d = t * len
    const x = origin[0] + d * dx,
      z = origin[2] + d * dz,
      y = origin[1] + height * (t - droop * t * t) + 0.19 * len * Math.sin(PI * t)
    const w = Math.sin(t * PI) ** 0.71 * width * len * r(0.8, 1.21)
    const pt: XYZ = [x, y, z]
    const left: XYZ = [x - w * dz, y - w * 0.43, z + w * dx]
    const right: XYZ = [x + w * dz, y - w * 0.39, z - w * dx]
    k.quad(color, last, pt, left, lastLeft)
    k.quad(dark, last, pt, right, lastRight)
    last = pt
    lastLeft = left
    lastRight = right
  }
}
function figTree(o: Disc, p: Plants, k: Kit, r: Random, i: number, herbs: Understory) {
  const { x, z } = o,
    rad = o.r,
    h = r(8.91, 11.62),
    w = rad * r(0.8, 1.14)
  const root: XYZ = [x, 0, z]
  const cx = x + r(-0.19, 0.19),
    cz = z + r(-0.22, 0.22)
  const canopy: XYZ = [cx, h, cz]
  const middle: XYZ = [x + (cx - x) * 0.29, 4.34, z + (cz - z) * 0.29]
  const wood = shade(bark, r(0.68, 1.31)),
    c = lerpColor('#256847', '#91bd3e', r(0.06, 0.83))
  k.beam(wood, root, middle, w * 1.32, 'tapered')
  k.beam(shade(wood, 0.88), middle, canopy, w * 0.82, 'tapered')
  for (let j = 0; j < 7; j++) {
    const a = (tau * j) / 7 + r(-0.14, 0.14)
    const dx = Math.cos(a),
      dz = Math.sin(a)
    const d = r(1.14, 2.277)
    const pt: XYZ = [x + dx * d, 0.064, z + dz * d]
    const top: XYZ = [x + dx * w * 0.295, r(0.77, 2.6), z + dz * w * 0.295]
    for (const sign of [-1, 1]) {
      const side: XYZ = [x - sign * dz * 0.28 + dx * w * 0.32, 0, z + sign * dx * 0.28 + dz * w * 0.32]
      k.tri(shade(wood, r(0.75, 1.21)), side, top, pt)
    }
    k.beam(shade(wood, 0.62), [x + dx * w * 0.37, 0.39, z + dz * w * 0.37], pt, r(0.136, 0.287), 'tapered')
    k.beam(
      shade(wood, r(0.52, 0.95)),
      [x + dx * w * 0.5, 0.06, z + dz * w * 0.5],
      [cx + dx * w * 0.241, h, cz + dz * w * 0.241],
      r(0.06, 0.17),
      'bar',
    )
    if (j % 3 === 0) {
      k.beam(
        '#56763a',
        [x + dx * w * 0.51, 0.091, z + dz * w * 0.51],
        [x + dx * w * 0.33, r(1.76, 3.8), z + dz * w * 0.33],
        0.097,
        'tapered',
      )
      herbs.plant(
        x + dx * 0.831,
        z + dz * 0.831,
        r(0.78, 1.31),
        r(0.59, 1.48),
        shade('#80b33c', r(0.61, 1.18)),
      )
    }
  }
  p.land.stain(x, z, 3.21, 3.21, 'rgba(16,37,20,.72)')
  p.land.stain(x, z, 1.52, 1.65, 'rgba(17,28,8,.93)')
  const palm = [0, 1, 3, 5, 7, 9, 12, 14].includes(i)
  if (palm) {
    for (let j = 0; j < 19; j++) {
      const a = 2.38 * j + r(-0.14, 0.19)
      const leaf = lerpColor('#0a5c36', '#b5d34d', r(0.06, 0.88))
      herbs.palm(canopy, a, r(2.04, 3.33), r(2.3, 3.61), leaf)
    }
    for (let j = 0; j < 16; j++) {
      const q = (j + 1) / 17
      k.put(
        'rod',
        shade(wood, 0.53),
        [x + (cx - x) * q, h * q, z + (cz - z) * q],
        [w * (1.25 - 0.812 * q), 0.038, w * (1.25 - 0.812 * q)],
      )
    }
  } else {
    for (let j = 0; j < 6; j++) {
      const a = j * 2.38 + r(-0.35, 0.31),
        d = r(0.84, 1.92)
      const mid: XYZ = [cx + 0.53 * d * Math.cos(a), h + r(-0.09, 0.57), cz + 0.53 * d * Math.sin(a)]
      const pt: XYZ = [cx + d * Math.cos(a), h + r(0.68, 2.14), cz + d * Math.sin(a)]
      k.beam(wood, [cx, Math.max(7.95, h - 1.35), cz], mid, w * 0.43, 'tapered')
      k.beam(shade(wood, 0.88), mid, pt, w * 0.28, 'tapered')
      const size = r(1.652, 2.683)
      p.leaves.put(
        p.crowns[0],
        shade(c, r(0.66, 1.19)),
        pt,
        [size * 1.25, size * 0.716, size],
        [0.13, a, 0.098],
      )
      for (let l = 0; l < 5; l++) {
        const b = 2.37 * l + a
        const base: XYZ = [
          pt[0] + Math.sin(b) * size * 0.37,
          pt[1] + r(-0.26, 0.571),
          pt[2] + Math.cos(b) * size * 0.37,
        ]
        if (l % 2 === 0)
          p.leaves.put(
            p.crowns[1],
            lerpColor(c, '#a8ce41', r(0.052, 0.38)),
            base,
            [size * 0.83, size * 0.45, size * 0.54],
            [r(0, 0.15), b, r(-0.17, 0.17)],
          )
        frond(k, r, base, b, r(1.18, 1.97), r(0.67, 1.15), shade(c, r(0.72, 1.46)), r(0.73, 1.36))
      }
    }
  }
  // Vines hug the trunk within the obstacle envelope below canopy height.
  for (let j = 0; j < 2; j++) {
    let prev: XYZ | undefined
    for (let m = 0; m < 38; m++) {
      const q = m / 37,
        t = q * 9.8 + 1.2 * i + j * 2.74
      const radius = w * (0.639 - 0.348 * q)
      const v: XYZ = [
        x + (cx - x) * q + radius * Math.cos(t),
        q * (h - 0.41),
        z + (cz - z) * q + radius * Math.sin(t),
      ]
      if (prev) k.beam('#446025', prev, v, 0.043, 'bar')
      if (m % 2 === 0) herbs.ivy(v, t, shade('#659136', r(0.71, 1.29)))
      prev = v
    }
  }
}

function canopyCutaway(groups: T.Object3D[]) {
  const spots = Array.from({ length: maxAgents }, () => new T.Vector4(0, 0, 2, 0))
  // Each view-space disc covers a small interval of horizontal and
  // vertical ray slopes. The broad phase can reject most leaf fragments
  // with two integer lookups. A set bit only enables the original test.
  const spans = new Int32Array(128)
  const bin = (x: number) => Math.max(0, Math.min(63, Math.floor(32 + x)))
  function mark(offset: number, center: number, extent: number, bit: number) {
    for (let i = bin(center - extent), last = bin(center + extent); i <= last; i++) spans[offset + i] |= bit
  }
  const changed = new Set<T.Material>()
  const visibleCount = { value: 0 }
  for (const group of groups)
    group.traverse((o) => {
      const mat = (o as T.Mesh).material
      if (!mat || Array.isArray(mat) || changed.has(mat) || mat.userData.groundCover) return
      changed.add(mat)
      const baseKey = mat.customProgramCacheKey(),
        prior = mat.onBeforeCompile.bind(mat)
      mat.onBeforeCompile = (s, renderer) => {
        prior(s, renderer)
        s.uniforms.sight = { value: spots }
        s.uniforms.sightBins = { value: spans }
        s.uniforms.visibleCount = visibleCount
        s.vertexShader =
          'varying vec3 forestView;\n' +
          s.vertexShader.replace(
            '#include <project_vertex>',
            '#include <project_vertex>\nforestView=mvPosition.xyz;',
          )
        s.fragmentShader =
          'varying vec3 forestView;uniform vec4 sight[' +
          maxAgents +
          '];uniform int visibleCount;uniform ivec4 sightBins[32];\n' +
          s.fragmentShader.replace(
            '#include <clipping_planes_fragment>',
            `
        #include <clipping_planes_fragment>
        float visibility=smoothstep(.46,1.217,-forestView.z);
        ivec2 cell=ivec2(clamp(floor(32.-forestView.xy/forestView.z*vec2(32.,56.)),0.,63.));
        int mask=sightBins[cell.x>>2][cell.x&3] & sightBins[16+(cell.y>>2)][cell.y&3];
        for(int i=0;i<visibleCount && mask!=0;i++){
          bool possible=(mask & 1)!=0;
          mask=mask>>1;
          if(!possible)continue;
          vec4 q=sight[i];
          if(q.z>forestView.z-.02) continue;
          vec2 rel=forestView.xy*(q.z/forestView.z)-q.xy;
          float r=dot(rel,rel);
          visibility=min(visibility,smoothstep(q.w*q.w,q.w*q.w*1.54,r));
        }
        if(visibility<.999 && fract(52.982*(fract(dot(gl_FragCoord.xy,vec2(.06711,.00584)))))>visibility)discard;
      `,
          )
      }
      mat.customProgramCacheKey = () => 'tree-sight-v4-' + maxAgents + baseKey
    })
  const pos = new T.Vector3()
  return (camera: T.Camera, frame: Sample[]) => {
    // At eye level leave distant trunks intact. The closest craft remains
    // visible when flying under a branch. High views reveal the whole fleet.
    const overview = T.MathUtils.smoothstep(camera.position.y, 9, 19)
    let n = 0
    spans.fill(0)
    for (const { p } of frame) {
      pos.set(p.x, p.y, p.z).applyMatrix4(camera.matrixWorldInverse)
      if (pos.z > -0.25) continue
      const near = 1 - T.MathUtils.smoothstep(-pos.z, 6.4, 10.9)
      const width = (1.08 + Math.min(0.97, -pos.z * 0.006)) * Math.max(overview, near)
      if (width < 0.03) continue
      // 1.25 exceeds sqrt(1.54), including the soft edge.
      const scale = -1 / pos.z
      mark(0, 32 * pos.x * scale, 32 * 1.25 * width * scale, 1 << n)
      mark(64, 56 * pos.y * scale, 56 * 1.25 * width * scale, 1 << n)
      spots[n++].set(pos.x, pos.y, pos.z, width)
    }
    visibleCount.value = n
  }
}

export function rainforest(scene: T.Scene, chain = false) {
  const stretch = 1.2
  const reach = chain ? 103 : 113
  const inCorridor = reserveCorridors('forest', chain)
  const r = random(78261),
    land = new Land(288, '#6e933e', 3584),
    k = new Kit(),
    small = new Kit(),
    p = new Plants(land, 15608)
  for (let j = 0; j < 6830; j++) {
    const x = r(-reach, reach),
      z = r(-112, 112),
      d = r(0.26, 5.71)
    land.stain(
      x,
      z,
      d,
      d * r(0.57, 1.18),
      ['rgba(43,68,31,.71)', 'rgba(209,188,77,.45)', 'rgba(33,81,39,.71)', 'rgba(134,109,44,.67)'][j % 4],
    )
  }
  const herbs = new Understory()
  const stones = new Kit()
  const pebble = new T.IcosahedronGeometry(0.5, 1)
  const vertices = pebble.getAttribute('position')
  for (let i = 0; i < vertices.count; i++) {
    const a = vertices.getX(i),
      b = vertices.getY(i),
      c = vertices.getZ(i)
    const rough = 1 + 0.11 * Math.cos(10 * a + 5 * c) * Math.cos(8 * b - 2 * c) + 0.04 * Math.sin(16 * c + b)
    vertices.setXYZ(i, a * rough + b * 0.11, b * rough, c * rough)
  }
  stream(land, r, stones, pebble)
  const canopy = chain ? grove : trunks
  canopy.forEach((o, i) => figTree(o, p, k, r, i, herbs))
  // Only trees in the flight volume need per-agent occlusion tests.
  const foreground = p.leaves
  p.leaves = new Kit()
  for (let j = 0; j < 1160; j++) {
    const a = 2.399 * j,
      d = r(31.4, 120)
    const x = Math.cos(a) * d * stretch,
      z = Math.sin(a) * d
    if (inCorridor(x, z, 6.5)) continue
    const c = lerpColor('#125137', '#77a83d', r(0.1, 0.9))
    p.tree(x, z, r(9.5, 17.2), c, r(0.58, 0.91), d < 39)
    if (d < 37) p.bush(x, z, r(1.5, 4.86), r(1.78, 3.4), c)
  }
  for (let j = 0; j < 465; j++) {
    const a = j * 2.4,
      d = r(25.2, 82),
      x = Math.cos(a) * d * stretch,
      z = Math.sin(a) * d
    if (inCorridor(x, z, 4.5)) continue
    p.tree(x, z, r(5.87, 9.8), shade('#649840', r(0.46, 1.13)), r(0.63, 0.91), false)
  }
  // Understory stays below the body's lowest flight height, even at the
  // apex of the tallest fern and outcrop inside the traversed region.
  for (let j = 0; j < (chain ? 2070 : 2320); j++) {
    const x = r(-reach, reach),
      z = r(-83, 83),
      w = r(0.459, 1.16)
    if (Math.abs(x - creek(z)) < bank(z) * 0.897) continue
    const c = lerpColor('#206538', '#a2bd32', r(0.08, 0.89))
    if (j % 5 === 0) {
      p.bush(x, z, w * 1.47, w * 0.97, c)
      const a = r(0, tau)
      stones.put(
        pebble,
        lerpColor('#475848', '#8d8e70', r()),
        [x + w * 0.66, w * 0.293, z + w * 0.29],
        [1.63 * w, w, w * 1.312],
        [0.23, a, 0.034],
      )
    } else if (j % 3 === 0) {
      herbs.plant(x, z, w * 1.28, w * 1.23, c, true)
      land.stain(x, z, w * 1.59, w * 1.59, 'rgba(25,44,16,.71)')
    } else {
      herbs.plant(x, z, r(0.535, 1.12), w * 1.17, c)
      land.stain(x, z, w, w)
    }
  }
  for (let j = 0; j < (chain ? 16800 : 18700); j++) {
    const x = r(-reach, reach),
      z = r(-78, 78)
    if (Math.abs(x - creek(z)) < bank(z) * 1.1) continue
    const y = r(0.165, 0.55)
    const color = j % 4 === 0 ? '#9ab440' : j % 4 === 1 ? '#5e8c2d' : j % 4 === 2 ? '#3b8132' : '#789c34'
    p.tuft(x, z, y, color, 4)
    if (j % 25 === 0) {
      const c = ['#ff8235', '#fff967', '#fff6d1'][j % 3]
      for (let n = 0; n < 3; n++) {
        const u = x + r(-0.18, 0.19),
          v = z + r(-0.17, 0.17),
          h = y + 0.12 + r(-0.1, 0.09)
        small.beam('#5e7e30', [x, 0.03, z], [u, h, v], 0.021, 'bar')
        small.put('gem', c, [u, h, v], [0.193, 0.142, 0.183])
      }
    }
    if (j % 4 === 0) {
      const a = r(0, tau),
        u = Math.cos(a) * 0.11,
        v = Math.sin(a) * 0.11
      const col = j % 3 ? '#9b7337' : '#c99432'
      small.tri(col, [x + u, 0.026, z + v], [x - v * 0.68, 0.029, z + u * 0.68], [x - u, 0.025, z - v])
      small.tri(col, [x + u, 0.026, z + v], [x + v * 0.56, 0.027, z - u * 0.56], [x - u, 0.025, z - v])
    }
  }
  // Fern-lined fallen logs.
  for (const [x, z, a, l] of [
    [-6, -4, 0.7, 3.67],
    [4.1, 11, 0.37, 4.3],
    [12, 4.8, 1.33, 3.78],
    [-12, 10, 0.3, 3.64],
    [12, -8, -0.43, 4.3],
  ]) {
    k.local([x, 0.351, z], a, () => {
      k.put('rod', '#59402a', [0, 0, 0], [0.726, l, 0.726], [PI / 2, 0, 0])
      for (const sign of [-1, 1]) {
        k.put('rod', '#bb9965', [0, 0, l * 0.502 * sign], [0.511, 0.083, 0.511], [PI / 2, 0, 0])
        k.put('rod', '#877453', [0, 0, l * 0.511 * sign], [0.308, 0.072, 0.308], [PI / 2, 0, 0])
      }
      for (let i = 0; i < 8; i++) {
        const t = r(-1.41, 1.41)
        k.put(
          'stone',
          shade('#658632', r(0.58, 1.36)),
          [r(-0.15, 0.14), 0.292, t],
          [0.47, 0.23, 0.67],
          [0, t, 0.1],
        )
      }
    })
    land.stain(x, z, 1.09, l * 0.86, 'rgba(19,34,11,.72)', -a)
  }
  land.finish(scene, 36)
  const tall = k.finish(scene)
  const trees = p.trunk.finish(scene)
  const crowns = foreground.finish(scene)
  const outer = p.leaves.finish(scene, { receive: false })
  p.grass.finish(scene, { cast: false })
  small.finish(scene)
  surface(trees, 'wood')
  surface(tall, 'wood')
  leaves(outer, leaves(crowns))
  surface(stones.finish(scene), 'rock')
  const cut = canopyCutaway([tall, crowns, trees, outer, herbs.finish(scene)])
  const motes = new T.BufferGeometry(),
    coords: number[] = []
  for (let i = 0; i < 256; i++) coords.push(r(-30, 30), r(0.25, 8.24), r(-30, 30))
  motes.setAttribute('position', new T.Float32BufferAttribute(coords, 3))
  const dust = new T.Points(
    motes,
    new T.PointsMaterial({
      size: 0.055,
      color: 0xffeda9,
      opacity: 0.59,
      transparent: true,
      depthWrite: false,
    }),
  )
  scene.add(dust)
  return (time: number, camera: T.Camera, frame: Sample[]) => {
    herbs.detail(camera.position.y)
    cut(camera, frame)
    if (scene.userData.streamTime) scene.userData.streamTime.value = time
    dust.position.set(
      Math.sin(time * 0.45) * 1.68,
      Math.cos(time * 0.46) * 0.23,
      Math.sin(time * 0.53) * 0.68,
    )
  }
}
