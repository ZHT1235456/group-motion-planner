import { obstacles, roadPoint, palettes, lightRock, islets, buoys } from '../simulation/scenes.ts'
import {
  avenue,
  crossStreets,
  avenues,
  chainObstacles,
  channelTower,
  channelIslets,
  channelBuoys,
} from '../simulation/encounters.ts'
import type { ScenePlan, Sample } from '../simulation/planner.ts'
import { curveFor } from '../simulation/curve.ts'

export class Radar {
  canvas: HTMLCanvasElement
  g: CanvasRenderingContext2D
  hits: { x: number; y: number }[] = []
  private base = document.createElement('canvas')
  private mode = ''
  private scale = 1
  constructor(el: HTMLCanvasElement) {
    this.canvas = el
    this.g = el.getContext('2d')!
    this.base.width = el.width
    this.base.height = el.height
  }
  private point(x: number, z: number) {
    return { x: 256 + x * this.scale, y: 256 + z * this.scale }
  }
  private background(r: ScenePlan) {
    const mode = r.cfg.mode,
      chain = r.cfg.scenario === 'chain',
      g = this.base.getContext('2d')!
    this.mode = mode + r.cfg.scenario + r.cfg.count
    const reach = Math.max(30, ...r.routes.flatMap((r) => r.points.map((p) => Math.hypot(p.x, p.z))))
    this.scale = 186 / reach
    g.clearRect(0, 0, 512, 512)
    g.save()
    g.beginPath()
    g.arc(256, 256, 210, 0, Math.PI * 2)
    g.clip()
    const sea = mode === 'sea',
      forest = mode === 'forest'
    g.fillStyle = sea ? '#182c3e' : forest ? '#242f39' : '#2a3039'
    g.fillRect(0, 0, 512, 512)
    // Small cartographic graticule in metres, aligned with the scene.
    const cells = Math.ceil(21 / this.scale)
    for (let i = -cells; i <= cells; i++)
      for (let j = -cells; j <= cells; j++) {
        const { x, y } = this.point(i * 10, j * 10)
        g.fillStyle = '#e7ecff48'
        g.fillRect(x - 6, y - 0.75, 12, 1.5)
        g.fillRect(x - 0.75, y - 6, 1.5, 12)
      }
    if (mode === 'road') {
      const roads = chain ? avenues : [0],
        map = chain ? avenue : roadPoint
      const all = new Path2D()
      const streets = chain ? crossStreets : [0]
      for (const { along, offset } of [
        ...streets.map((offset) => ({ along: true, offset })),
        ...roads.map((offset) => ({ along: false, offset })),
      ]) {
        const extent = chain ? 145 : 235
        for (let i = -extent; i <= extent; i++) {
          const v = along ? map(i, offset) : map(offset, i)
          const p = this.point(v.x, v.z)
          if (i === -extent) all.moveTo(p.x, p.y)
          else all.lineTo(p.x, p.y)
        }
      }
      g.lineWidth = 10.22 * this.scale
      g.strokeStyle = '#8b9bae'
      g.stroke(all)
      g.lineWidth = 9.5 * this.scale
      g.strokeStyle = '#525e6c'
      g.stroke(all)
      g.setLineDash([9, 10])
      g.lineWidth = 1.85
      g.strokeStyle = '#e6eef9ab'
      g.stroke(all)
      g.setLineDash([])
    } else {
      const sea = mode === 'sea'
      const map = chain ? chainObstacles(mode) : obstacles(mode)
      const discs = sea
        ? map.concat(
            chain ? [channelTower, ...channelIslets, ...channelBuoys] : [lightRock, ...islets, ...buoys],
          )
        : map
      for (const o of discs) {
        const { x, y } = this.point(o.x, o.z)
        for (const k of [2.1, 1, 0.12]) {
          g.beginPath()
          g.arc(x, y, (o.r + k) * this.scale, 0, Math.PI * 2)
          g.fillStyle =
            k > 1
              ? sea
                ? '#32677488'
                : '#48747788'
              : k === 1
                ? sea
                  ? '#58868c88'
                  : '#6f959888'
                : sea
                  ? '#a0b4a7'
                  : '#9fc7bc'
          g.fill()
        }
      }
    }

    for (const radius of [90, 174]) {
      g.beginPath()
      g.arc(256, 256, radius, 0, Math.PI * 2)
      g.strokeStyle = '#e2edff29'
      g.lineWidth = 1.2
      g.stroke()
    }
    const fade = g.createRadialGradient(256, 256, 138, 256, 256, 210)
    fade.addColorStop(0, '#1b243200')
    fade.addColorStop(1, '#101724d1')
    g.fillStyle = fade
    g.fillRect(0, 0, 512, 512)
    g.restore()
    const ring = (d: number, w: number, tint: string) => {
      g.beginPath()
      g.arc(256, 256, d, 0, Math.PI * 2)
      g.strokeStyle = tint
      g.lineWidth = w
      g.stroke()
    }
    ring(222, 23, '#101c2dd6')
    ring(210, 1.65, '#e4efff76')
    ring(237, 1.95, '#fffdf699')
    g.save()
    g.translate(256, 256)
    for (let i = 0; i < 120; i++) {
      g.save()
      g.rotate((i * Math.PI) / 60)
      g.fillStyle = i % 10 === 0 ? '#fffcf5' : '#edeff59e'
      g.fillRect(
        i % 10 === 0 ? -1.75 : -1,
        -230,
        i % 10 === 0 ? 3.5 : 2,
        i % 10 === 0 ? 14 : i % 5 === 0 ? 10 : 6,
      )
      g.restore()
    }
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.font = '600 29px Bahnschrift, Segoe UI'
    g.fillStyle = '#fffdf8'
    g.fillText('N', 0, -166)
    g.fillStyle = '#fffdf6'
    g.beginPath()
    g.moveTo(0, -202)
    g.lineTo(8, -189)
    g.lineTo(-8, -189)
    g.fill()
    g.restore()
  }
  draw(r: ScenePlan, q: Sample[], angle: number, selected: number) {
    if (this.mode !== r.cfg.mode + r.cfg.scenario + r.cfg.count) this.background(r)
    const g = this.g
    g.clearRect(0, 0, 512, 512)
    g.drawImage(this.base, 0, 0)
    g.save()
    g.translate(256, 256)
    g.rotate(-angle)
    g.beginPath()
    g.arc(0, 0, 215, -Math.PI / 2 - 0.35, -Math.PI / 2 + 0.35)
    g.strokeStyle = '#fffaf1'
    g.lineWidth = 6
    g.stroke()
    g.beginPath()
    g.moveTo(0, -227)
    g.lineTo(7, -216)
    g.lineTo(-7, -216)
    g.fillStyle = '#fffaf1'
    g.fill()
    g.restore()
    g.save()
    g.beginPath()
    g.arc(256, 256, 207, 0, Math.PI * 2)
    g.clip()
    this.hits = q.map(({ p }) => this.point(p.x, p.z))
    const ring = (x: number, y: number, d: number, color: string, w: number) => {
      g.beginPath()
      g.arc(x, y, d, 0, Math.PI * 2)
      g.lineWidth = w
      g.strokeStyle = color
      g.stroke()
    }
    if (selected >= 0) {
      const route = r.routes[selected]
      const curve = curveFor(r.cfg.mode, route)
      const who = this.hits[selected]
      ring(who.x, who.y, r.cfg.range * this.scale, '#e5ecff98', 1.4)
      g.beginPath()
      for (let i = 0; i <= 84; i++) {
        const v = curve((route.length * i) / 84).p,
          p = this.point(v.x, v.z)
        g.lineTo(p.x, p.y)
      }
      g.lineWidth = 2.6
      g.strokeStyle = palettes[selected]
      g.setLineDash([6, 6])
      g.stroke()
      g.setLineDash([])
    }
    for (let i = 0; i < q.length; i++)
      for (let j = 0; j < i; j++) {
        const a = q[i],
          b = q[j]
        if (!(a.peers & (1 << j))) continue
        const member = a.group !== 0 && a.group === b.group
        if (!member && selected !== i && selected !== j) continue
        g.beginPath()
        g.moveTo(this.hits[i].x, this.hits[i].y)
        g.lineTo(this.hits[j].x, this.hits[j].y)
        g.lineWidth = member ? 3.2 : 2
        g.strokeStyle = member ? '#ffffff' : '#ebf3ff90'
        g.stroke()
      }
    q.forEach(({ yaw, phase }, i) => {
      const { x, y } = this.hits[i]
      if (selected === i) ring(x, y, 18, '#fffefb', 3)
      g.save()
      g.translate(x, y)
      const iconSize = r.cfg.count > 8 ? Math.max(0.55, Math.min(0.8, this.scale * 0.34)) : 1
      g.scale(iconSize, iconSize)
      g.rotate(yaw + Math.PI / 2)
      g.beginPath()
      if (phase === 'done') g.arc(0, 0, 7.3, 0, Math.PI * 2)
      else {
        g.moveTo(0, -16)
        g.lineTo(11.6, 11)
        g.lineTo(0, 7)
        g.lineTo(-11.6, 11)
        g.closePath()
      }
      g.strokeStyle = '#192535'
      g.lineWidth = 5
      g.lineJoin = 'round'
      g.stroke()
      g.fillStyle = palettes[i]
      g.fill()
      g.restore()
    })

    g.restore()
  }
  bindHeading(orient: (bearing: number) => void) {
    const plot = this.canvas
    const cursor = (e: PointerEvent) => {
      const b = plot.getBoundingClientRect()
      const dx = (e.clientX - b.left) / b.width - 0.5,
        dz = (e.clientY - b.top) / b.height - 0.5
      return { rim: Math.hypot(dx, dz) > 0.4, bearing: Math.atan2(dx, -dz) }
    }
    let dragging = -1
    plot.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      const point = cursor(e)
      if (!point.rim) return
      dragging = e.pointerId
      plot.setPointerCapture(dragging)
      orient(point.bearing)
      e.preventDefault()
    })
    plot.addEventListener('pointermove', (e) => {
      const point = cursor(e)
      plot.style.cursor = dragging === e.pointerId ? 'grabbing' : point.rim ? 'grab' : 'crosshair'
      if (dragging === e.pointerId) orient(point.bearing)
    })
    plot.addEventListener('lostpointercapture', () => {
      dragging = -1
      plot.style.cursor = 'grab'
    })
  }
  pick(e: MouseEvent) {
    const rect = this.canvas.getBoundingClientRect()
    const x = ((e.clientX - rect.left) * this.canvas.width) / rect.width,
      y = ((e.clientY - rect.top) * this.canvas.height) / rect.height
    if (Math.hypot(x - 256, y - 256) > 205) return -1
    let k = -1,
      d = 39
    this.hits.forEach((p, i) => {
      const next = Math.hypot(p.x - x, p.y - y)
      if (next < d) {
        k = i
        d = next
      }
    })
    return k
  }
}
