import { terrainFinish } from './materials'
import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { Mode } from '../simulation/scenes.ts'
import { palettes, specs } from '../simulation/scenes.ts'
import type { ScenePlan, Sample } from '../simulation/planner.ts'
import { illuminate, mountainRing } from './landscape'
import { village } from './rural'
import { archipelago, Wake } from './ocean'
import { rainforest } from './forest'
import { Agent } from './agents'
import { Trail } from './trail'
import { cleanup, PI } from './kit'

export type CameraMode = 'orbit' | 'top' | 'follow'
export interface Layers {
  tags: boolean
  paths: boolean
  trails: boolean
  radio: 'auto' | 'on' | 'off'
  range: boolean
  map: boolean
}
const up = new T.Vector3(0, 1, 0)
const horiz = (yaw: number, d: number) => new T.Vector3(Math.sin(yaw) * d, 0, Math.cos(yaw) * d)
const vec = (a: { x: number; y: number; z: number }) => new T.Vector3(a.x, a.y, a.z)
type View = { camera: T.Vector3; target: T.Vector3 }

export class Stage {
  scene = new T.Scene()
  camera = new T.PerspectiveCamera(42, 1, 0.14, 820)
  renderer: T.WebGLRenderer
  controls: OrbitControls
  mode: Mode = 'road'
  chain = false
  cameraMode: CameraMode = 'orbit'
  dynamic = new T.Group()
  actors: Agent[] = []
  focus = -1
  private tween: (View & { progress: number }) | null = null
  private followDistance = 1
  private followHeight = 1
  private offsetAngle = 0
  private animateEnvironment: ((t: number, cam: T.Camera, frame: Sample[]) => void) | null = null
  private actorsFx: Indications[] = []
  private radio: RadioLine[] = []
  private sense!: T.Group
  private smoothYaw = 0
  private priorSimTime = 0
  private isMoving = false
  private framed = true
  private samples?: Sample[]
  private showRoutes = false
  private get fitMoving() {
    return !this.showRoutes && this.cameraMode === 'orbit' && (!this.chain || this.actors.length > 8)
  }
  private sheetInset = 0
  private inset = 0
  private lift = 0
  private reframing = false
  private shadow?: T.DirectionalLight
  private probe?: T.WebGLRenderTarget
  private pmrem: T.PMREMGenerator
  width = 0
  height = 0
  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new T.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    })
    this.pmrem = new T.PMREMGenerator(this.renderer)
    this.camera.layers.enable(1)
    this.renderer.outputColorSpace = T.SRGBColorSpace
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFShadowMap
    this.controls = new OrbitControls(this.camera, canvas)
    const oc = this.controls
    oc.enableDamping = true
    oc.dampingFactor = 0.137
    oc.minDistance = 3.6
    oc.maxDistance = 610
    oc.maxPolarAngle = PI * 0.47
    oc.minPolarAngle = 0.003
    oc.screenSpacePanning = false
    oc.rotateSpeed = 0.685
    oc.panSpeed = 0.82
    oc.zoomSpeed = 1.04
    oc.addEventListener('start', () => {
      this.tween = null
      this.isMoving = true
      this.framed = false
      if (this.cameraMode === 'top') this.cameraMode = 'orbit'
    })
    oc.addEventListener('end', () => {
      this.isMoving = false
    })
    this.resize()
  }
  resize() {
    this.width = window.innerWidth
    this.height = window.innerHeight
    const ratio = Math.min(1.8, devicePixelRatio, Math.sqrt(3800000 / (this.width * this.height)))
    this.renderer.setPixelRatio(ratio)
    this.renderer.setSize(this.width, this.height, false)
    this.camera.clearViewOffset()
    this.camera.aspect = this.width / this.height
    this.inset = this.lift = 0
    this.camera.zoom = 1
    this.camera.updateProjectionMatrix()
    if (this.actors.length && this.framed) this.setCamera(this.cameraMode, true)
  }
  load(run: ScenePlan) {
    this.scene.environment = null
    this.probe?.dispose()
    cleanup(this.scene)
    this.scene = new T.Scene()
    this.animateEnvironment = null
    this.mode = run.cfg.mode
    this.chain = run.cfg.scenario === 'chain'
    this.controls.minDistance = this.mode === 'forest' ? 1.87 : 3.6
    this.shadow = illuminate(this.scene, this.mode, this.chain)
    mountainRing(this.scene, this.mode)
    if (this.mode === 'road') village(this.scene, this.chain)
    if (this.mode === 'sea') this.animateEnvironment = archipelago(this.scene, this.renderer, this.chain)
    if (this.mode === 'forest') this.animateEnvironment = rainforest(this.scene, this.chain)
    terrainFinish(this.scene, this.mode)
    // A single local radiance probe per environment supplies the highlights on
    // paint, glass and brushed metal. Only the static world belongs in the probe.
    const env = new T.WebGLCubeRenderTarget(256, {
      type: T.HalfFloatType,
      generateMipmaps: true,
      minFilter: T.LinearMipmapLinearFilter,
    })
    const probeCamera = new T.CubeCamera(0.24, 489, env)
    probeCamera.position.set(0, this.mode === 'forest' ? 4.3 : 1.36, 0)
    probeCamera.update(this.renderer, this.scene)
    this.probe = this.pmrem.fromCubemap(env.texture)
    env.dispose()
    this.scene.environment = this.probe.texture
    this.scene.environmentIntensity = 0.8
    this.actors = []
    this.dynamic = new T.Group()
    this.scene.add(this.dynamic)
    this.configure(run)
  }
  configure(run: ScenePlan) {
    // A change of radius or count keeps every unaffected vehicle mesh.
    const retained = this.actors.filter((a, i) => run.routes[i] === a.route && a.id === i)
    this.samples = undefined
    for (const a of retained) a.root.removeFromParent()
    if (this.actors.length) {
      cleanup(this.dynamic)
      this.scene.add(this.dynamic)
    }
    this.actors = run.routes.map((r, i) => {
      const a = retained.find((a) => a.id === i)
      if (!a) return new Agent(this.dynamic, this.mode, r, i)
      this.dynamic.add(a.root)
      return a
    })
    const overlays = new T.Group()
    this.dynamic.add(overlays)
    this.actorsFx = run.routes.map((_, i) => new Indications(overlays, run, i))
    this.focus = -1
    this.radio = []
    for (let i = 0; i < run.cfg.count; i++)
      for (let j = 0; j < i; j++) this.radio.push(new RadioLine(overlays, i, j))
    this.sense = rangeRing(run.cfg.range)
    overlays.add(this.sense)
    overlays.traverse((o) => o.layers.set(1))
    this.setCamera('orbit', true)
    if (this.shadow) {
      const reach = run.routes.reduce(
        (radius, r) => r.points.reduce((v, p) => Math.max(v, Math.hypot(p.x, p.z)), radius),
        0,
      )
      const span = Math.max(this.chain ? (this.mode === 'forest' ? 56 : 71) : 91, Math.ceil(reach + 9))
      this.shadow.position.set(-41, 63, 25).multiplyScalar(Math.max(1.5, span / 75))
      Object.assign(this.shadow.shadow.camera, {
        top: span,
        bottom: -span,
        left: -span,
        right: span,
        far: Math.max(250, span * 2.4),
      })
      this.shadow.shadow.camera.updateProjectionMatrix()
      this.shadow.shadow.needsUpdate = true
    }
    this.priorSimTime = 0
  }
  dispose() {
    this.scene.environment = null
    this.probe?.dispose()
    cleanup(this.scene)
    this.pmrem.dispose()
    this.controls.dispose()
    this.renderer.dispose()
  }
  private home(top = false): View {
    // Fit the actual route envelope to the perspective frustum. Projecting
    // depth as well as width keeps both close and distant approaches visible.
    const air = this.mode === 'forest'
    const back = top
      ? new T.Vector3(0, 1, 0.004)
      : this.chain
        ? new T.Vector3(this.mode === 'sea' ? 0.02 : 0.11, air ? 1.16 : 0.99, 1)
        : this.mode === 'road' && this.actors.length < 9
          ? new T.Vector3(1, 1.35, -1)
          : new T.Vector3(0.03, air ? 1.46 : 1.22, 1)
    back.normalize()
    const right = new T.Vector3().crossVectors(up, back).normalize()
    const vertical = new T.Vector3().crossVectors(back, right)
    const slope = Math.tan((this.camera.fov * PI) / 360)
    const tx = slope * this.camera.aspect * 0.86,
      ty =
        slope *
        (this.fitMoving
          ? T.MathUtils.clamp(1 - (this.height > 840 ? 310 : 260) / this.height, 0.49, 0.76)
          : T.MathUtils.clamp(1 - 240 / this.height, 0.53, 0.77))
    let left = Infinity,
      rightEdge = -Infinity,
      bottom = Infinity,
      ceiling = -Infinity
    const p = new T.Vector3()
    // Long approaches can extend far outside the occupied area. Frame the
    // moving bodies with a little look-ahead until the user moves the camera.
    for (const [i, actor] of this.actors.entries()) {
      const s = this.samples?.[i].s ?? 0
      const points = this.fitMoving
        ? [actor.route.at(s - 3), actor.route.at(s), actor.route.at(s + 6)]
        : actor.route.points
      for (const q of points) {
        p.set(q.x, q.y + (air ? 0 : 1), q.z)
        const x = p.dot(right),
          y = p.dot(vertical),
          depth = p.dot(back)
        left = Math.min(left, x - tx * depth)
        rightEdge = Math.max(rightEdge, x + tx * depth)
        bottom = Math.min(bottom, y - ty * depth)
        ceiling = Math.max(ceiling, y + ty * depth)
      }
    }
    const pad = this.fitMoving ? (air ? 4.5 : 6.6) : air ? 1.7 : 2.8
    const d = Math.max((rightEdge - left + 2 * pad) / (2 * tx), (ceiling - bottom + 2 * pad) / (2 * ty))
    // Reserve part of the spare horizontal space for the lower-left caption.
    const slack = Math.max(0, d * tx - (rightEdge - left) / 2 - pad)
    const bias = this.chain && !top ? Math.min(this.mode === 'sea' ? 8 : 3.5, slack * 0.7) : 0
    const camera = back
      .clone()
      .multiplyScalar(d)
      .addScaledVector(right, (rightEdge + left) / 2 - bias)
      .addScaledVector(vertical, (ceiling + bottom) / 2)
    const target = camera.clone().addScaledVector(back, ((air ? 4.6 : 1) - camera.y) / back.y)
    return { camera, target }
  }
  private goal(): View {
    if (this.cameraMode === 'follow' && this.focus >= 0) {
      const a = this.actors[this.focus]
      const air = this.mode === 'forest'
      const offset = horiz(this.smoothYaw + this.offsetAngle, -(air ? 4.35 : 7.83) * this.followDistance)
      offset.y = (air ? 1.64 : 3.36) * this.followHeight
      const target = a.root.position.clone().addScaledVector(up, air ? 0.12 : 1.07)
      const camera = target.clone().add(offset)
      const lead = Math.max(0, Math.cos(this.offsetAngle)) ** 4 * Math.min(1, this.followDistance) ** 2
      target.add(horiz(this.smoothYaw, lead * (air ? 1.1 : 1.73)))
      return { camera, target }
    }
    return this.home(this.cameraMode === 'top')
  }
  setCamera(m: CameraMode, immediate = false) {
    this.cameraMode = m
    this.framed = m !== 'follow'
    this.controls.enabled = m !== 'follow'
    this.controls.enableDamping = false
    this.controls.update()
    this.controls.enableDamping = true
    if (m === 'follow') {
      if (this.focus < 0) this.focus = 0
      this.smoothYaw = this.actors[this.focus].yaw
      this.followHeight = this.followDistance = 1
      this.offsetAngle = 0
    }
    this.tween = { progress: 0, camera: this.camera.position.clone(), target: this.controls.target.clone() }
    if (immediate) {
      const view = this.goal()
      this.controls.target.copy(view.target)
      this.camera.position.copy(view.camera)
      this.controls.update()
      this.tween = null
    }
  }
  zoom(factor: number) {
    this.framed = false
    if (this.cameraMode === 'follow') {
      const d = Math.min(2, Math.max(0.48, this.followDistance * factor))
      this.followDistance = d
      this.followHeight = d
    } else {
      const c = this.camera.position,
        target = this.controls.target
      c.sub(target).multiplyScalar(factor).add(target)
      this.controls.update()
    }
  }
  orient(bearing: number) {
    this.framed = false
    this.tween = null
    if (this.cameraMode === 'follow') {
      this.offsetAngle = PI - bearing - this.smoothYaw
      return
    }
    const a = this.camera.position,
      b = this.controls.target
    const d = Math.hypot(a.x - b.x, a.z - b.z)
    this.controls.enableDamping = false
    this.controls.update()
    a.x = b.x - Math.sin(bearing) * d
    a.z = b.z + Math.cos(bearing) * d
    this.controls.update()
    this.controls.enableDamping = true
  }
  turnFollow(dx: number, dy: number) {
    this.offsetAngle -= dx * 0.006
    this.followHeight = T.MathUtils.clamp(this.followHeight + dy * 0.009, 0.3, 2.9)
  }
  private updateCamera(delta: number, simTime: number) {
    if (this.cameraMode === 'follow' && this.focus >= 0) {
      const desired = this.actors[this.focus].yaw
      const d = desired - this.smoothYaw
      const snap = Math.abs(simTime - this.priorSimTime) > 0.28
      this.smoothYaw += Math.atan2(Math.sin(d), Math.cos(d)) * (snap ? 1 : 1 - Math.exp(-delta * 7.2))
    }
    const jump = Math.abs(simTime - this.priorSimTime) > 0.55
    this.priorSimTime = simTime
    if (this.tween) {
      const tw = this.tween,
        view = this.goal()
      tw.progress = Math.min(1, tw.progress + delta * 1.65)
      const k = tw.progress ** 2 * (3 - 2 * tw.progress)
      this.camera.position.lerpVectors(tw.camera, view.camera, k)
      this.controls.target.lerpVectors(tw.target, view.target, k)
      if (tw.progress === 1) this.tween = null
    } else if (this.cameraMode === 'follow') {
      const v = this.goal()
      this.camera.position.copy(v.camera)
      this.controls.target.copy(v.target)
    } else if (this.framed && this.fitMoving) {
      const v = this.home()
      const k = jump || delta > 0.42 ? 1 : 1 - Math.exp(-delta * 3.7)
      this.camera.position.lerp(v.camera, k)
      this.controls.target.lerp(v.target, k)
    }
    if (this.cameraMode !== 'follow') {
      const target = this.controls.target
      target.x = T.MathUtils.clamp(target.x, -131, 131)
      target.z = T.MathUtils.clamp(target.z, -131, 131)
      this.controls.update(delta)
      this.camera.position.y = Math.max(1.35, this.camera.position.y)
    }
    // A shallow orbit can retreat hundreds of metres with little change in
    // altitude. Keep the orbit target within the visible fog range.
    const fog = this.scene.fog
    const eye = this.camera.position
    const range = eye.distanceTo(this.controls.target)
    if (fog instanceof T.Fog) {
      const extra = Math.max(0, (eye.y - (this.chain ? 85 : 108)) * 1.46, range - (this.chain ? 150 : 180))
      fog.far = Math.min((this.chain ? 300 : 370) + extra, this.camera.far - 1)
      fog.near = Math.min((this.chain ? 116 : 144) + extra, fog.far - 100)
    } else if (fog instanceof T.FogExp2) {
      const density = T.MathUtils.lerp(
        0.032,
        Math.min(0.00335, 0.335 / Math.max(1, eye.y)),
        T.MathUtils.smoothstep(eye.y, 8, 36),
      )
      fog.density = Math.min(density, 0.64 / Math.max(1, range))
    }
    this.frameViewport(delta)
    this.camera.lookAt(this.controls.target)
    this.camera.updateMatrixWorld()
  }
  setSheetInset(pixels: number) {
    this.sheetInset = Math.min(pixels, this.width * 0.405)
  }
  private frameViewport(delta: number) {
    // An asymmetric frustum keeps the subject in the unobstructed area.
    // The world, orbit pivot and picking rays stay in a common frame.
    const follow = this.cameraMode === 'follow'
    const desired = this.sheetInset
    // Leave room for the scene name and the map at the bottom corners,
    // including when a new arrival approaches from the near side.
    const fleetLift = this.framed && this.fitMoving ? Math.min(88, this.height * 0.061) : 0
    const lift = follow ? 0 : Math.max(fleetLift, this.focus < 0 ? 0 : Math.min(66, this.height * 0.068))
    const zoom = 1 - (desired / this.width) * (follow ? 0.15 : 0.91)
    if (desired === this.inset && lift === this.lift && this.camera.zoom === zoom) {
      this.reframing = false
      return
    }
    const mix = delta > 0.42 ? 1 : 1 - Math.exp(-Math.max(delta, 0.001) * 17)
    const advance = (a: number, b: number) => (Math.abs(a - b) < 0.45 ? b : T.MathUtils.lerp(a, b, mix))
    this.inset = advance(this.inset, desired)
    this.lift = advance(this.lift, lift)
    this.camera.zoom = advance(this.camera.zoom * this.width, zoom * this.width) / this.width
    if (Math.abs(this.camera.zoom - zoom) < 0.00001) this.camera.zoom = zoom
    this.reframing = this.inset !== desired || this.lift !== lift || this.camera.zoom !== zoom
    this.camera.setViewOffset(this.width, this.height, this.inset * 0.5, this.lift, this.width, this.height)
  }
  get azimuth() {
    const a = this.camera.position,
      b = this.controls.target
    return Math.atan2(a.x - b.x, a.z - b.z)
  }
  get moving() {
    return this.isMoving || this.reframing || Boolean(this.tween)
  }
  screen(i: number) {
    const obj = this.actors[i]
    const p = obj.root.position.clone()
    const y = this.mode === 'forest' ? 0.99 : this.mode === 'road' ? 2.28 : 2.72
    p.y += y
    return this.project(p.x, p.y, p.z)
  }
  private markerPoint = new T.Vector3()
  project(x: number, y: number, z: number) {
    const p = this.markerPoint.set(x, y, z).project(this.camera)
    return {
      x: (p.x + 1) * 0.5 * this.width,
      y: (1 - p.y) * 0.5 * this.height,
      visible: p.z >= -1 && p.z <= 1 && Math.abs(p.x) < 1.07 && Math.abs(p.y) < 1.07,
    }
  }
  pick(x: number, y: number) {
    const ray = new T.Raycaster()
    ray.setFromCamera(new T.Vector2((2 * x) / this.width - 1, 1 - (2 * y) / this.height), this.camera)
    let choice = -1,
      min = Infinity
    for (const a of this.actors) {
      const p = a.root.position.clone().addScaledVector(up, this.mode === 'forest' ? 0 : 0.88)
      const score = ray.ray.distanceToPoint(p)
      const radius = this.mode === 'forest' ? 1.25 : 2.06
      if (score < Math.max(radius, this.camera.position.distanceTo(p) * 0.012) && score < min) {
        choice = a.id
        min = score
      }
    }
    return choice
  }
  render(samples: Sample[], t: number, delta: number, layers: Layers, clean = false) {
    this.actors.forEach((a, i) => {
      a.update(samples[i], t)
      this.actorsFx[i].update(
        samples[i],
        this.focus === i,
        layers,
        clean,
        t,
        this.cameraMode === 'follow' && this.focus === i,
      )
    })
    this.samples = samples
    const wasFollowingFleet = this.fitMoving
    this.showRoutes = layers.paths && !clean
    if (this.framed && wasFollowingFleet && !this.fitMoving) this.setCamera(this.cameraMode)
    this.updateCamera(delta, t)
    const focus = this.focus < 0 ? 0 : this.focus
    this.sense.visible = layers.range && this.focus >= 0 && !clean
    this.sense.position.copy(this.actors[focus].root.position)
    this.sense.position.y += this.mode === 'sea' ? 0.19 : 0.12
    this.radio.forEach((link) =>
      link.update(samples, layers.radio, this.focus, this.mode, t, clean, this.camera),
    )
    this.animateEnvironment?.(t, this.camera, samples)
    this.renderer.render(this.scene, this.camera)
  }
}

function rangeRing(radius: number) {
  const group = new T.Group()
  const mat = new T.MeshBasicMaterial({
    color: 0xb0dfff,
    transparent: true,
    opacity: 0.065,
    depthWrite: false,
    side: T.DoubleSide,
  })
  const plane = new T.Mesh(new T.CircleGeometry(radius, 112), mat)
  plane.rotation.x = -PI / 2
  group.add(plane)
  const rim = new T.Mesh(
    new T.RingGeometry(radius - 0.055, radius + 0.055, 112),
    new T.MeshBasicMaterial({
      color: 0xddefff,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      side: T.DoubleSide,
    }),
  )
  rim.rotation.x = -PI / 2
  group.add(rim)
  return group
}

class RadioLine {
  i: number
  j: number
  curve: T.Line
  dot: T.Mesh
  constructor(g: T.Group, i: number, j: number) {
    this.i = i
    this.j = j
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(3 * 19), 3))
    this.curve = new T.Line(
      geometry,
      new T.LineBasicMaterial({ transparent: true, opacity: 0.87, color: 0xebf7ff, depthWrite: false }),
    )
    this.dot = new T.Mesh(new T.SphereGeometry(0.092, 6, 5), new T.MeshBasicMaterial({ color: 0xffffff }))
    this.curve.frustumCulled = false
    g.add(this.curve, this.dot)
  }
  update(
    samples: Sample[],
    radio: Layers['radio'],
    focus: number,
    mode: Mode,
    t: number,
    clean: boolean,
    camera: T.Camera,
  ) {
    const a = samples[this.i],
      b = samples[this.j]
    const active = (a.peers & (1 << this.j)) !== 0 && (focus === -1 || focus === this.i || focus === this.j)
    const negotiating =
      a.group !== 0 &&
      a.group === b.group &&
      (a.phase === 'share' ||
        b.phase === 'share' ||
        a.phase === 'brake' ||
        b.phase === 'brake' ||
        a.phase === 'relay' ||
        b.phase === 'relay' ||
        a.phase === 'hold' ||
        b.phase === 'hold')
    this.curve.visible = this.dot.visible =
      active && !clean && (radio === 'on' || (radio === 'auto' && negotiating))
    if (!this.curve.visible) return
    const h = mode === 'forest' ? 0.28 : mode === 'sea' ? 2.1 : 1.94
    const pos = this.curve.geometry.attributes.position
    for (let k = 0; k <= 18; k++) {
      const u = k / 18
      pos.setXYZ(
        k,
        a.p.x + (b.p.x - a.p.x) * u,
        a.p.y + (b.p.y - a.p.y) * u + h + Math.sin(u * PI) * 0.82,
        a.p.z + (b.p.z - a.p.z) * u,
      )
    }
    pos.needsUpdate = true
    const t0 = (t * 0.8 + this.i * 0.32 + this.j * 0.71) % 1
    this.dot.position.lerpVectors(vec(a.p), vec(b.p), t0)
    this.dot.position.y += h + Math.sin(t0 * PI) * 0.82
    this.dot.scale.setScalar(Math.min(1.7, this.dot.position.distanceTo(camera.position) * 0.032))
  }
}

class Indications {
  footprints: Trail
  wake?: Wake
  path: T.Line
  trail: T.Mesh
  end: T.Group
  mode: Mode
  route: ScenePlan['routes'][number]
  constructor(g: T.Group, run: ScenePlan, id: number) {
    const { mode } = run.cfg
    this.mode = mode
    const r = (this.route = run.routes[id])
    this.footprints = new Trail(mode, r)
    if (mode === 'sea') this.wake = new Wake(g, this.footprints)
    const color = palettes[id]
    const points: T.Vector3[] = []
    const h = specs[mode].trailY
    for (let i = 0; i <= 240; i++)
      points.push(vec(this.footprints.curve((r.length * i) / 240).p).addScaledVector(up, h))
    const lineMat = new T.LineDashedMaterial({
      color,
      dashSize: 0.67,
      gapSize: 0.32,
      opacity: 0.91,
      transparent: true,
      depthWrite: false,
    })
    this.path = new T.Line(new T.BufferGeometry().setFromPoints(points), lineMat)
    this.path.computeLineDistances()
    g.add(this.path)
    const geo = new T.BufferGeometry(),
      n = 52
    geo.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(6 * n), 3))
    const index: number[] = []
    for (let i = 1; i < n; i++) {
      const a = 2 * i
      index.push(a - 2, a - 1, a, a, a - 1, a + 1)
    }
    geo.setIndex(index)
    this.trail = new T.Mesh(
      geo,
      new T.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.89,
        side: T.DoubleSide,
        depthWrite: false,
      }),
    )
    this.trail.frustumCulled = false
    g.add(this.trail)
    this.end = new T.Group()
    const marker = new T.Mesh(
      new T.RingGeometry(1.21, 1.36, 48),
      new T.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        side: T.DoubleSide,
      }),
    )
    marker.rotation.x = -PI / 2
    this.end.add(marker)
    const inner = marker.clone()
    inner.scale.setScalar(0.42)
    this.end.add(inner)
    this.end.position.copy(points.at(-1)!)
    g.add(this.end)
  }
  update(s: Sample, selected: boolean, layer: Layers, clean: boolean, t: number, following: boolean) {
    this.footprints.push(s)
    this.wake?.update(s.s, s.speed, t)
    this.path.visible = this.end.visible = !clean && (layer.paths || selected) && s.phase !== 'done'
    if (this.path.visible)
      this.path.geometry.setDrawRange(Math.min(240, Math.floor((s.s / this.route.length) * 240)), Infinity)
    this.trail.visible = !clean && !following && layer.trails && s.s > 0.08
    if (!this.trail.visible) return
    const pos = this.trail.geometry.attributes.position
    const len = this.mode === 'forest' ? 6 : 11
    for (let i = 0; i < 52; i++) {
      const u = i / 51
      const a = Math.max(0, s.s - (1 - u) * len)
      const p = this.footprints.at(a),
        dir = this.footprints.direction(a)
      const width = u * (this.mode === 'forest' ? 0.069 : 0.143)
      const h = p.y + specs[this.mode].trailY + 0.016
      pos.setXYZ(2 * i, p.x - dir.z * width, h, p.z + dir.x * width)
      pos.setXYZ(2 * i + 1, p.x + dir.z * width, h, p.z - dir.x * width)
    }
    pos.needsUpdate = true
  }
}
