// All geometry is in CSS pixels relative to the compass centre. The same
// drawing runs in a dedicated worker or, on older WebViews, on the main thread.
export type OpeningView = { width: number; height: number; ratio: number; reduced: boolean }
type Ink = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
type Point = [number, number]
type Flight = [Point, Point, Point, Point]
const circle = Math.PI * 2
const colours = ['#fff0cf', '#94d5ff', '#d7e9ff']
const clamp = (t: number) => Math.min(1, Math.max(0, t))
function smooth(t: number) {
  const u = clamp(t)
  return u * u * (3 - 2 * u)
}
function point([a, b, c, d]: Flight, t: number): Point {
  const s = 1 - t
  const value = (i: number) => a[i] * s ** 3 + 3 * b[i] * s * s * t + 3 * c[i] * s * t * t + d[i] * t ** 3
  return [value(0), value(1)]
}

// The three wings and the diamond of public/mark.svg have separate origins
// while they approach. At the rendezvous their view boxes coincide exactly.
const pieces = [
  'M29.9 5a2.45 2.45 0 0 1 4.2 0L46 27.2a1.35 1.35 0 0 1-1.9 1.8L32 22.6 19.9 29a1.35 1.35 0 0 1-1.9-1.8Z',
  'M14.4 36.2 28 29v10.8L6 52.1a1.35 1.35 0 0 1-1.8-1.9z',
  'M49.6 36.2l10.2 14a1.35 1.35 0 0 1-1.8 1.9L36 39.8V29z',
  'm32 46.5 11.4 6.4L32 59.4l-11.4-6.5Z',
]
const pivots: Point[] = [
  [32, 18],
  [18, 40],
  [46, 40],
  [32, 53],
]

function dial(ctx: Ink, r: number, angle: number, alpha: number) {
  ctx.save()
  ctx.scale(r, r)
  ctx.strokeStyle = '#d2e8ff'
  const arc = (radius: number, start: number, length: number, thickness: number, opacity: number) => {
    ctx.beginPath()
    ctx.arc(0, 0, radius, start, start + length)
    ctx.lineWidth = thickness / r
    ctx.globalAlpha = alpha * opacity
    ctx.stroke()
  }
  arc(0.8, 0, circle, 1, 0.28)
  arc(1.05, 0, circle, 1, 0.13)
  for (let i = 0; i < 72; i++) {
    const principal = i % 18 === 0
    const major = i % 6 === 0
    ctx.beginPath()
    ctx.moveTo(0, principal ? -0.84 : -0.91)
    ctx.lineTo(0, principal ? -1.11 : major ? -1.016 : -0.952)
    ctx.lineWidth = (major ? 1.4 : 1) / r
    ctx.globalAlpha = alpha * (principal ? 0.88 : major ? 0.55 : 0.36)
    ctx.stroke()
    ctx.rotate(circle / 72)
  }
  // Counter-rotating sectors make the handoff visible even on a warm start.
  for (let i = 0; i < 3; i++) {
    ctx.strokeStyle = colours[i]
    const a = (i * circle) / 3 + angle
    arc(1.05, a - 0.96, 0.96, 1.4, 0.45)
    arc(1.05, a - 0.21, 0.21, 2.4, 0.93)
    arc(0.8, (i * circle) / 3 - angle * 0.63, 0.44, 1.7, 0.78)
  }
  ctx.restore()
}

function light(ctx: Ink, [x, y]: Point, radius: number, colour: string, alpha: number) {
  if (alpha <= 0) return
  const glow = ctx.createRadialGradient(x, y, 0, x, y, radius)
  glow.addColorStop(0, colour + 'a8')
  glow.addColorStop(0.23, colour + '46')
  glow.addColorStop(1, colour + '00')
  ctx.globalAlpha = alpha
  ctx.fillStyle = glow
  ctx.fillRect(x - radius, y - radius, 2 * radius, 2 * radius)
}

function trail(ctx: Ink, path: Flight, u: number, tail: number, colour: string, alpha: number, r: number) {
  const back = clamp(u + tail)
  if (alpha <= 0 || Math.abs(u - back) < 0.002) return
  const end = point(path, u)
  const streak = ctx.createLinearGradient(...point(path, back), ...end)
  streak.addColorStop(0, colour + '00')
  streak.addColorStop(0.64, colour + '80')
  streak.addColorStop(1, colour)
  ctx.beginPath()
  for (let j = 0; j <= 24; j++) ctx.lineTo(...point(path, back + ((u - back) * j) / 24))
  ctx.strokeStyle = streak
  ctx.globalAlpha = alpha * 0.14
  ctx.lineWidth = r * 0.07
  ctx.stroke()
  ctx.globalAlpha = alpha
  ctx.lineWidth = Math.max(r * 0.019, 1.4)
  ctx.stroke()
}

export function createArt(ctx: Ink) {
  const wings = pieces.map((path) => new Path2D(path))
  return (view: OpeningView, time: number, arrival: number, exit: number) => {
    const { width: w, height: h, ratio, reduced } = view
    const r = Math.min(0.119 * h, 0.225 * w, 156)
    const scale = (r * 1.16) / 64
    const targets: Point[] = pivots.map(([x, y]) => [(x - 32) * scale, (y - 32) * scale])
    const curves: Flight[] = [
      [[0.166 * w, -0.45 * h], [0.17 * w, -0.22 * h], [-0.024 * w, -0.3 * h], targets[0]],
      [[-0.54 * w, 0.248 * h], [-0.29 * w, 0.25 * h], [-0.26 * w, -0.232 * h], targets[1]],
      [[0.54 * w, 0.19 * h], [0.32 * w, 0.25 * h], [0.239 * w, -0.227 * h], targets[2]],
    ]
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, w, h)
    ctx.translate(0.5 * w, 0.4 * h)
    ctx.lineCap = 'round'
    const appear = smooth(arrival * 1.7)
    const assembled = smooth((arrival - 0.58) / 0.42)
    const opacity = 1 - smooth((exit - 0.34) / 0.65)
    const spin = reduced ? 0 : time * 1.12 + 0.86 * (appear - 1)
    const glow = 0.68 + 0.17 * Math.cos(time * 3.2)
    const unit = reduced ? r : r * (0.75 + 0.25 * appear + 0.48 * exit ** 2)
    light(ctx, [0, 0], 2.1 * unit, '#a5c9ff', 0.3 * appear * opacity * glow)
    dial(ctx, unit, spin, appear * opacity * (reduced ? glow : 1))
    curves.forEach((path, i) => {
      const colour = colours[i]
      const progress = smooth((arrival - i * 0.044) / 0.91)
      const release = smooth((exit - (2 - i) * 0.032) / 0.93)
      // The three pieces always fly in and out.
      // Reduced motion quiets the dial and glow, keeping the same flight.
      const u = progress * (1 - release)
      const p = point(path, u)
      const brightness = smooth(arrival * 6) * (1 - smooth((exit - 0.77) / 0.23))
      ctx.strokeStyle = colour
      ctx.lineWidth = 1
      ctx.globalAlpha = (0.13 + 0.12 * glow) * opacity * appear
      ctx.beginPath()
      ctx.moveTo(...path[0])
      ctx.bezierCurveTo(...path[1], ...path[2], ...path[3])
      ctx.stroke()
      trail(ctx, path, u, exit > 0 ? 0.32 : -0.32, colour, brightness * (1 - smooth((u - 0.75) / 0.25)), r)
      light(ctx, p, r * 0.69, colour, brightness * (0.51 - 0.32 * u))
      ctx.save()
      ctx.translate(...p)
      ctx.rotate((1 - u) * [-0.6, 1.02, -1.02][i])
      ctx.scale(scale, scale)
      ctx.translate(-pivots[i][0], -pivots[i][1])
      ctx.fillStyle = u > 0.995 ? '#fcfbf5' : colour
      ctx.globalAlpha = brightness
      ctx.fill(wings[i])
      ctx.restore()
    })
    ctx.globalAlpha = assembled * (1 - smooth(exit * 2.8))
    ctx.fillStyle = '#fcfbf5'
    ctx.scale(scale, scale)
    ctx.translate(-32, -32 + 18 * (1 - assembled))
    ctx.fill(wings[3])
  }
}
