import { audit, participation } from './audit.mjs'
import {
  scenarios,
  siteFor,
  avenues,
  centers,
  longitudinal,
  outerRoad,
  transverse,
  chainObstacles,
  channelTower,
  channelBuoys,
  channelIslets,
} from '../src/simulation/encounters.ts'
import assert from 'node:assert/strict'
import {
  modes,
  sizes,
  motionLimits,
  ranges,
  obstacles,
  dist2,
  buoys,
  lightRock,
  islets,
  junctionOffset,
} from '../src/simulation/scenes.ts'
import {
  dt,
  decisionPeriod,
  liveSimulation,
  simulate,
  sample,
  separation,
} from '../src/simulation/planner.ts'
import { distanceToSegment } from '../src/simulation/routes.ts'
import { limits } from '../src/simulation/motion.ts'
import { insideEnvelope } from '../src/simulation/constraints.ts'
import { reserve, tolerance } from '../src/simulation/barrier.ts'

// A per-group size bound misses this counterexample. Both small groups
// negotiate simultaneously, including a short overlap between two ticks.
const overlap = participation([
  { time: 0.1, stop: 1.01, commit: 1.04, members: [0, 1] },
  { time: 0.2, stop: 1.03, commit: 2, members: [2, 3] },
])
assert.equal(Math.max(...overlap.boundaries.map((q) => q.sharing)), 4)
assert.equal(overlap.sizesAt(1.04).sharing, 2)
const replaced = participation([
  { time: 0.1, stop: 1.01, commit: 2, members: [0, 1] },
  { time: 0.2, stop: 1.2, commit: 3, members: [0, 1, 2] },
])
assert.equal(replaced.sizesAt(1.1).sharing, 0)
assert.equal(replaced.sizesAt(1.2).sharing, 3)
let launches = 0,
  rounds = 0,
  smallestOutside = Infinity
let tests = 0,
  steps = 0,
  checks = 0,
  groups = 0
for (const scenario of scenarios)
  for (const mode of modes)
    for (const count of sizes)
      for (const range of ranges) {
        const cfg = { mode, count, range, scenario },
          r = simulate(cfg),
          spec = motionLimits(mode, range)
        const ctx = limits(mode, spec)
        const metrics = audit(r)
        launches += metrics.start_moving
        rounds += metrics.rounds
        smallestOutside = Math.min(smallestOutside, metrics.min_outside_moving)
        const chain = scenario === 'chain'
        const map = chain
          ? mode === 'sea'
            ? [...chainObstacles(mode), ...channelBuoys, ...channelIslets, channelTower]
            : chainObstacles(mode)
          : mode === 'sea'
            ? [...obstacles(mode), ...buoys, ...islets, lightRock]
            : obstacles(mode)
        let clearance = Infinity,
          margin = Infinity
        assert.ok(r.duration > 0 && r.duration < 90)
        assert.equal(r.frames[0].length, count)
        const end = sample(r, r.duration)
        if (chain) {
          const series = r.meetings.filter(
            (e) =>
              e.members.includes(0) &&
              !r.meetings.some((n) => n.time > e.time && n.time < e.commit && n.members.includes(0)),
          )
          assert.ok(series.length >= 3)
          let lastKnown = 0,
            lastTravel = -Infinity,
            finish = 0
          const contacts = new Set([0])
          // Test distinct physical encounters on a single, continuously moving
          // route. Multiple updates to one agreement do not pass this test.
          let crossings = 0
          for (const [j, m] of series.entries()) {
            const at = r.frames[Math.round(m.time / dt)][0]
            assert.ok(m.time >= finish && at.s - lastTravel > 10, 'encounters must be separated')
            assert.ok(
              m.members.some((i) => !contacts.has(i)),
              'no new member',
            )
            assert.equal(at.known & lastKnown, lastKnown)
            assert.equal(
              at.group,
              m.members.reduce((bits, i) => bits | (1 << i), 0),
            )
            assert.ok(m.members.some((i) => siteFor(i) === j))
            assert.ok(Math.abs(m.conflict.x - centers(mode)[j]) < 6, 'wrong conflict region')
            // A warning can precede entry by a decision tick. Require the
            // *actual* first post-warning interval and the parked negotiation
            // to be in this crossing, not just its predicted conflict point.
            const reach = mode === 'forest' ? 16 : 22
            for (const t of [m.time + decisionPeriod, m.stop, m.plannedAt])
              assert.ok(Math.abs(sample(r, t)[0].p.x - centers(mode)[j]) <= reach)
            assert.ok(
              r.frames.some(
                (f, k) => k * dt > m.stop && k * dt < m.commit && f[0].phase === 'share' && f[0].speed === 0,
              ),
            )
            if (j)
              assert.ok(
                r.frames.some(
                  (f, k) => k * dt > finish && k * dt < m.time && f[0].speed > 0.5 && !f[0].group,
                ),
                'no break between groups',
              )
            m.members.forEach((i) => contacts.add(i))
            lastKnown = at.known
            lastTravel = at.s
            finish = Math.max(...m.departures)
            crossings++
          }
          assert.equal(crossings, 3)
        }
        for (const event of r.meetings) {
          const group = event.members
          const certificate = event.barrier
          assert.ok(group.every((id) => event.candidates.includes(id)))
          assert.ok(event.warning.some((id) => group.includes(id)))
          assert.equal(certificate.order, mode === 'forest' ? 3 : 2)
          assert.ok(certificate.brake >= tolerance)
          const next = r.meetings.find(
            (e) => e.time > event.time && e.time < event.commit && e.members.some((i) => group.includes(i)),
          )
          const from = Math.round(event.time / dt),
            to = Math.ceil((next?.time ?? event.commit) / dt - 1e-7)
          assert.ok(!event.stoppedOnly)
          if (event.acknowledgedAt === null) {
            assert.ok(next, 'uncommitted group without replacement')
            assert.equal(event.departures.length, 0)
            assert.equal(certificate.tested, 0)
          } else {
            assert.equal(event.departures.length, group.length)
            assert.ok(certificate.release >= tolerance)
            assert.ok(
              certificate.pair.length === 2 &&
                certificate.pair.every((i) => group.includes(i)) &&
                certificate.pair[0] !== certificate.pair[1],
            )
            assert.ok(certificate.rejected >= 0 && certificate.rejected < certificate.tested)
            assert.ok(event.hops >= 1 && event.hops < group.length)
            let snapshotTick = from
            while (snapshotTick * dt < event.stop) snapshotTick++
            const stationary = r.frames[snapshotTick]
            assert.ok(group.every((i) => stationary[i].phase === 'share' && stationary[i].speed === 0))
            assert.equal(event.receivedAt, (snapshotTick + event.hops) * dt)
            assert.equal(event.plannedAt, event.receivedAt)
            assert.equal(event.acknowledgedAt, (snapshotTick + 2 * event.hops) * dt)
            assert.ok(event.commit > event.acknowledgedAt)
            assert.ok(event.commit - event.acknowledgedAt <= decisionPeriod + 1e-9)
            assert.equal(Math.round(event.commit / dt) % 2, 0)
            assert.equal(Math.min(...event.departures), event.commit)
            for (const [j, id] of group.entries()) {
              const actual = r.frames[Math.round(event.plannedAt / dt)][id]
              assert.ok(actual.speed === 0 && dist2(actual.p, event.stops[j].p) < 1e-12)
              assert.ok(event.notice[j] >= event.time && event.stopTimes[j] >= event.notice[j] - 1e-9)
            }
          }
          const mask = group.reduce((bits, i) => bits | (1 << i), 0)
          event.formation.forEach((p, j) => {
            const q = r.frames[from][group[j]]
            assert.deepEqual(p, { x: q.p.x, z: q.p.z, peers: q.peers & mask })
          })
          const edges = r.frames[from].map(() => mask)
          assert.ok(event.departures.every((t) => t >= event.commit))
          assert.ok(!next || group.every((i) => next.members.includes(i)))
          for (let k = from; k <= to; k++)
            for (const id of group) {
              const a = r.frames[k][id]
              edges[id] &= a.peers
              if (event.receivedAt !== null && k * dt >= event.receivedAt) assert.equal(a.known & mask, mask)
              if (k * dt >= event.stop && k * dt < event.commit) assert.equal(a.speed, 0)
            }
          // A spanning tree that survives at both ends of every interpolated
          // segment also survives in between, by convexity of Euclidean distance.
          const reached = new Set([group[0]])
          for (const i of reached) for (const j of group) if (edges[i] & (1 << j)) reached.add(j)
          assert.equal(reached.size, group.length, 'Missing stable relay')
          groups++
        }
        for (let i = 0; i < count; i++) {
          assert.equal(end[i].phase, 'done')
          assert.equal(end[i].speed, 0)
          assert.ok(dist2(end[i].p, r.routes[i].points.at(-1)) < 1e-9)
        }
        for (let k = 0; k < r.frames.length; k++) {
          steps++
          const frame = r.frames[k],
            prev = r.frames[Math.max(0, k - 1)]
          for (let i = 0; i < count; i++) {
            const a = prev[i],
              b = frame[i]
            assert.ok(b.speed >= -1e-9 && b.speed < ctx.bound + 1e-5)
            assert.ok(b.w >= -1e-9 && b.w < spec.topSpeed + 1e-5)
            assert.ok(Math.abs(b.w - a.w) < spec.accel * dt + 1e-5)
            assert.ok(insideEnvelope(b, ctx))
            assert.ok(Math.abs(b.speed - Math.hypot(b.velocity.x, b.velocity.y, b.velocity.z)) < 1e-8)
            assert.ok(a.s <= b.s + 1e-8)
            assert.ok(dist2(a.p, b.p) < (dt * ctx.bound + 1e-5) ** 2)
            assert.equal(a.known | b.known, b.known)
            assert.ok((b.known & b.peers) === b.peers)
            let expected = (1 << i) | a.known | b.peers
            if (k === 0) expected = (1 << i) | b.peers
            else for (let j = 0; j < count; j++) if (a.peers & b.peers & (1 << j)) expected |= prev[j].known
            assert.equal(b.known, expected, 'information crossed more than one edge in a tick')
            assert.ok(b.phase !== 'share' || b.speed < 1e-7)
            if (mode === 'forest') assert.ok(b.p.y >= 2.2 && b.p.y <= 7)
            if (mode === 'road') {
              const { x, z } = b.p
              const curb = chain
                ? Math.min(
                    Math.abs(z - longitudinal(x)),
                    Math.abs(Math.abs(z) - outerRoad),
                    ...avenues.map((c) => Math.abs(x - c - transverse(z))),
                  )
                : junctionOffset(x, z)
              const edge = 4.82 - curb - spec.radius
              margin = Math.min(margin, edge)
              assert.ok(edge > 0)
            }
            for (const o of map) {
              const d = distanceToSegment(a.p, b.p, o) - o.r - spec.radius
              margin = Math.min(margin, d)
              assert.ok(d > 0, 'Obstacle intrusion: ' + [mode, i, k, d])
            }
            for (let j = 0; j < i; j++) {
              const c = prev[j],
                d = frame[j]
              const gap = separation(a.p, b.p, c.p, d.p) - spec.radius * 2
              clearance = Math.min(gap, clearance)
              assert.ok(gap >= reserve, 'physical chord below reserved clearance')
              assert.equal(Boolean(b.peers & (1 << j)), dist2(b.p, d.p) <= range * range)
              checks++
            }
          }
        }
        assert.ok(Math.abs(clearance + 2 * spec.radius - r.closest) < 1e-6)
        const sim = liveSimulation(cfg)
        assert.equal(sim.time, 0)
        assert.ok(!('frames' in sim))
        assert.ok(sim.meetings.every((m) => m.time === 0))
        for (let frame = 0; frame <= Math.ceil(r.duration / 0.037); frame++) {
          const t = frame * 0.037
          const current = sim.advance(t),
            reference = sample(r, t)
          assert.ok(sim.time < t + dt + 1e-9 && sim.meetings.every((m) => m.time <= sim.time))
          for (let i = 0; i < count; i++) {
            assert.ok(dist2(current[i].p, reference[i].p) < 1e-14)
            assert.equal(current[i].phase, reference[i].phase)
            assert.equal(current[i].known, reference[i].known)
          }
        }
        assert.ok(sim.done)
        assert.deepEqual(sim.meetings, r.meetings)
        assert.equal(sim.time, r.duration)
        assert.deepEqual(sim.advance(120), end)
        console.log(
          scenario,
          mode,
          count,
          range + 'm',
          r.duration.toFixed(2) + 's',
          'groups',
          r.meetings.length,
          'agent margin',
          clearance.toFixed(3),
          'obstacle margin',
          Number.isFinite(margin) ? margin.toFixed(3) : 'n/a',
        )
        tests++
      }
console.log('PASS simultaneous starts, local negotiations only', { launches, rounds, smallestOutside })
console.log(
  'PASS',
  tests,
  'configurations,',
  groups,
  'stable groups,',
  steps,
  'frames,',
  checks,
  'continuous pair checks',
)
