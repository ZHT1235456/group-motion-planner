import * as T from 'three'
import { random, PI } from './kit'
import type { Mode } from '../simulation/scenes.ts'

const images = {
  road: 'asphalt_02_diff_1k',
  ground: 'aerial_grass_rock_diff_1k',
  bark: 'bark_brown_01_diff_1k',
  forest: 'forest_floor_diff_1k',
  rock: 'rock_face_03_diff_1k',
  relief: 'rock_face_03_nor_gl_1k',
} as const
type MapName = keyof typeof images
const surfaceMaps = {} as Record<MapName, T.Texture>
export async function preloadSurfaces() {
  const loader = new T.TextureLoader()
  await Promise.all(
    (Object.keys(images) as MapName[]).map(async (key) => {
      const tex = await loader.loadAsync('/surfaces/' + images[key] + '.jpg')
      tex.wrapS = tex.wrapT = T.RepeatWrapping
      tex.anisotropy = 4
      // These are used as relative, mean-normalized detail channels in GLSL.
      tex.colorSpace = T.NoColorSpace
      surfaceMaps[key] = tex
    }),
  )
}
type Surface = 'forest' | 'road' | 'wood' | 'rock' | 'building'
const attribute = `
 vec4 wSurface=vec4(transformed,1.);
 #ifdef USE_INSTANCING
   wSurface=instanceMatrix*wSurface;
 #endif
 vLandscape=(modelMatrix*wSurface).xyz;
`
const common = `
varying vec3 vLandscape;
uniform sampler2D uCoarse;
uniform float uStream;
uniform sampler2D uFine;
vec3 sampleSurface(sampler2D tex, vec3 p, vec3 n){
  vec3 weight=pow(abs(n),vec3(3.5));
  weight/=max(.001,dot(weight,vec3(1.)));
  return texture2D(tex,p.zy).rgb*weight.x+
    texture2D(tex,p.xz).rgb*weight.y+
    texture2D(tex,p.xy).rgb*weight.z;
}
`
const rock = `
  vec3 nWorld=normalize(cross(dFdx(vLandscape),dFdy(vLandscape)));
  vec3 fine=sampleSurface(uCoarse,vLandscape*.315,nWorld);
  vec3 broad=sampleSurface(uCoarse,vLandscape*.111+1.37,nWorld);
  float k=clamp((fine.g*1.7+broad.r*.735-.35)*1.44,.31,1.67);
  float moss=smoothstep(.36,.87,nWorld.y)*smoothstep(.415,.596,broad.g+.16*fine.g)*smoothstep(.3,1.4,vLandscape.y);
  float tide=1.-smoothstep(.06,.63,vLandscape.y+fine.g*.45-.12);
  vec3 granite=mix(diffuseColor.rgb,vec3(.32,.315,.28),.19);
  granite=mix(granite,vec3(.126,.15,.051),moss*.66);
  diffuseColor.rgb=granite*k*(1.-tide*.62);
`
const rockNormal = `
  vec3 detailNormal=sampleSurface(uFine,vLandscape*.315,nWorld)*2.-1.;
  vec3 tangentW=normalize(cross(nWorld,abs(nWorld.y)<.9?vec3(0.,1.,0.):vec3(0.,0.,1.)));
  vec3 bitangentW=cross(nWorld,tangentW);
  vec3 detailV=mat3(viewMatrix)*(tangentW*detailNormal.x+bitangentW*detailNormal.y);
  normal=normalize(normal+.83*detailV);
`
const terrain = `
   vec2 p=vLandscape.xz;
   float tint=texture2D(uCoarse,p*.178).g;
   float macro=texture2D(uFine,p*.064+vec2(.1,.53)).r;
   vec3 a=diffuseColor.rgb;
   float pavement=1.-smoothstep(.024,.068,max(max(a.r,a.g),a.b)-min(min(a.r,a.g),a.b));
   float roadNoise=clamp(.42+1.45*tint+.4*(texture2D(uCoarse,p*.032).r-.26),.55,1.48);
   float grassNoise=clamp(.13+1.66*texture2D(uFine,p*.157).r+(macro-.43)*.69,.44,1.54);
   diffuseColor.rgb*=mix(grassNoise,roadNoise,pavement);
`
const rainforest = `
   vec2 p=vLandscape.xz;
   vec3 base=diffuseColor.rgb;
   vec3 detail=texture2D(uCoarse,p*.212).rgb;
   vec3 hint=texture2D(uFine,p*.079).rgb;
   float water=smoothstep(.006,.092,base.b-base.r);
   float brightness=clamp(.03+1.48*detail.g+.45*hint.r,.37,1.55);
   vec3 substrate=base*brightness*mix(vec3(.88,.965,.81),vec3(1.3,1.01,.82),smoothstep(.43,.64,detail.r));
   float lightPatch=texture2D(uFine,p*.11).g;
   substrate*=.76+.42*smoothstep(.29,.57,lightPatch);
   vec3 river=base;
   if(water>.001){
     float along=p.y-uStream*.516;
     float bankX=4.65*sin(.171*p.y+.59)+2.17*sin(.368*p.y-.36)-.185*p.y-1.42;
     vec2 flow=vec2(p.x-bankX,along);
     vec3 glass=texture2D(uFine,flow*vec2(.24,.18)+detail.gr*.016).rgb;
     vec3 eddy=texture2D(uCoarse,flow*vec2(.069,.42)-vec2(.06,.053)*uStream+glass.r*.019).rgb;
     float pulse=glass.b*.45+eddy.g*.55;
     float crest=pow(1.-smoothstep(.003,.071,abs(pulse-.324)),2.);
     vec3 eye=normalize(cameraPosition-vLandscape);
     float fresnel=pow(1.-max(.0,eye.y),2.1);
     river=mix(base*.584,vec3(.072,.281,.183),.34);
     river+=vec3(.061,.13,.168)*smoothstep(.32,.527,pulse)*(.42+.71*fresnel);
     river+=vec3(.09,.229,.232)*crest*(.24+.59*fresnel);
     river=mix(river,vec3(.46,.731,.728),fresnel*(.37+.234*eddy.g));
   }
   diffuseColor.rgb=mix(substrate,river,water);
`
const bark = `
  vec3 nWorld=normalize(cross(dFdx(vLandscape),dFdy(vLandscape)));
  vec3 detail=sampleSurface(uCoarse,vLandscape*vec3(.51,.342,.51),nWorld);
  float wood=step(diffuseColor.g*.963,diffuseColor.r);
  float shade=clamp(.035+2.37*detail.g,.36,1.65)*(.78+.22*smoothstep(.0,1.61,vLandscape.y));
  diffuseColor.rgb*=mix(1.,shade,wood*.94);
`
const plaster = `
  vec3 nWorld=normalize(cross(dFdx(vLandscape),dFdy(vLandscape)));
  vec3 detail=sampleSurface(uCoarse,vLandscape*.357,nWorld);
  vec3 wood=sampleSurface(uFine,vLandscape*vec3(.45,.25,.45),nWorld);
  float isWood=step(diffuseColor.g*1.52,diffuseColor.r);
  float grime=(1.-smoothstep(.02,1.33,vLandscape.y))*smoothstep(.28,.54,detail.g);
  diffuseColor.rgb*=mix(vec3(.805+detail.g*.57),vec3(.51+wood.g*1.37),isWood);
  diffuseColor.rgb*=1.-grime*.33;
`
export function surface(group: T.Object3D, kind: Surface) {
  const [a, b, paint]: [MapName, MapName, string] =
    kind === 'rock'
      ? ['rock', 'relief', rock]
      : kind === 'road'
        ? ['road', 'ground', terrain]
        : kind === 'wood'
          ? ['bark', 'bark', bark]
          : kind === 'building'
            ? ['road', 'bark', plaster]
            : ['forest', 'ground', rainforest]
  const seen = new Set<T.Material>()
  group.traverse((node) => {
    const m = (node as T.Mesh).material
    if (!m || Array.isArray(m) || seen.has(m)) return
    seen.add(m)
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uCoarse = { value: surfaceMaps[a] }
      if (kind === 'forest') shader.uniforms.uStream = group.userData.streamTime
      shader.uniforms.uFine = { value: surfaceMaps[b] }
      shader.vertexShader =
        'varying vec3 vLandscape;\n' +
        shader.vertexShader.replace('#include <project_vertex>', attribute + '\n#include <project_vertex>')
      shader.fragmentShader =
        common +
        shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n' + paint)
      if (kind === 'rock')
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <normal_fragment_maps>',
          '#include <normal_fragment_maps>\n' + rockNormal,
        )
    }
    m.customProgramCacheKey = () => 'landscape-' + kind
  })
}

// A seeded drawing of a branch network, with a different vein, orientation
// and value on every leaf. Only shape generation uses a canvas. The resulting
// crown has its own spatial geometry, normals, ambient shading and shadows.
function sprayAtlas() {
  const c = document.createElement('canvas')
  c.width = c.height = 1024
  const g = c.getContext('2d')!,
    r = random(87231)
  function leaf(x: number, y: number, angle: number, l: number, w: number) {
    const v = r(145, 254)
    const green = Math.round(v * r(0.97, 1.03))
    g.save()
    g.translate(x, y)
    g.rotate(angle - PI * 0.5)
    g.beginPath()
    g.moveTo(0, 0)
    g.bezierCurveTo(-w * 0.64, l * 0.31, -w * 0.56, l * 0.73, 0, l)
    g.bezierCurveTo(w * 0.6, l * 0.75, w * 0.67, l * 0.35, 0, 0)
    const grad = g.createLinearGradient(-w * 0.44, 0, w * 0.48, 0)
    const rgb = (f: number) =>
      'rgb(' + Math.round(v * f) + ',' + Math.round(green * f) + ',' + Math.round(v * f * 0.92) + ')'
    grad.addColorStop(0, rgb(0.82))
    grad.addColorStop(0.485, rgb(0.94))
    grad.addColorStop(0.55, rgb(1.08))
    grad.addColorStop(1, rgb(1))
    g.fillStyle = grad
    g.fill()
    g.beginPath()
    g.moveTo(0, 0)
    g.lineTo(0, l * 0.91)
    g.strokeStyle = rgb(1.13)
    g.lineWidth = 1.12
    g.stroke()
    g.restore()
  }
  for (let cell = 0; cell < 4; cell++) {
    g.save()
    g.translate((cell % 2) * 512 + 256, Math.floor(cell / 2) * 512 + 256)
    g.beginPath()
    g.rect(-250, -250, 500, 500)
    g.clip()
    for (let i = 0; i < 23; i++) {
      const angle = i * 2.389 + r(-0.313, 0.313)
      const dist = r(94, 193),
        dx = Math.cos(angle),
        dy = Math.sin(angle)
      const ox = r(-29, 29),
        oy = r(-23, 28)
      g.strokeStyle = '#807455'
      g.lineWidth = 3.3
      g.beginPath()
      g.moveTo(0, 0)
      g.quadraticCurveTo(
        ox + dx * dist * 0.41,
        oy + dy * dist * 0.44,
        ox * 0.57 + dx * dist,
        oy * 0.57 + dy * dist,
      )
      g.stroke()
      for (let k = 0; k < 15; k++) {
        const t = 0.111 + k * 0.062
        const l = r(31, 53),
          w = l * r(0.38, 0.71)
        const a = angle + (k % 2 === 0 ? 1 : -1) * r(0.512, 1.45)
        leaf(ox * 0.57 + dist * t * dx + r(-9, 9), oy * 0.57 + dist * t * dy + r(-9, 9), a, l, w)
      }
      leaf(ox * 0.57 + dx * dist, oy * 0.57 + dy * dist, angle, 46, 23)
    }
    g.restore()
  }
  const map = new T.CanvasTexture(c)
  map.anisotropy = 4
  return map
}

export function crownMesh(detailed: boolean, seed: number) {
  const r = random(seed),
    pos: number[] = [],
    colors: number[] = [],
    norm: number[] = [],
    uv: number[] = [],
    index: number[] = []
  const count = detailed ? 32 : 13
  for (let i = 0; i < count; i++) {
    const theta = i * 2.4 + r(-0.28, 0.28),
      y = 1 - (2 * (i + 0.5)) / count,
      s = Math.sqrt(1 - y * y)
    const n = new T.Vector3(s * Math.cos(theta), y, s * Math.sin(theta))
    const center = n.clone().multiplyScalar(r(0.218, 0.409))
    const a = new T.Vector3(-Math.sin(theta), 0, Math.cos(theta))
    const b = new T.Vector3().crossVectors(n, a).normalize()
    const size = r(0.287, 0.433) * (detailed ? 1 : 1.22)
    const cell = i % 4
    const start = pos.length / 3
    const tint = r(0.81, 1.248) * (0.82 + 0.28 * y)
    const normal = n
      .clone()
      .add(new T.Vector3(0, 0.39, 0))
      .normalize()
    for (let j = 0; j < 4; j++) {
      const x = j % 2,
        z = Math.floor(j / 2)
      const p = center
        .clone()
        .addScaledVector(a, size * (x * 2 - 1))
        .addScaledVector(b, size * (z * 2 - 1) * r(0.79, 1.07))
      const k = tint * (0.986 + 0.226 * p.y)
      pos.push(p.x, p.y, p.z)
      colors.push(k, k, k * 0.98)
      norm.push(normal.x, normal.y, normal.z)
      uv.push(((cell % 2) + x * 0.99 + 0.005) * 0.5, (Math.floor(cell / 2) + z * 0.99 + 0.005) * 0.5)
    }
    index.push(start, start + 1, start + 2, start + 2, start + 1, start + 3)
  }
  const geo = new T.BufferGeometry()
  geo.setIndex(index)
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  geo.setAttribute('normal', new T.Float32BufferAttribute(norm, 3))
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geo.userData.leafCluster = true
  return geo
}
export function leaves(group: T.Group, atlas = sprayAtlas()) {
  const mat = new T.MeshLambertMaterial({
    map: atlas,
    vertexColors: true,
    side: T.DoubleSide,
    alphaTest: 0.385,
    alphaToCoverage: true,
    emissive: 0x0b1204,
  })
  const old = new Set<T.Material>()
  group.traverse((node) => {
    if (node instanceof T.InstancedMesh && node.geometry.userData.leafCluster) {
      old.add(node.material as T.Material)
      node.material = mat
    }
  })
  old.forEach((m) => m.dispose())
  return atlas
}

export function terrainFinish(scene: T.Scene, mode: Mode) {
  const mesh = scene.children.find((o) => o.userData.land)
  if (mesh && mode !== 'sea') {
    if (mode === 'forest') mesh.userData.streamTime = scene.userData.streamTime = { value: 0 }
    surface(mesh, mode)
  }
}
