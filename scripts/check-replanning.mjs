// Replay neither a group list nor a schedule. Vary only the starting
// location of the incoming vehicle and observe live proposals/commits.
import assert from 'node:assert/strict'
import { liveSimulation, dt, decisionPeriod } from '../src/simulation/planner.ts'
import { V, motionLimits } from '../src/simulation/scenes.ts'
import { Route } from '../src/simulation/routes.ts'
import { initial, bodyAt, limits, resume, spliceError } from '../src/simulation/motion.ts'
import { barriers, tolerance } from '../src/simulation/barrier.ts'
import { chooseStops, measureStops, projectStop, stopPair } from '../src/simulation/stops.ts'
import { hopsFrom, spread } from '../src/simulation/radio.ts'

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + ' vs ' + b)
const chain = [3, 7, 14, 12]
const ids = [0, 1, 2, 3]
const packets = [1, 2, 4, 8]
assert.deepEqual(hopsFrom(ids, chain, [0]), [0, 1, 2, 3])
assert.deepEqual(hopsFrom(ids, chain, [0, 3]), [0, 1, 1, 0])
assert.equal(hopsFrom(ids, [3, 3, 12, 12], [0]), undefined)
const one = spread(ids, chain, packets)
assert.deepEqual(one, [3, 7, 14, 12])
assert.deepEqual(spread(ids.toReversed(), chain, packets), one)
const two = spread(ids, chain, one)
assert.deepEqual(two, [7, 15, 15, 14])
assert.deepEqual(spread(ids, chain, two), [15, 15, 15, 15])
assert.deepEqual(spread(ids, [3, 3, 12, 12], one), [7, 7, 14, 14])
assert.deepEqual(packets, [1, 2, 4, 8])
console.log('PASS one immutable relay layer per tick, simultaneous seeds and disconnected graph')

const ctx = limits('road', motionLimits('road', 14))
// Both independent full-strength brakes collide. A joint response with
// different decelerations retains a positive whole-step certificate.
const trial = new Route([V(0, 0), V(100, 0)])
const distances = [0.9, 2].map((t) => bodyAt(initial(trial, ctx), t).p.x)
const paths = distances.map((d, i) => new Route([V(-d - i * 5.04, 0), V(100 - d - i * 5.04, 0)]))
const motions = paths.map((r) => initial(r, ctx))
motions[0] = resume(motions[0].brake, 0, 1.1, motions[0].go, null)
const full = motions.map((m, i) => projectStop(m, 2, paths[i], ctx, 0, 1))
const best = chooseStops([0, 1], motions, paths, 2, ctx, [0, 0], undefined, 14).stops
assert.equal(stopPair(...full, barriers.road), false)
assert.ok(measureStops(full, ctx).gap < -0.35)
assert.deepEqual(
  best.map((h) => h.fraction),
  [0.5, 1],
)
assert.ok(measureStops(best, ctx).gap > 0.33)
assert.ok(measureStops(best, ctx).minimum > 0.14)
console.log('PASS independent maximum braking collides, joint braking succeeds')

function makeTrial(distance) {
  const routes = [
    [-92, 2.55, 67, 2.55],
    [2.55, 97, 2.55, -68],
    [-99, 2.55, 53, 2.55],
    [-2, -distance, -2, 60],
    [-99, 180, 85, 180],
  ].map(([x, z, X, Z]) => new Route([V(x, z), V(X, Z)]))
  return liveSimulation({ mode: 'road', count: 5, range: 14 }, routes)
}
function noRelease(m) {
  assert.equal(m.acknowledgedAt, null)
  assert.deepEqual(m.departures, [])
  assert.equal(m.barrier.tested, 0)
  assert.equal(m.barrier.pair.length, 0)
  assert.ok(Number.isNaN(m.barrier.release))
}
const sim = makeTrial(103)
sim.advance(28.5)
noRelease(sim.meetings[0])
assert.deepEqual(
  sim.latest.map((q) => q.phase),
  ['brake', 'brake', 'relay', 'travel', 'travel'],
)
sim.advance(30.1)
noRelease(sim.meetings[0])
sim.step()
const first = sim.meetings[0]
near(first.plannedAt, 30.05)
near(first.acknowledgedAt, 30.15)
assert.equal(first.hops, 2)
sim.advance(30.8)
assert.equal(sim.latest[3].peers, 0)
sim.step()
const contact = sim.time
near(contact, 30.85)
assert.equal(sim.latest[3].peers, 1)
assert.equal(sim.latest[3].known, 9)
assert.equal(sim.latest[2].known, 7)
assert.equal(sim.meetings.length, 1)
const stationary = sim.latest.slice(0, 3)
assert.ok(stationary.every((q) => q.speed === 0 && q.phase === 'share'))
sim.step()
const pending = sim.meetings[1]
near(pending.time, 30.9)
assert.ok(pending.time - contact <= decisionPeriod)
assert.ok(pending.time < first.commit)
assert.equal(pending.trigger, 'entry')
assert.deepEqual(pending.previous, [1, 1, 1, 0])
assert.deepEqual(pending.members, ids)
assert.deepEqual(
  pending.notice.map((t) => Math.round((t - pending.time) / dt)),
  [0, 1, 1, 0],
)
assert.equal(sim.latest[3].known, 15)
assert.ok(sim.latest[3].speed > 3 && sim.latest[3].a < 0)
assert.ok(sim.latest.slice(0, 4).every((q) => q.depart === Infinity))
while (sim.time < 32.5 - 1e-9) {
  noRelease(sim.meetings[1])
  const f = sim.latest
  assert.ok(stationary.every((a, i) => spliceError(a, f[i]) < 1e-9 && f[i].speed === 0))
  assert.ok(f[4].phase === 'travel' && f[4].speed > 3 && !f[4].group)
  if (sim.time >= pending.stop) assert.ok(f.slice(0, 4).every((q) => q.phase === 'share' && q.speed === 0))
  sim.step()
}
const current = sim.meetings[1]
near(current.stop, 32.25496865297681)
near(current.receivedAt, 32.4)
near(current.plannedAt, current.receivedAt)
near(current.acknowledgedAt, 32.5)
near(current.acknowledgedAt - current.plannedAt, current.hops * dt)
assert.ok(current.stops.every((q, i) => spliceError(q, sim.latest[i]) < 1e-9))
assert.ok(current.departures.every((t) => t >= current.commit))
assert.ok(current.barrier.release >= tolerance)
assert.ok(current.commit > Math.max(...first.departures))
sim.advance(34.15)
assert.ok(sim.latest.slice(0, 4).every((q) => q.speed === 0))
while (!sim.done) sim.step()
near(sim.time, 63.35)
near(sim.closest - 4.24, 0.31)
assert.ok(sim.latest.every((q) => q.phase === 'done'))
console.log('PASS arrival after old confirmation, stale departures revoked, unrelated traffic unaffected')

// Enter just before all members stop, while exchanging states, while
// acknowledging a new plan, and during actual execution of an old one.
for (const [distance, time] of [
  [100, 29.9],
  [100.2, 30],
  [100.51, 30.1],
  [108.5, 32.7],
]) {
  const live = makeTrial(distance)
  live.advance(time)
  const [old, next] = live.meetings
  near(next.time, time)
  noRelease(next)
  if (time < 30.15) noRelease(old)
  else
    assert.ok(
      time > old.commit && old.departures.some((d) => d < time) && old.departures.some((d) => d > time),
    )
  assert.deepEqual(next.previous, [1, 1, 1, 0])
  assert.equal(next.trigger, time < old.commit ? 'entry' : 'clearance')
  while (!live.done) {
    live.step()
    if (time < 30.15) noRelease(live.meetings[0])
    assert.equal(live.latest[4].group, 0)
  }
  assert.ok(live.latest.every((q) => q.phase === 'done'))
  assert.ok(live.closest > 4.54)
  assert.equal(live.meetings.length, 2)
  assert.equal(live.meetings[1].departures.length, 4)
}
console.log('PASS arrival during braking, state exchange, confirmation and partial release')

// Six-hop exchange, distinct from a warning delivered from two sources.
const convoy = liveSimulation({ mode: 'road', scenario: 'single', count: 14, range: 14 })
convoy.advance(31.2)
noRelease(convoy.meetings[2])
convoy.step()
const six = convoy.meetings[2]
assert.equal(six.hops, 6)
near(Math.max(...six.notice) - six.time, 3 * dt)
near(six.receivedAt, 30.95)
near(six.acknowledgedAt, 31.25)
assert.ok(six.members.every((i) => convoy.latest[i].speed === 0))
assert.equal(six.departures.length, six.members.length)
console.log('PASS three ticks for the warning, six each for state and confirmation')

// Geometrically compatible offset candidates may fail the next-stop
// screen. The live release must wait for a positively verified option.
const flight = liveSimulation({ mode: 'forest', scenario: 'single', count: 20, range: 22 })
flight.advance(4.65)
noRelease(flight.meetings[0])
flight.step()
const screened = flight.meetings[0]
assert.equal(screened.barrier.stopRejected, 4)
assert.equal(screened.barrier.rejected, 1)
assert.ok(screened.barrier.release >= tolerance)
assert.ok(flight.checks.brakeTests >= flight.checks.decisions)
while (!flight.done) flight.step()
assert.ok(flight.latest.every((q) => q.phase === 'done'))
console.log('PASS stop screening changes the released schedule without stranding the fleet')
