import { ids } from '../simulation/scenes.ts'
import * as T from 'three'
import { Kit, contact, PI, tau } from './kit'
import type { Paint, XYZ } from './kit'
import { finish, profile, skin, sweep, plate } from './coachwork'
import type { Sample } from '../simulation/planner.ts'

const sides = [-1, 1]
const porcelain = '#e2e5df',
  jet = '#0a1116',
  carbon = '#1c272f',
  gray = '#48535b',
  steel = '#a0acaf',
  lens = '#05304a'
const center: XYZ = [0, 0, 0],
  unit: XYZ = [1, 1, 1]
const axisX = 0.464,
  axisZ = 0.457,
  tip = 0.412
function housing(cover: Kit, base: Kit, metal: Kit, glass: Kit, led: Kit, c: Paint) {
  // Cross sections follow the internal airframe, battery and the stereo lens bar.
  const width = (z: number) =>
    profile(
      [
        [-0.397, 0.116],
        [-0.359, 0.163],
        [-0.256, 0.191],
        [-0.11, 0.176],
        [0.075, 0.166],
        [0.203, 0.197],
        [0.296, 0.193],
        [0.367, 0.142],
        [0.386, 0.086],
      ],
      z,
    )
  const crown = (z: number) =>
    profile(
      [
        [-0.397, 0.088],
        [-0.359, 0.122],
        [-0.267, 0.153],
        [-0.192, 0.161],
        [0.03, 0.169],
        [0.185, 0.158],
        [0.29, 0.128],
        [0.368, 0.085],
        [0.386, 0.071],
      ],
      z,
    )
  const rows: XYZ[][] = []
  for (let j = 0; j <= 52; j++) {
    const z = -0.397 + (j * 0.783) / 52
    const b = width(z),
      h = crown(z)
    const half: XYZ[] = [
      [0, -h * 0.804, z],
      [b * 0.69, -h * 0.77, z],
      [b * 0.884, -h * 0.54, z],
      [b * 0.947, -0.029, z],
      [b, -0.008, z],
      [b * 0.996, 0.028, z],
      [b * 1.009, 0.039, z],
      [b * 0.983, 0.057, z],
      [b * 0.921, 0.058 + 0.29 * (h - 0.058), z],
      [b * 0.726, h * 0.91, z],
      [b * 0.593, h * 0.966, z],
      [b * 0.407, h * 0.987, z],
      [0, h, z],
    ]
    rows.push(half)
  }
  for (const s of sides) {
    for (const [a, b, kit, col] of [
      [0, 3, base, carbon],
      [3, 5, base, jet],
      [5, 6, metal, gray],
      [6, 8, cover, porcelain],
      [8, 9, cover, c],
      [9, 12, cover, porcelain],
    ] as const) {
      kit.put(
        skin(rows.map((row) => row.slice(a, b + 1).map(([x, y, z]): XYZ => [s * x, y, z]))),
        col,
        center,
        unit,
      )
      for (const row of [rows[0], rows.at(-1)!])
        for (let i = a; i < b; i++) {
          const p = row[i],
            q = row[i + 1]
          kit.quad(col, [s * p[0], p[1], p[2]], [s * q[0], q[1], q[2]], [0, q[1], q[2]], [0, p[1], p[2]])
        }
    }
    const top: XYZ[][] = []
    for (let i = 3; i < 48; i++) {
      const z = rows[i][0][2],
        b = width(z),
        h = crown(z)
      const w = b * Math.min(0.562, 0.22 + 0.123 * (i - 3), 0.127 + 0.056 * (48 - i))
      top.push([
        [0, h + 0.003, z],
        [s * w * 0.74, h * 0.994, z],
        [s * w, h * 0.979, z],
      ])
    }
    cover.put(skin(top), c, center, unit)
    // Recessed heat exchanger, fasteners and dual depth cameras on each face.
    for (let j = 0; j < 7; j++) {
      const z = -0.112 + 0.028 * j
      base.put('round', jet, [s * width(z) * 0.98, 0.021, z], [0.016, 0.042, 0.014], [-0.366, 0, 0])
      metal.box('#394a54', s * width(z) * 1.037, 0.021, z, 0.002, 0.022, 0.003)
    }
    for (const v of sides) {
      const x = 0.106 * s,
        z = v > 0 ? 0.365 : -0.392
      base.put('pill', jet, [x, 0.017, z], [0.091, 0.091, 0.062])
      metal.put('pipe', gray, [x, 0.017, z + v * 0.031], [0.068, 0.014, 0.068], [PI / 2, 0, 0])
      glass.put('pipe', lens, [x, 0.017, z + v * 0.04], [0.049, 0.012, 0.049], [PI / 2, 0, 0])
      glass.put('sphere', '#0b1114', [x, 0.017, z + v * 0.046], [0.032, 0.032, 0.011])
      led.put('sphere', '#a2deff', [x + 0.006, 0.023, z + v * 0.052], [0.007, 0.007, 0.004])
      metal.put('pipe', steel, [s * 0.109, 0.146, v * 0.187], [0.012, 0.016, 0.012])
    }
    base.put('pill', jet, [s * 0.122, -0.046, -0.371], [0.067, 0.03, 0.053])
    led.put('pill', '#ff4b1e', [s * 0.121, -0.045, -0.401], [0.055, 0.014, 0.009])
  }
  base.put('round', jet, [0, 0.073, -0.392], [0.168, 0.041, 0.029])
  for (let i = 0; i < 4; i++)
    led.put('pill', '#79ffb4', [(i - 1.5) * 0.032, 0.074, -0.408], [0.021, 0.009, 0.005])
  base.put('pill', jet, [0, 0.156, -0.106], [0.185, 0.039, 0.292])
  cover.put('pill', c, [0, 0.17, -0.106], [0.169, 0.036, 0.276])
  base.put('pipe', carbon, [0, 0.192, -0.206], [0.058, 0.012, 0.058])
  led.put('rim', '#ceffa7', [0, 0.2, -0.206], [0.036, 0.036, 0.051], [PI / 2, 0, 0])
  base.put('pill', carbon, [0, 0.164, 0.13], [0.169, 0.048, 0.123], [0.075, 0, 0])
  cover.put('pill', porcelain, [0, 0.187, 0.13], [0.152, 0.024, 0.116], [0.075, 0, 0])
  for (let i = 0; i < 5; i++)
    base.put('round', jet, [0, 0.16 - i * 0.006, 0.197 + i * 0.016], [0.119, 0.011, 0.008], [0.26, 0, 0])
}

function cameraGimbal(chassis: T.Group, plate: Kit) {
  const yoke = new T.Group()
  chassis.add(yoke)
  yoke.position.set(0, -0.141, 0.222)
  plate.put('pipe', gray, [0, -0.127, 0.222], [0.161, 0.068, 0.161])
  plate.put('pipe', jet, [0, -0.141, 0.222], [0.139, 0.067, 0.139])
  const base = new Kit(),
    metal = new Kit(),
    glass = new Kit(),
    light = new Kit()
  for (const s of sides) {
    base.put('pill', carbon, [s * 0.104, -0.057, 0.027], [0.032, 0.153, 0.103], [0.28, 0, 0])
    metal.put('pipe', gray, [s * 0.107, -0.089, 0.052], [0.118, 0.049, 0.118], [0, 0, PI / 2])
    metal.put('pipe', steel, [s * 0.135, -0.089, 0.052], [0.072, 0.014, 0.072], [0, 0, PI / 2])
    base.put('pipe', jet, [s * 0.144, -0.089, 0.052], [0.058, 0.009, 0.058], [0, 0, PI / 2])
  }
  base.put('round', carbon, [0, -0.011, 0.019], [0.216, 0.049, 0.087])
  base.put('pill', gray, [0, -0.085, 0.056], [0.184, 0.148, 0.163])
  const ring = (k: Kit, c: Paint, z: number, w: number, l: number) =>
    k.put('pipe', c, [0, -0.085, z], [w, l, w], [PI / 2, 0, 0])
  ring(base, jet, 0.128, 0.154, 0.061)
  ring(metal, steel, 0.155, 0.144, 0.022)
  ring(base, '#11191e', 0.166, 0.13, 0.025)
  ring(glass, '#142f47', 0.174, 0.111, 0.012)
  ring(glass, '#0a4e69', 0.181, 0.086, 0.007)
  ring(glass, '#020912', 0.186, 0.064, 0.01)
  light.put('sphere', '#95d6e8', [-0.018, -0.066, 0.193], [0.012, 0.01, 0.003])
  for (let i = 0; i < 32; i++) {
    const a = (i * tau) / 32
    metal.put(
      'box',
      gray,
      [Math.cos(a) * 0.077, -0.085 + Math.sin(a) * 0.077, 0.132],
      [0.005, 0.006, 0.023],
      [0, 0, a],
    )
  }
  finish(base, yoke, 'plastic')
  finish(metal, yoke, 'alloy')
  finish(glass, yoke, 'glass')
  finish(light, yoke, 'led')
  return yoke
}

// Tapered two-blade rotor, with pitch decreasing from root to tip.
// A soft trailing opacity envelope avoids a solid disc or a white ring.
function rotor(chassis: T.Group, x: number, z: number, dir: number, c: Paint) {
  const blades = new Kit()
  for (const s of sides) {
    const rows: XYZ[][] = []
    for (let j = 0; j <= 26; j++) {
      const f = j / 26,
        r = 0.019 + (tip - 0.019) * f
      const chord = profile(
        [
          [0, 0.012],
          [0.132, 0.026],
          [0.35, 0.029],
          [0.66, 0.022],
          [0.9, 0.014],
          [0.977, 0.011],
          [1, 0.003],
        ],
        f,
      )
      const twist = (0.374 - 0.263 * f) * dir
      const sweep = dir * (0.004 + 0.031 * f * f * f - 0.011 * Math.sin(f * PI))
      const point = (u: number): XYZ => [
        s * r,
        0.005 * Math.sin(f * PI) - u * chord * Math.sin(twist),
        s * (sweep + u * chord * Math.cos(twist)),
      ]
      rows.push([point(-1), point(-0.28), point(0.24), point(1)])
    }
    for (const [i, j, color] of [
      [0, 21, '#131b20'],
      [21, 22, '#dfdfd5'],
      [22, 25, c],
      [25, 26, jet],
    ] as const) {
      blades.put(skin(rows.slice(i, j + 1)), color, center, unit)
    }
  }
  blades.put('pipe', carbon, [0, 0, 0], [0.092, 0.019, 0.092])
  blades.put('sphere', gray, [0, 0.013, 0], [0.073, 0.033, 0.073])
  blades.put('rod', steel, [0, 0.028, 0], [0.027, 0.015, 0.027])
  blades.put('rod', jet, [0, 0.038, 0], [0.011, 0.007, 0.011])
  const group = finish(blades, chassis, 'anodized')
  const blur = new T.MeshBasicMaterial({
    color: 0x161b1f,
    transparent: true,
    side: T.DoubleSide,
    depthWrite: false,
    forceSinglePass: true,
  })
  blur.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec2 rotorUV;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nrotorUV=uv*2.-1.;')
    shader.fragmentShader =
      'varying vec2 rotorUV;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
      float r=length(rotorUV);
      float a=atan(rotorUV.y,rotorUV.x);
      float trail=mod(a*${(-dir).toFixed(1)}+3.25,3.141593);
      float alpha=.058+.38*exp(-trail*3.25)+.055*smoothstep(.81,.96,r);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.57,.67,.735),smoothstep(.796,.86,r));
      diffuseColor.a=alpha*smoothstep(.06,.33,r)*(1.-smoothstep(.96,1.,r));`,
      )
  }
  blur.customProgramCacheKey = () => 'rotor-sweep-' + dir
  const disc = new T.Mesh(new T.CircleGeometry(tip + 0.002, 56), blur)
  disc.rotation.x = -PI / 2
  group.add(disc)
  group.position.set(x, 0.213, z)
  return group
}

export function quadrotor(parent: T.Group, c: Paint, id: number) {
  const chassis = new T.Group()
  parent.add(chassis)
  const cover = new Kit(),
    base = new Kit(),
    metal = new Kit(),
    glass = new Kit(),
    led = new Kit()
  const rotors: { node: T.Group; dir: number }[] = []
  housing(cover, base, metal, glass, led, c)
  plate(chassis, 'Q ' + ids[id], [0, 0.019, -0.401], PI, 0.099)
  const yoke = cameraGimbal(chassis, base)
  for (const s of sides) {
    // Shock-absorbing skids, lower stays, and faired hollow Y spars.
    sweep(
      base,
      carbon,
      [
        [s * 0.254, -0.3, -0.315],
        [s * 0.254, -0.334, -0.248],
        [s * 0.254, -0.334, 0.244],
        [s * 0.254, -0.314, 0.295],
      ],
      0.028,
    )
    for (const v of sides) {
      const x = axisX * s,
        z = axisZ * v
      const a: XYZ = [s * 0.139, -0.063, v * 0.173],
        b: XYZ = [s * 0.251, -0.329, v * 0.183]
      base.beam(carbon, a, b, 0.031, 'pipe')
      metal.beam(gray, a, [s * 0.175, -0.148, v * 0.176], 0.046, 'pipe')
      base.put('pill', jet, [s * 0.254, -0.339, v * 0.182], [0.046, 0.041, 0.119])
      base.beam(carbon, [s * 0.116, 0.012, v * 0.172], [x, 0.073, z], 0.081, 'pipe')
      base.beam(jet, [s * 0.122, -0.009, v * 0.065], [x, 0.064, z], 0.048, 'pipe')
      const pts: XYZ[] = [
        [s * 0.111, 0.063, v * 0.178],
        [s * 0.219, 0.077, v * 0.242],
        [s * 0.334, 0.094, v * 0.338],
        [x, 0.101, z],
      ]
      sweep(cover, porcelain, pts, 0.054)
      sweep(
        cover,
        c,
        pts.map(([u, h, d]): XYZ => [u, h + 0.025, d]),
        0.012,
      )
      for (const f of [0.277, 0.683]) {
        const p = (d: number): XYZ => [s * (0.116 + 0.348 * d), 0.012 + 0.061 * d, v * (0.172 + 0.285 * d)]
        metal.beam(gray, p(f - 0.044), p(f + 0.044), 0.088, 'pipe')
      }
      // Motor bell with exposed copper stator, bolt circle and orientation LED.
      const ring = (k: Kit, color: Paint, y: number, d: number, h: number) =>
        k.put('pipe', color, [x, y, z], [d, h, d])
      ring(base, jet, 0.037, 0.149, 0.069)
      ring(led, v === 1 ? '#42ffb1' : '#ff3119', 0.02, 0.154, 0.021)
      ring(cover, c, 0.084, 0.169, 0.051)
      ring(base, carbon, 0.137, 0.147, 0.073)
      ring(metal, steel, 0.121, 0.151, 0.011)
      ring(metal, gray, 0.17, 0.148, 0.026)
      ring(base, carbon, 0.193, 0.087, 0.031)
      for (let i = 0; i < 12; i++) {
        const a = (tau * i) / 12
        const pt = (y: number, r: number): XYZ => [x + r * Math.sin(a), y, z + r * Math.cos(a)]
        metal.put('box', '#bf6c32', pt(0.146, 0.073), [0.018, 0.019, 0.006], [0, a, 0])
        metal.put('round', jet, pt(0.184, 0.057), [0.017, 0.006, 0.023], [0, a, 0])
        if (i % 3 === 0) metal.put('rod', steel, pt(0.105, 0.077), [0.01, 0.012, 0.01])
      }
      rotors.push({ node: rotor(chassis, x, z, s * v, c), dir: s * v })
    }
  }
  finish(cover, chassis, 'lacquer')
  finish(base, chassis, 'plastic')
  finish(metal, chassis, 'anodized')
  finish(glass, chassis, 'glass')
  finish(led, chassis, 'led')
  const shadow = contact(parent, 2.32, 2.17, 0.47, 0.057)
  const up = new T.Vector3(0, 1, 0),
    axis = new T.Vector3()
  return (q: Sample, t: number, yaw: number) => {
    if (q.drive.kind !== 'forest') return
    // Express the world-frame thrust in the yawing parent's local frame.
    const b = q.drive.thrust
    axis.set(b.x, b.y, b.z).normalize().applyAxisAngle(up, -yaw)
    chassis.quaternion.setFromUnitVectors(up, axis)
    yoke.quaternion.copy(chassis.quaternion).invert()
    for (const [i, r] of rotors.entries()) r.node.rotation.y = (t * (55 + 0.59 * i) + i * 1.632) * r.dir
    shadow.position.set(0.18 * q.p.y * Math.cos(yaw), 0.058 - q.p.y, 0.18 * q.p.y * Math.sin(yaw))
  }
}
