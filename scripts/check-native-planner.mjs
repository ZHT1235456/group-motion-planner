// Compare independently calculated Rust and TypeScript trajectories. The
// executable uses the desktop packet encoder, this script its real decoder.
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { liveSimulation, dt } from '../src/simulation/planner.ts'
import { modes, sizes, ranges, specs } from '../src/simulation/scenes.ts'
import { scenarios } from '../src/simulation/encounters.ts'
import { readPacket } from '../src/simulation/wire.ts'

const all = process.argv.includes('--all')
const wasm = process.argv.includes('--wasm')
const packets = wasm ? (await import('./engine-adapter.mjs')).packets : binaryPackets
const exe = 'src-tauri/target/release/examples/trace' + (process.platform === 'win32' ? '.exe' : '')
const fullId = process.argv.find((x) => x.startsWith('--case='))?.slice(7)
const output = process.argv.find((x) => x.startsWith('--out='))?.slice(6)
const eps = 1e-7
const runs = []
let failures = 0

function* binaryPackets(cfg) {
  const child = spawnSync(exe, [JSON.stringify(cfg)], { maxBuffer: 64 * 1024 * 1024 })
  if (child.status !== 0) throw child.error || new Error(String(child.stderr))
  const data = child.stdout
  for (let off = 0; off < data.length;) {
    const size = Number(data.readBigUInt64LE(off))
    off += 8
    const start = data.byteOffset + off
    yield readPacket(data.buffer.slice(start, start + size), cfg.mode, cfg.count)
    off += size
  }
}
function check(cfg) {
  const { mode, count } = cfg
  const ts = liveSimulation(cfg)
  const meetings = []
  const errors = {}
  const max = {
    geometry: 0,
    position: 0,
    velocity: 0,
    motion: 0,
    control: 0,
    barrier: 0,
    event: 0,
    closest: 0,
  }
  const bad = {}
  let tick = 0,
    points = 0,
    member = -1
  function mismatch(key, l, r) {
    const item = (bad[key] ??= { count: 0, tick, member, js: l, rust: r })
    item.count++
  }
  function exact(key, l, r) {
    if (l !== r) mismatch(key, l, r)
  }
  function num(group, key, l, r) {
    if (l === r || (Number.isNaN(l) && Number.isNaN(r))) return
    const d = Math.abs(l - r)
    if (d > max[group]) {
      max[group] = d
      errors[group] = [key, tick, member, l, r]
    }
    if (!(d <= eps)) mismatch(key, l, r)
  }
  function point(group, key, l, r) {
    num(group, key + '.x', l.x, r.x)
    num(group, key + '.y', l.y, r.y)
    num(group, key + '.z', l.z, r.z)
  }
  function tree(key, l, r) {
    if (l === r) return
    if (typeof l === 'number' && typeof r === 'number') {
      num('event', key, l, r)
      return
    }
    if (!l || !r || typeof l !== 'object' || typeof r !== 'object' || Array.isArray(l) !== Array.isArray(r)) {
      mismatch(key, l, r)
      return
    }
    if (Array.isArray(l)) exact(key + '.length', l.length, r.length)
    for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) tree(key + '.' + k, l[k], r[k])
  }
  for (const packet of packets(cfg)) {
    if (tick === 0) {
      exact('routes.length', ts.routes.length, packet.routes.length)
      for (member = 0; member < count; member++) {
        const a = ts.routes[member],
          b = packet.routes[member]
        exact('route.points.length', a.points.length, b.points.length)
        points += a.points.length
        for (let j = 0; j < Math.min(a.points.length, b.points.length); j++) {
          point('geometry', 'node', a.points[j], b.points[j])
          num('geometry', 'offset', a.offsets[j], b.offsets[j])
        }
        num('geometry', 'route.length', a.length, b.length)
      }
    } else exact('repeated routes', 0, packet.routes.length)
    for (const f of packet.ticks) {
      if (tick) ts.step()
      member = -1
      exact('tick', tick, f.tick)
      exact('time', ts.time, f.tick * dt)
      exact('done', ts.done, f.done)
      exact('decisions', ts.checks.decisions, f.checks.decisions)
      exact('brakeTests', ts.checks.brakeTests, f.checks.brakeTests)
      exact('usedReserve', ts.checks.usedReserve, f.checks.usedReserve)
      num('closest', 'closest', ts.closest, f.closest)
      exact('closestTime', ts.closestTime, f.closestTime)
      for (const [i, m] of f.updates) meetings[i] = m
      exact('meeting count', ts.meetings.length, meetings.length)
      if (f.updates.length) tree('meetings', ts.meetings, meetings)
      for (let j = 0; j < meetings.length; j++) {
        exact('acknowledgedAt', ts.meetings[j]?.acknowledgedAt, meetings[j]?.acknowledgedAt)
        exact('plannedAt', ts.meetings[j]?.plannedAt, meetings[j]?.plannedAt)
        exact('stoppedOnly', ts.meetings[j]?.stoppedOnly, meetings[j]?.stoppedOnly)
      }
      for (member = 0; member < count; member++) {
        const a = ts.latest[member],
          b = f.latest[member]
        exact('phase', a.phase, b.phase)
        exact('peers', a.peers, b.peers)
        exact('group', a.group, b.group)
        exact('known', a.known, b.known)
        exact('depart', a.depart, b.depart)
        exact('barrierPeer', a.barrierPeer, b.barrierPeer)
        num('barrier', 'barrierMargin', a.barrierMargin, b.barrierMargin)
        point('position', 'p', a.p, b.p)
        point('velocity', 'velocity', a.velocity, b.velocity)
        for (const k of ['s', 'w', 'a', 'speed', 'yaw']) num('motion', k, a[k], b[k])
        exact('kind', a.drive.kind, b.drive.kind)
        if (mode === 'forest') {
          point('control', 'thrust', a.drive.thrust, b.drive.thrust)
          point('control', 'jerk', a.drive.jerk, b.drive.jerk)
          num('control', 'tilt', a.drive.tilt, b.drive.tilt)
          num('control', 'axisRate', a.drive.axisRate, b.drive.axisRate)
        } else if (mode === 'road') {
          num('control', 'acceleration', a.drive.acceleration, b.drive.acceleration)
          num('control', 'yawRate', a.drive.yawRate, b.drive.yawRate)
        } else {
          for (const k of ['surge', 'sway', 'yawRate', 'force', 'moment'])
            num('control', k, a.drive[k], b.drive[k])
        }
      }
      tick++
    }
  }
  tree('meetings', ts.meetings, meetings)
  exact('finished', true, ts.done)
  const arrived = ts.latest.filter((q) => q.phase === 'done').length
  exact('arrived', count, arrived)
  const margin = ts.closest - 2 * specs[mode].radius
  if (!(margin > 0)) mismatch('surface clearance', 0, margin)
  return {
    cfg,
    ticks: tick,
    points,
    arrived,
    margin,
    checks: ts.checks,
    groups: meetings.length,
    entries: meetings.filter((m) => m.trigger === 'entry').length,
    superseded: meetings.filter((m) => m.acknowledgedAt === null && !m.stoppedOnly).length,
    maxHops: Math.max(0, ...meetings.map((m) => m.hops)),
    max,
    bad,
    ...(Object.keys(bad).length ? { errors } : {}),
  }
}

for (const mode of modes)
  for (const scenario of scenarios) {
    for (const count of all || fullId ? sizes : [20])
      for (const range of all || fullId ? ranges : [18]) {
        const cfg = { mode, scenario, count, range }
        const id = [mode, scenario, count, range].join('-')
        if (fullId && fullId !== id) continue
        try {
          const row = check(cfg)
          runs.push(row)
          if (Object.keys(row.bad).length) {
            failures++
            console.error(id, JSON.stringify(row.bad).slice(0, 2000))
          } else if (!all) console.log(id, JSON.stringify(row))
        } catch (e) {
          failures++
          runs.push({ cfg, error: String(e) })
          console.error(id, String(e))
        }
      }
    if (all) console.log(mode, scenario, runs.length, 'cases', failures, 'failures')
  }
if (!runs.length) throw new Error('No matching case')
const good = runs.filter((x) => !x.error)
const sum = (fn) => good.reduce((s, r) => s + fn(r), 0)
const summary = {
  target: wasm ? 'desktop-wasm' : 'native',
  cases: runs.length,
  failures,
  eps,
  ticks: sum((r) => r.ticks),
  samples: sum((r) => r.ticks * r.cfg.count),
  arrived: sum((r) => r.arrived),
  groups: sum((r) => r.groups),
  entries: sum((r) => r.entries),
  superseded: sum((r) => r.superseded),
  hops: Math.max(...good.map((x) => x.maxHops)),
  max: Object.fromEntries(
    Object.keys(good[0]?.max || {}).map((k) => [k, Math.max(...good.map((r) => r.max[k]))]),
  ),
}
if (output) writeFileSync(output, JSON.stringify({ summary, runs }, null, 2) + '\n')
console.log(JSON.stringify(summary))
if (failures) process.exitCode = 1
