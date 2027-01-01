import { limits } from '../src/simulation/motion.ts'
import { curveFor } from '../src/simulation/curve.ts'
import { braking } from '../src/simulation/profiles.ts'
import { audit } from './audit.mjs'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { simulate, dt, separation } from '../src/simulation/planner.ts'
import {
  scenarios,
  avenues,
  longitudinal,
  outerRoad,
  transverse,
  chainObstacles,
  channelTower,
  channelBuoys,
  channelIslets,
} from '../src/simulation/encounters.ts'
import {
  modes,
  sizes,
  maxAgents,
  ranges,
  dist2,
  mix,
  motionLimits,
  junctionOffset,
  obstacles,
  buoys,
  islets,
  lightRock,
} from '../src/simulation/scenes.ts'
import { distanceToSegment } from '../src/simulation/routes.ts'

const out = process.argv[2] ?? '.qa/study'
mkdirSync(out, { recursive: true })
const csv = (name, records) => {
  const columns = Object.keys(records[0])
  const lines = records.map((row) =>
    columns.map((c) => (typeof row[c] === 'number' ? +row[c].toFixed(9) : row[c])).join(','),
  )
  writeFileSync(join(out, name + '.csv'), [columns.join(','), ...lines].join('\n') + '\n')
}
const list = (mask) => Array.from({ length: maxAgents }, (_, i) => i + 1).filter((i) => mask & (1 << (i - 1)))
const rows = [],
  events = [],
  examples = {}
function staticCheck(cfg, spec) {
  const { mode, scenario } = cfg
  const chain = scenario === 'chain'
  if (mode !== 'road') {
    const map = chain ? chainObstacles(mode) : obstacles(mode)
    const solids =
      mode !== 'sea'
        ? map
        : chain
          ? [...map, channelTower, ...channelIslets, ...channelBuoys]
          : [...map, lightRock, ...islets, ...buoys]
    return (a, b) =>
      solids.reduce((g, o) => Math.min(g, distanceToSegment(a, b, o) - o.r - spec.radius), Infinity)
  }
  const sites = avenues
  const slope = chain
    ? Math.max(1.56 * 0.125, 1.05 * 0.113)
    : Math.max(2.15 * 0.13 + 0.058, 2.65 * 0.112 + 0.072)
  const lip = Math.sqrt(1 + slope * slope)
  // q is Lipschitz, and q>=4.82 on the complementary road set.
  const margin = ({ x, z }) => {
    const q = chain
      ? Math.min(
          Math.abs(z - longitudinal(x)),
          Math.abs(Math.abs(z) - outerRoad),
          ...sites.map((c) => Math.abs(x - c - transverse(z))),
        )
      : junctionOffset(x, z)
    return (4.82 - q) / lip - spec.radius
  }
  return (a, b) => {
    // On each subsegment, the closest gridpoint is at most 1/1000 m away.
    const length = Math.sqrt(dist2(a, b)),
      n = Math.max(1, Math.ceil(length / 0.002))
    let gap = Math.min(margin(a), margin(b))
    for (let i = 1; i < n; i++) gap = Math.min(gap, margin(mix(a, b, i / n)))
    return gap - length / (2 * n)
  }
}

for (const scenario of scenarios)
  for (const mode of modes)
    for (const count of sizes)
      for (const range of ranges) {
        const cfg = { scenario, mode, count, range },
          run = simulate(cfg),
          spec = motionLimits(mode, range)
        const { bound: groundSpeed } = limits(mode, spec)
        const check = staticCheck(cfg, spec)
        const pairs = { far: 0, covered: 0, other: 0 }
        let lower = Infinity,
          geom = Infinity,
          chord = Infinity,
          minimum = Infinity
        const live = new Array(count).fill(null)
        let next = 0
        for (const r of run.routes)
          for (let i = 1; i < r.points.length; i++) geom = Math.min(geom, check(r.points[i - 1], r.points[i]))
        for (let k = 0; k < run.frames.length; k++) {
          const t = k * dt
          while (next < run.meetings.length && run.meetings[next].time <= t + 1e-9) {
            const m = run.meetings[next++]
            for (const i of m.members) live[i] = m
          }
          if (!k) continue
          const frame = run.frames[k],
            before = run.frames[k - 1]
          for (let i = 0; i < count; i++) {
            const a = before[i].p,
              b = frame[i].p
            chord = Math.min(chord, check(a, b))
            for (let j = 0; j < i; j++) {
              const c = before[j].p,
                d = frame[j].p
              const g = separation(a, b, c, d) - 2 * spec.radius
              minimum = Math.min(g, minimum)
              const bound =
                Math.min(Math.sqrt(dist2(a, c)), Math.sqrt(dist2(b, d))) - 2 * spec.radius - groundSpeed * dt
              lower = Math.min(lower, bound)
              if (!(frame[i].peers & (1 << j))) pairs.far++
              else if (live[i] && live[i] === live[j] && live[i].stop <= (k - 1) * dt) {
                const min2 = (2 * spec.radius + 0.13) ** 2 - (groundSpeed * dt) ** 2
                assert.ok((g + 2 * spec.radius) ** 2 >= min2 - 1e-7)
                pairs.covered++
              } else pairs.other++
            }
          }
        }
        assert.equal(
          pairs.far + pairs.covered + pairs.other,
          ((run.frames.length - 1) * count * (count - 1)) / 2,
        )
        assert.ok(Math.abs(minimum + 2 * spec.radius - run.closest) < 1e-9)
        if (!(geom > 0 && chord > 0 && lower > 0))
          console.log('Margin requires review', cfg, geom, chord, lower)
        let replaced = 0,
          queuedRevision = 0
        const records = run.meetings.map((m, index) => {
          const f = run.frames[Math.round(m.time / dt)]
          const change = run.meetings.find(
            (n) =>
              n.time > m.time &&
              m.members.some((id, j) => n.members.includes(id) && n.time < (m.departures[j] ?? Infinity)),
          )
          if (change) replaced++
          if (change && change.time >= m.commit) queuedRevision++
          events.push({
            ...cfg,
            round: index + 1,
            trigger: m.trigger,
            time_s: m.time,
            all_stopped_s: m.stop,
            commit_s: m.commit,
            members: m.members.map((id) => id + 1).join('|'),
            candidates: m.candidates.map((id) => id + 1).join('|'),
            warning: m.warning.map((id) => id + 1).join('|'),
            omitted: m.candidates.length - m.members.length,
            confirmed_wait_s: m.acknowledgedAt === null ? '' : m.commit - m.acknowledgedAt,
            departures_s: m.departures.map((t) => t.toFixed(6)).join('|'),
            prior_rounds: m.previous.join('|'),
            brake_fractions: m.braking.join('|'),
            brake_gap_m: m.brakeGap,
            hocbf_order: m.barrier.order,
            brake_certificate_m: m.barrier.brake,
            release_certificate_m: m.acknowledgedAt === null ? '' : m.barrier.release,
            latest_notice_s: Math.max(...m.notice),
            notice_lag_s: Math.max(...m.notice) - m.time,
            notice_times_s: m.notice.map((t) => t.toFixed(2)).join('|'),
            // Keep the actual grid sample separate from a rounded stop
            // time (which may print as exactly the preceding grid point).
            state_sample_s: m.receivedAt === null ? '' : (Math.round(m.receivedAt / dt) - m.hops) * dt,
            state_hops: m.hops,
            received_s: m.receivedAt ?? '',
            replanned_s: m.plannedAt ?? '',
            confirmed_s: m.acknowledgedAt ?? '',
            stop_exclusions: m.barrier.stopRejected,
            tightest_pair: m.barrier.pair.map((id) => id + 1).join('|'),
            tightest_step_s: m.acknowledgedAt === null ? '' : m.barrier.time,
            screened_offsets: m.barrier.tested,
            rejected_offsets: m.barrier.rejected,
            fine_clearance: Number(m.barrier.refined),
            replaced_at_s: change?.time ?? '',
            agent1_direct: list(f[0].peers).join('|'),
            agent1_memory: list(f[0].known).join('|'),
          })
          return {
            time: m.time,
            trigger: m.trigger,
            stop: m.stop,
            commit: m.commit,
            notice: m.notice,
            stateHops: m.hops,
            receivedAt: m.receivedAt,
            plannedAt: m.plannedAt,
            acknowledgedAt: m.acknowledgedAt,
            departures: m.departures,
            members: m.members.map((i) => i + 1),
            barrier: { ...m.barrier, pair: m.barrier.pair.map((i) => i + 1) },
            change: change?.time,
            snapshot: f.map((q) => ({
              p: q.p,
              s: q.s,
              speed: q.speed,
              direct: list(q.peers),
              known: list(q.known),
            })),
          }
        })
        rows.push({
          ...cfg,
          ...audit(run),
          frames: run.frames.length,
          arrival_s: run.duration,
          groups: records.length,
          replaced,
          replaced_after_commit: queuedRevision,
          memberships: records.reduce((sum, m) => sum + m.members.length, 0),
          candidate_memberships: run.meetings.reduce((sum, m) => sum + m.candidates.length, 0),
          confirmed_memberships: run.meetings.reduce(
            (sum, m) => sum + (m.acknowledgedAt === null ? 0 : m.members.length),
            0,
          ),
          largest: Math.max(0, ...records.map((m) => m.members.length)),
          min_gap_m: minimum,
          min_certificate_m: run.frames.reduce(
            (v, f) => Math.min(v, ...f.map((q) => q.barrierMargin)),
            Infinity,
          ),
          rejected_offsets: run.meetings.reduce((s, m) => s + m.barrier.rejected, 0),
          stop_exclusions: run.meetings.reduce((s, m) => s + m.barrier.stopRejected, 0),
          early_entries: run.meetings.filter((m) => m.trigger === 'entry').length,
          max_notice_lag_s: Math.max(...run.meetings.map((m) => Math.max(...m.notice) - m.time)),
          max_state_hops: Math.max(...run.meetings.map((m) => m.hops)),
          continuous_lower_bound_m: lower,
          static_path_m: geom,
          static_chord_m: chord,
          ...pairs,
        })
        if (scenario === 'chain' && count === 6 && range === 18) {
          examples[mode] = { records, time: run.duration }
          if (mode === 'road') {
            const f = run.frames[Math.round(records[2].time / dt)]
            const series = run.frames.map((a, k) => ({
              time_s: k * dt,
              speed: a[0].speed,
              distance_m: a[0].s,
              known: list(a[0].known).length,
              phase: a[0].phase,
            }))
            csv('road', series)
            const dist = Array.from({ length: 34 }, (_, k) => {
              const positions = f.map((q, i) => {
                const profile = braking(q, spec, false)
                return curveFor(mode, run.routes[i])(profile.at(dt * k).s).p
              })
              return {
                after_trigger_s: k * dt,
                d14_m: Math.sqrt(dist2(positions[0], positions[3])),
                d16_m: Math.sqrt(dist2(positions[0], positions[5])),
              }
            })
            csv('braking', dist)
          }
        }
        if (scenario === 'chain' && mode === 'sea' && count === 20 && range === 18)
          examples.regroup = {
            cfg,
            records,
            time: run.duration,
            arrivals: run.routes.map(
              (r, i) =>
                run.frames.findIndex((f) => f[i].speed === 0 && Math.abs(f[i].s - r.length) < 1e-8) * dt,
            ),
          }
      }
csv('cases', rows)
csv('meetings', events)
writeFileSync(join(out, 'examples.json'), JSON.stringify(examples, null, 2) + '\n')
for (const row of rows) {
  assert.equal(row.groups, row.replaced_before_stop + row.started_negotiations)
  assert.equal(row.started_negotiations, row.rounds + row.interrupted_negotiations)
  assert.equal(
    row.replaced,
    row.interrupted_negotiations + row.replaced_before_stop + row.replaced_after_commit,
  )
}
const sum = (k) => rows.reduce((s, r) => s + r[k], 0)
const min = (k) => Math.min(...rows.map((r) => r[k]))
console.log({
  cases: rows.length,
  groups: sum('groups'),
  superseded: sum('replaced'),
  interrupted: sum('interrupted_negotiations'),
  completed: sum('rounds'),
  afterCommit: sum('replaced_after_commit'),
  screened: events.reduce((s, e) => s + e.screened_offsets, 0),
  rejected: sum('rejected_offsets'),
  certificate: min('min_certificate_m'),
  memberships: sum('memberships'),
  frames: sum('frames'),
  far: sum('far'),
  covered: sum('covered'),
  other: sum('other'),
  minGap: min('min_gap_m'),
  lower: min('continuous_lower_bound_m'),
  geom: min('static_path_m'),
  chord: min('static_chord_m'),
})
assert.ok(min('static_path_m') > 0 && min('static_chord_m') > 0 && min('continuous_lower_bound_m') > 0)
assert.ok(
  min('min_certificate_m') >= 1e-7 &&
    events.every(
      (e) =>
        e.brake_certificate_m >= 1e-7 &&
        (e.confirmed_s === ''
          ? e.replaced_at_s !== '' && e.departures_s === ''
          : e.release_certificate_m >= 1e-7),
    ),
)
