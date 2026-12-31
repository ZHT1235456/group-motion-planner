import { channel, channelBuoys, channelIslets, channelTower } from '../simulation/encounters.ts'
import { reserveCorridors } from './corridors'
import { Reflection } from './reflection'
import * as T from 'three'
import { reefs, seedRandom, lightRock, islets, buoys } from '../simulation/scenes.ts'
import { Outcrops, coastline, coastSize } from './rockwork'
import type { Outline } from './rockwork'
import { crownMesh, leaves } from './materials'
import type { Trail } from './trail'
import { Kit, PI, tau, random, shade } from './kit'
import type { XYZ } from './kit'

const applyTex = (tex: T.DataTexture, repeat = false) => {
  tex.wrapS = tex.wrapT = repeat ? T.RepeatWrapping : T.ClampToEdgeWrapping
  tex.magFilter = T.LinearFilter
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.needsUpdate = true
  return tex
}

function rippleField() {
  const n = 256,
    pixels = new Uint8Array(n * n * 4),
    r = seedRandom(2742)
  const grid = new Float32Array(n * n)
  for (let i = 0; i < grid.length; i++) grid[i] = r()
  const noise = (x: number, z: number, t: number) => {
    const w = n / t,
      u = x / t,
      v = z / t,
      i = Math.floor(u),
      j = Math.floor(v)
    const a = (u - i) ** 2 * (3 - 2 * (u - i)),
      b = (v - j) ** 2 * (3 - 2 * (v - j))
    const sample = (dx: number, dz: number) => grid[((i + dx) % w) + ((j + dz) % w) * w]
    return (
      ((1 - a) * sample(0, 0) + a * sample(1, 0)) * (1 - b) + ((1 - a) * sample(0, 1) + a * sample(1, 1)) * b
    )
  }
  for (let z = 0; z < n; z++)
    for (let x = 0; x < n; x++) {
      const id = (x + z * n) * 4
      const swell =
        0.48 * noise(x, z, 16) + 0.31 * noise(x, z, 8) + 0.15 * noise(x, z, 4) + 0.06 * noise(x, z, 2)
      pixels[id] = Math.floor(swell * 255)
      pixels[id + 1] = Math.floor((0.57 * noise(x, z, 4) + 0.43 * noise(x, z, 2)) * 255)
      pixels[id + 2] = Math.floor(noise(x, z, 32) * 255)
      pixels[id + 3] = 255
    }
  return applyTex(new T.DataTexture(pixels, n, n), true)
}

function water(scene: T.Scene, map: Outline[], renderer: T.WebGLRenderer) {
  const mat = new T.MeshLambertMaterial({ color: 0xffffff })
  const time = { value: 0 }
  const mirror = new Reflection()
  mat.addEventListener('dispose', () => mirror.target.dispose())
  const bathymetry = applyTex(coastline(map)),
    ripples = rippleField()
  // Keep the built-in directional shadow and fog passes on the water surface.
  mat.userData.maps = [bathymetry, ripples]
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uSeconds: time,
      uReflected: { value: mirror.target.texture },
      uProjection: { value: mirror.projection },
      uActive: mirror.active,
      uCoast: { value: bathymetry },
      uNoise: { value: ripples },
    })
    shader.vertexShader =
      'varying vec3 vSea;uniform float uSeconds;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      vec3 transformed=vec3(position);
      float t=uSeconds;
      transformed.y+=.039*sin(position.x*.8+position.z*1.3+t*1.46)+.018*sin(position.z*2.77+position.x*.89-t*1.17);
      vSea=transformed;
    `,
      )
    shader.fragmentShader =
      'uniform sampler2D uCoast,uNoise,uReflected;uniform float uSeconds,uActive;uniform mat4 uProjection;varying vec3 vSea;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
      vec2 p=vSea.xz;
      float t=uSeconds;
      vec3 broad=texture2D(uNoise,p*.0098+vec2(.002*t,-.003*t)).rgb;
      vec2 drift=p+vec2(broad.r-.4,broad.b-.5)*.94;
      vec3 cloud=texture2D(uNoise,drift*.027+vec2(t*.003,t*.007)).rgb;
      vec3 grain=texture2D(uNoise,drift*vec2(.049,.137)+vec2(.021*t,.019*t)).rgb;
      vec3 fine=texture2D(uNoise,vec2(p.x-p.y*.27,p.x*.41+p.y)*vec2(.129,.31)+vec2(-.037*t,.037*t)+grain.r*.043).rgb;
      vec3 coast=texture2D(uCoast,(p+(cloud.rb-.5)*.69)/${coastSize.toFixed(1)}+.5).rgb;
      coast*=1.-smoothstep(.447,.494,max(abs(p.x),abs(p.y))/${coastSize.toFixed(1)});
      float shoal=smoothstep(.16,1.04,coast.g*.78+.29*cloud.r+.18*(broad.b-.5));
      float pool=clamp(.43*broad.b+.36*cloud.b+.25*grain.r,0.,1.);
      vec3 tint=mix(vec3(.002,.041,.097),vec3(.004,.181,.306),smoothstep(.16,.89,pool));
      tint=mix(tint,vec3(.016,.372,.353),shoal);
      tint=mix(tint,vec3(.165,.583,.442),.72*coast.b*(.52+.58*cloud.g));
      float phase=grain.r*.67+fine.g*.33;
      float crest=smoothstep(.59,.769,phase);
      float cove=abs(grain.b*.69+cloud.r*.31-.483);
      float caustic=1.-smoothstep(.003,.036,cove);
      tint+=vec3(.062,.141,.113)*caustic*coast.g*(.48+fine.r*.67);
      tint*=.819+grain.g*.171+fine.r*.18+crest*.29;
      vec3 vdir=normalize(cameraPosition-vSea);
      float grazing=pow(1.-max(vdir.y,0.),3.8);
      if(uActive>.001){
        vec4 hp=uProjection*vec4(p.x,0.,p.y,1.);
        vec2 coord=.5+.5*hp.xy/max(.01,hp.w);
        vec2 jitter=vec2((grain.b-.5)*.014+(fine.r-.5)*.011,(grain.g-.5)*.042+(cloud.r-.5)*.023+(fine.r-.5)*.032);
        jitter*=.63+.78*grazing;
        vec3 reflected=texture2D(uReflected,coord+jitter).rgb;
        float fresnel=.07+.68*pow(1.-max(vdir.y,0.),2.51);
        float darkness=1.-smoothstep(.1,.596,reflected.g);
        float weight=min(.94,fresnel+darkness*(.36+.16*grazing));
        tint=mix(tint,reflected*vec3(.592,.694,.796),uActive*weight);
      }else{
        tint=mix(tint,vec3(.452,.63,.724),.69*grazing);
      }
      float shine=smoothstep(.641,.749,phase+.083*(cloud.g-.38));
      float glint=smoothstep(.595,.709,fine.r*.54+grain.g*.46);
      vec3 halfVec=normalize(vdir+normalize(vec3(-.68,1.,.42)));
      float reflectivity=pow(max(halfVec.y,0.),24.);
      tint+=vec3(.66,.9,.95)*((.029+reflectivity*.24)*glint+(.22+.77*reflectivity)*shine);
      float d=2.5-coast.r*3.493+grain.g*.41-.15+.41*(grain.b-.44);
      float wave=sin(d*7.1+cloud.r*8.-t*2.13);
      float foam=(1.-smoothstep(-.24,.36,d+.14*wave))*.87
           +(1.-smoothstep(.02,.12,abs(d-.37+.19*wave)))*.73
           +(1.-smoothstep(.014,.073,abs(d-.77+.23*wave)))*.35;
      foam*=smoothstep(.18,.6,grain.g*.52+fine.r*.48);
      tint=mix(tint,vec3(.91,.99,.984),clamp(foam,0.,.93));
      diffuseColor.rgb=tint;
    `,
      )
  }
  // Keep the existing wave grid around the islands. Spread only the outer
  // strips beyond the visible horizon, with no seam or extra water pass.
  const surface = new T.PlaneGeometry(470, 470, 300, 300)
  const grid = surface.getAttribute('position')
  const offshore = (s: number) => s + Math.sign(s) * 4000 * (Math.max(0, Math.abs(s) - 188) / 47) ** 3
  for (let i = 0; i < grid.count; i++) grid.setXY(i, offshore(grid.getX(i)), offshore(grid.getY(i)))
  surface.rotateX(-PI / 2)
  const sea = new T.Mesh(surface, mat)
  sea.receiveShadow = true
  sea.renderOrder = 8
  scene.add(sea)
  return (t: number, cam: T.Camera) => {
    time.value = t
    mirror.draw(renderer, scene, sea, cam)
  }
}

function lighthouse(k: Kit, x: number, z: number) {
  const red = '#e4492a',
    white = '#fff6df',
    steel = '#283a40',
    rail = '#c8e1df'
  const cyl = (color: string, y: number, h: number, d: number) =>
    k.put('pipe', color, [0, y + h / 2, 0], [d, h, d])
  k.local([x, 2.32, z], 0.33, () => {
    cyl('#888782', -0.44, 0.67, 4.22)
    cyl(steel, 0.2, 0.33, 3.39)
    for (let j = 0; j < 4; j++) {
      const width = 1.532 - j * 0.14
      for (let i = 0; i < 24; i++) {
        const a = (i * PI) / 12,
          b = ((i + 1) * PI) / 12,
          h = 0.47 + 1.46 * j
        const p = (ang: number, dy: number): XYZ => [
          Math.cos(ang) * (width - 0.14 * dy),
          h + 1.46 * dy,
          Math.sin(ang) * (width - 0.14 * dy),
        ]
        k.quad(j % 2 ? red : white, p(a, 0), p(b, 0), p(b, 1), p(a, 1))
      }
      if (j > 0) {
        k.box(steel, 0, 1.26 + 1.46 * j, width - 0.048, 0.32, 0.687, 0.109)
        k.box(white, 0, 1.28 + 1.46 * j, width + 0.012, 0.031, 0.69, 0.039)
      }
    }
    k.box(steel, 0, 1.21, 1.464, 0.733, 1.524, 0.177)
    k.box('#f2c663', 0.202, 1.213, 1.57, 0.082, 0.073, 0.043)
    cyl(white, 6.31, 0.22, 2.37)
    cyl(steel, 6.53, 0.27, 3.03)
    cyl(red, 6.8, 0.42, 1.735)
    cyl('#85c0cb', 7.22, 1.31, 1.56)
    cyl(steel, 8.53, 0.17, 2.03)
    k.put('cone', red, [0, 9.112, 0], [2.26, 0.93, 2.26])
    cyl(steel, 9.56, 0.63, 0.092)
    cyl('#f7ca6e', 10.11, 0.149, 0.169)
    for (let i = 0; i < 16; i++) {
      const a = (tau * i) / 16,
        b = a + tau / 16
      const v = (m: number, y: number, rad: number): XYZ => [Math.cos(m) * rad, y, Math.sin(m) * rad]
      k.beam(steel, v(a, 6.77, 1.46), v(a, 7.56, 1.46), 0.044)
      for (const y of [7.08, 7.56]) k.beam(rail, v(a, y, 1.46), v(b, y, 1.46), 0.04)
      if (i % 2) k.beam(steel, v(a, 7.2, 0.804), v(a, 8.58, 0.804), 0.07)
    }
    k.box(white, -2.69, 0.864, -0.61, 2.66, 1.89, 2.49)
    k.box(steel, -2.83, 0.9, 0.69, 0.77, 0.96, 0.079)
    for (const s of [-1, 1])
      k.put('box', red, [-2.68, 2.02, -0.61 + s * 0.73], [3.13, 0.12, 1.66], [s * 0.408, 0, 0])
  })
}
function buoy(k: Kit, x: number, z: number, red: boolean) {
  const color = red ? '#ff5122' : '#2db879',
    white = '#fff1d7'
  k.local([x, 0, z], 0, () => {
    k.put('pipe', '#293740', [0, 0.042, 0], [0.839, 0.299, 0.839])
    k.put('pipe', color, [0, 0.225, 0], [0.786, 0.31, 0.786])
    k.put('pipe', white, [0, 0.655, 0], [0.18, 1.15, 0.18])
    k.put('pipe', color, [0, 0.629, 0], [0.196, 0.345, 0.196])
    k.put('cone', color, [0, 1.29, 0], [0.575, 0.646, 0.575])
    k.put('sphere', white, [0, 1.593, 0], [0.144, 0.117, 0.143])
  })
}

export function archipelago(scene: T.Scene, renderer: T.WebGLRenderer, chain = false) {
  const r = random(9021),
    k = new Kit()
  const shore = new Outcrops(r)
  const shrubs = new Kit(),
    crown = crownMesh(false, 905)
  for (const o of chain ? channel : reefs) shore.cluster(o)
  const island = chain ? channelTower : lightRock
  shore.boulder(island.x, island.z, island.r, 2.32, '#92917d', 0.37, true)
  lighthouse(k, island.x + 0.24, island.z)
  for (let i = 0; i < 22; i++) {
    const a = (tau * i) / 22,
      d = 5.97,
      x = island.x + d * Math.cos(a),
      z = island.z + d * Math.sin(a)
    shore.boulder(x, z, r(0.592, 1.29), r(0.74, 1.74), '#7f8380', a)
    if (i > 7 && i < 14) continue
    for (let m = 0; m < 3; m++)
      shrubs.put(
        crown,
        shade('#668938', r(0.71, 1.39)),
        [x - Math.cos(a) * r(2.43, 3.21), 2.36, z - Math.sin(a) * r(2.46, 3.18)],
        [r(1.03, 2.1), r(0.49, 1.21), r(1.05, 2.37)],
        [0, a, 0.13],
      )
  }
  leaves(shrubs.finish(scene))
  for (const o of chain ? channelIslets : islets) shore.cluster(o)
  const inCorridor = reserveCorridors('sea', chain)
  for (let i = 0; i < 53; i++) {
    const t = r(0, tau),
      d = i < 35 ? r(46, 86) : r(93, 136),
      o = { x: d * Math.cos(t), z: d * Math.sin(t), r: r(4.2, 12.6) }
    // Only the charted reefs, islets and navigation aids lie in the sailing area.
    const padding = o.r + 5
    const sx = (chain ? 56 : 80) + padding,
      sz = (chain ? 42 : o.z < 0 ? 28 : 48) + padding
    const scale = Math.max(1, Math.min(sx / Math.abs(o.x), sz / Math.abs(o.z)))
    o.x *= scale
    o.z *= scale
    while (inCorridor(o.x, o.z, padding)) {
      o.x *= 1.09
      o.z *= 1.09
    }
    shore.cluster(o, true)
  }
  for (const { x, z } of chain ? channelBuoys : buoys) buoy(k, x, z, x * z > 0)
  k.finish(scene)
  const reflect = water(scene, shore.finish(scene), renderer)
  const lamp = new T.Mesh(new T.SphereGeometry(0.23, 10, 6), new T.MeshBasicMaterial({ color: 0xfff48e }))
  scene.add(lamp)
  return (t: number, cam: T.Camera) => {
    lamp.position.set(
      island.x + 0.24 + Math.cos(t * 1.57) * 0.813,
      10.19,
      island.z + Math.sin(t * 1.57) * 0.813,
    )
    reflect(t, cam)
  }
}

export class Wake {
  mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>
  route: Trail
  constructor(g: T.Group, r: Trail) {
    this.route = r
    const geo = new T.BufferGeometry(),
      n = 46,
      idx: number[] = [],
      uv: number[] = []
    geo.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(n * 6), 3))
    for (let j = 0; j < n; j++) {
      uv.push(0, j / (n - 1), 1, j / (n - 1))
      if (j > 0) {
        const i = j * 2
        idx.push(i - 2, i - 1, i, i - 1, i + 1, i)
      }
    }
    geo.setIndex(idx)
    geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
    const material = new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      uniforms: { t: { value: 0 }, power: { value: 1 } },
      vertexShader: `
        varying vec2 st;
        void main(){
          st=uv;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader: `
        varying vec2 st;
        uniform float t,power;
        float h(vec2 v){return fract(sin(dot(v,vec2(13.241,7.741)))*4542.38);}
        void main(){
          float u=abs(st.x-.5)*2.;
          float y=st.y;
          float r=h(floor(vec2(st.x*209.,st.y*329.-t*51.)));
          float ripple=sin(46.*y+st.x*11.-t*5.1)*.072;
          float edge=(1.-smoothstep(.018,.215,abs(u-.8+ripple*y)));
          float inner=(1.-smoothstep(.05,.76,u))*pow(1.-y,2.);
          float v=(edge*.94+inner*.83+.17)*(1.-smoothstep(.9,1.,u));
          float mask=power*(1.-y)*smoothstep(.0,.135,y);
          gl_FragColor=vec4(.81,1.,.992,mask*v*(.34+r*.79));
          #include <colorspace_fragment>
        }`,
    })
    this.mesh = new T.Mesh(geo, material)
    this.mesh.frustumCulled = false
    g.add(this.mesh)
  }
  update(s: number, speed: number, t: number) {
    this.mesh.visible = s > 0.18 && speed > 0.04
    if (!this.mesh.visible) return
    const pos = this.mesh.geometry.attributes.position
    const uniforms = this.mesh.material.uniforms
    uniforms.t.value = t
    uniforms.power.value = Math.min(1, speed * 0.52)
    for (let j = 0; j < 46; j++) {
      const u = j / 45,
        a = s - u * (5.98 + speed * 1.36)
      const p = this.route.at(a),
        d = this.route.direction(a)
      const w = 0.474 + u * 3.35 + Math.sin(13 * u + t * 0.86) * 0.063
      const forward = Math.min(0, a)
      pos.setXYZ(j * 2, p.x + d.x * forward - w * d.z, 0.079, p.z + d.z * forward + w * d.x)
      pos.setXYZ(j * 2 + 1, p.x + d.x * forward + w * d.z, 0.079, p.z + d.z * forward - w * d.x)
    }
    pos.needsUpdate = true
  }
}
