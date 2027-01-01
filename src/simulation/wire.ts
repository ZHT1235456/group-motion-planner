import type { Meeting, Phase, Sample } from './planner.ts'
import { Route } from './routes.ts'
import type { Mode, Point } from './scenes.ts'
import type { Drive } from './body.ts'

const phases: Phase[] = ['travel', 'brake', 'relay', 'hold', 'share', 'queue', 'joint', 'done', 'blocked']
const decoder = new TextDecoder('utf-8', { fatal: true })

export type Tick = {
  tick: number
  done: boolean
  checks: { decisions: number; brakeTests: number; usedReserve: number }
  closest: number
  closestTime: number
  latest: Sample[]
  updates: [number, Meeting][]
}

// The same versioned binary packets are decoded in the WebView and in the
// regression suite. No decimal rounding of state or unbounded wait times.
export function readPacket(buffer: ArrayBuffer, mode: Mode, count: number) {
  const data = new Float64Array(buffer)
  let i = 0
  const number = () => data[i++]
  const point = (): Point => ({ x: number(), y: number(), z: number() })
  if (number() !== 1 || number() !== count) throw new Error('规划器数据版本或数量不符')
  const frames = number(),
    geometry = number()
  if (
    !Number.isInteger(frames) ||
    frames < 1 ||
    frames > 8 ||
    !Number.isInteger(geometry) ||
    geometry < 0 ||
    geometry > count
  )
    throw new Error('规划器数据头不完整')
  const routes: Route[] = []
  for (let r = 0; r < geometry; r++) {
    const size = number()
    if (!Number.isInteger(size) || size < 2 || i + 3 * size > data.length) throw new Error('路线数据不完整')
    routes.push(new Route(Array.from({ length: size }, point)))
  }
  function sample(): Sample {
    const s = number(),
      w = number(),
      a = number(),
      p = point(),
      velocity = point(),
      speed = number(),
      yaw = number()
    const phase = phases[number()],
      peers = number(),
      known = number(),
      group = number(),
      depart = number(),
      barrierPeer = number(),
      barrierMargin = number()
    if (!phase) throw new Error('智能体状态无效')
    let drive: Drive
    if (mode === 'road') drive = { kind: mode, acceleration: number(), yawRate: number() }
    else if (mode === 'sea')
      drive = {
        kind: mode,
        surge: number(),
        sway: number(),
        yawRate: number(),
        force: number(),
        moment: number(),
      }
    else drive = { kind: mode, thrust: point(), jerk: point(), tilt: number(), axisRate: number() }
    return {
      s,
      w,
      a,
      p,
      velocity,
      speed,
      yaw,
      drive,
      phase,
      peers,
      known,
      group,
      depart,
      barrierPeer,
      barrierMargin,
    }
  }
  const ticks: Tick[] = []
  for (let k = 0; k < frames; k++) {
    const tick = number(),
      done = number() === 1
    const checks = { decisions: number(), brakeTests: number(), usedReserve: number() }
    const closest = number(),
      closestTime = number(),
      size = number()
    const latest = Array.from({ length: count }, sample)
    const updates: [number, Meeting][] = size
      ? JSON.parse(decoder.decode(new Uint8Array(buffer, i * 8, size)))
      : []
    i += Math.ceil(size / 8)
    for (const [, m] of updates) {
      m.barrier.release ??= NaN
      m.barrier.time ??= NaN
    }
    ticks.push({ tick, done, checks, closest, closestTime, latest, updates })
  }
  if (i !== data.length) throw new Error('规划器数据长度不匹配')
  return { routes, ticks }
}
