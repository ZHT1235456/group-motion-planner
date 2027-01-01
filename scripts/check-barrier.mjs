// Short mathematical boundary and integration regressions. No renderer.
import assert from 'node:assert/strict'
import { specs, V, motionLimits } from '../src/simulation/scenes.ts'
import { constraints } from '../src/simulation/constraints.ts'
import { liveSimulation, dt, separation } from '../src/simulation/planner.ts'
import { Route } from '../src/simulation/routes.ts'
import { initial, release, bodyAt, limits } from '../src/simulation/motion.ts'
import {
  barriers,
  margin,
  physicsStep,
  tolerance,
  gain,
  reserve,
  validTravel,
} from '../src/simulation/barrier.ts'
import { timedTrack, pairScreen } from '../src/simulation/schedule.ts'

const { road, sea, forest } = barriers
const close = (x, y, eps = 1e-9) => assert.ok(Math.abs(x - y) < eps, x + ' versus ' + y)
assert.equal(dt, physicsStep)
assert.equal(gain, 12)
assert.equal(reserve, 0.05)
const sc = constraints.sea
assert.ok(
  Math.hypot(constraints.road.acceleration, constraints.road.yawRate * specs.road.topSpeed) <= road.A / 2,
)
assert.ok(
  Math.hypot(
    sc.force + (sc.sway * sc.yawRate) / 3 + 0.18 * sc.groundSpeed,
    (sc.groundSpeed * sc.yawRate) / 4 + 1.4 * sc.sway,
  ) <=
    sea.A / 2,
)
assert.ok(constraints.forest.thrust <= forest.A * Math.cos(constraints.forest.tilt))
assert.equal(forest.J, 2 * constraints.forest.jerk)
for (const [c, upper] of [
  [road, 6.01],
  [sea, 6.21],
  [forest, 4.58],
]) {
  assert.ok(c.limit < upper && c.limit > upper - 0.01)
  assert.ok(c.limit - c.D - c.W * dt - c.arcError + reserve > 0.13)
}
assert.throws(() => liveSimulation({ mode: 'road', count: 4, range: 4 }), /感知半径/)
assert.ok(!validTravel(road, V(0, 0), V(0.2, 0)))
// Distances alone at the endpoints would pass. Their projections change sign.
const fixed = (x) => ({ p: V(x, 0), velocity: V(0, 0), drive: { kind: 'road' } })
assert.ok(margin(road, fixed(4), fixed(-4), fixed(-4), fixed(4)) < 0)
assert.ok(margin(road, fixed(0), fixed(0), fixed(0), fixed(0)) < 0)
// An inconsistent sample pair can obey the displacement bound and pass
// the algebraic high-order expression, yet have a stale endpoint velocity.
// This cannot be a continuous solution within the derivative bounds.
// The explicit endpoint check catches the inconsistent data independently.
{
  const a = fixed(road.D + 0.45),
    b = fixed(0),
    A = fixed(a.p.x - 0.115),
    B = fixed(0.115)
  assert.ok(validTravel(road, a.p, A.p) && validTravel(road, b.p, B.p))
  assert.ok(0.22 - road.arcError - road.A * (dt / gain + 1 / gain ** 2) > 0)
  const rho = Math.exp(-gain * dt)
  const projection = (0.22 - rho * 0.45) / (1 - rho)
  assert.ok(projection < 0)
  close(margin(road, a, b, A, B), projection)
}
const x = fixed(road.D + road.A * (dt ** 2 / 8 + dt / gain + 1 / gain ** 2)),
  y = fixed(0)
close(margin(road, x, y, x, y), 0)
const x1 = fixed(x.p.x + 2 * tolerance)
assert.ok(margin(road, x1, y, x1, y) >= tolerance)
const air = (x, v, a) => ({
  p: V(x, 0, 4),
  velocity: V(v, 0),
  drive: { kind: 'forest', thrust: V(a, 0, 9.81) },
})
const hovering = air(0, 0, 0)
const result = margin(forest, air(4, -0.2, 1), hovering, air(3.99125, -0.15, 1), hovering)
close(result, margin(forest, hovering, air(4, -0.2, 1), hovering, air(3.99125, -0.15, 1)))
assert.ok(result > 0)
assert.ok(margin(forest, x, y, x, y) < 0)
// Three collinear cars. Each neighbour subproblem is feasible, their
// intersection is empty even though both lower-level entries are positive.
const demand = 2 * gain * 0.5 - gain ** 2 * 0.0625
assert.equal(demand, 3)
assert.ok(
  0.0625 * gain > 0.5 &&
    demand < 2 * constraints.road.acceleration &&
    2 * demand > 2 * constraints.road.acceleration,
)
assert.ok(4.34 - 3 * dt + (road.A * dt ** 2) / 2 < 2 * specs.road.radius)
console.log(
  'PASS derivative bounds, far-pair cutoffs, endpoint reversal and joint feasibility counterexamples',
)

const cfg = { mode: 'forest', scenario: 'single', count: 6, range: 14 }
const ctx = limits(cfg.mode, motionLimits(cfg.mode, cfg.range))
const run = liveSimulation(cfg)
while (!run.done) run.step()
const event = run.meetings[0]
assert.deepEqual(event.members, [0, 1, 4, 5])
const paths = event.members.map((id, k) => {
  const r = run.routes[id]
  return timedTrack(release(r, ctx, event.stops[k]), r, ctx, event.commit)
})
const screen = pairScreen(paths, forest)
// In 1.4.0 member 01 departed 0.4 s after 06. Reject that offset in
// both query directions, including after a common integer time translation.
assert.equal(screen.allows(0, 3, 2), false)
assert.equal(screen.allows(3, 0, -2), false)
assert.equal(screen.tested, 1)
assert.equal(event.barrier.rejected, 2)
assert.equal(event.barrier.tested, 103)
assert.equal(event.barrier.stopRejected, 4)
assert.deepEqual(event.barrier.pair, [0, 1])
close(event.barrier.time, 9.5)
close(event.barrier.release, 0.24283800940621528)
close(event.barrier.brake, 3.0625763461226247)
for (let i = 0; i < paths.length; i++)
  for (let j = 0; j < i; j++) {
    const offset = Math.round((event.departures[i] - event.departures[j]) / 0.2)
    assert.ok(screen.allows(i, j, offset) && screen.allows(j, i, -offset))
  }
assert.ok(run.latest.every((q) => q.phase === 'done'))
console.log('PASS rejected the old 01/06 release and verified all pairs of the new schedule', event.barrier)

function trial(gap, mode = 'forest', range = 14, trigger = 5.4, hold = gap === 2.56 ? 2.2 : 1.2) {
  const ctx = limits(mode, motionLimits(mode, range)),
    height = mode === 'forest' ? 4 : 0
  const routes = [
    [-20, 0, 20, 0],
    [20, gap, -20, gap],
    [-20, 90, 20, 90],
    [-20, 130, 20, 130],
  ].map(([x, z, X, Z]) => new Route([V(x, z, height), V(X, Z, height)]))
  const solos = routes.slice(0, 2).map((r) => initial(r, ctx))
  let least = Infinity
  for (let k = 0; k < Math.ceil(solos[0].finish / dt); k++) {
    const [p, q] = solos.map((m) => bodyAt(m, k * dt))
    const [r, s] = solos.map((m) => bodyAt(m, (k + 1) * dt))
    assert.ok(separation(p.p, r.p, q.p, s.p) > 2 * specs[mode].radius + 0.29)
    least = Math.min(least, margin(barriers[mode], p, q, r, s))
  }
  const sim = liveSimulation({ ...cfg, mode, range, count: 4 }, routes)
  let min = Infinity
  while (!sim.done) {
    sim.step()
    min = Math.min(min, sim.latest[0].barrierMargin)
    assert.equal(sim.latest[2].group, 0)
    assert.equal(sim.latest[3].group, 0)
  }
  assert.ok(min >= tolerance && sim.latest.every((q) => q.phase === 'done'))
  close(sim.closest, gap)
  if (hold === null) {
    assert.ok(least > 0 && sim.meetings.length === 0)
    return
  }
  const [m] = sim.meetings
  assert.equal(sim.meetings.length, 1)
  assert.ok(least < 0 && m.trigger === 'barrier')
  assert.deepEqual(m.members, [0, 1])
  close(m.time, trigger)
  close(m.departures[0], m.commit)
  const ramp = ctx.spec.topSpeed / ctx.spec.accel + (mode === 'forest' ? ctx.spec.accel / 2.8 : 0)
  close(m.stop, trigger + ramp)
  const ackTick = Math.ceil((trigger + ramp) / dt) + 2
  close(m.acknowledgedAt, ackTick * dt)
  close(m.commit, (Math.floor(ackTick / 2) + 1) * 2 * dt)
  const finish = m.commit + hold + (40 - ctx.spec.topSpeed * trigger) / ctx.spec.topSpeed + ramp
  close(sim.time, Math.ceil(finish / dt - 1e-8) * dt)
  assert.equal(m.barrier.refined, gap - 2 * ctx.spec.radius < 0.44)
  const delay = m.departures[1] - m.departures[0]
  close(delay, hold)
  console.log('PASS barrier-only trigger, no geometric trigger', {
    mode,
    range,
    gap,
    trigger,
    rejected: m.barrier.rejected,
    tested: m.barrier.tested,
    least,
    delay,
    min,
    arrival: sim.time,
  })
}
trial(2.56)
trial(2.7)
trial(2.85, 'forest', 14, 0, null)
for (const [mode, t, hold] of [
  ['road', 4.3, 1.8],
  ['sea', 4.2, 2.6],
  ['forest', 4.7, 3.6],
]) {
  trial(2 * specs[mode].radius + 0.32, mode, 18, t, hold)
}

// The 7 m radius is an off-menu test. It covers a *single* unseen step,
// but it need not allow for a stop. Refuse the next prefix before the
// agents can see one another and use the brake saved one decision ago.
function simultaneous(blocked) {
  const rows = [
    [-19, 0, 22, 0],
    [19, 4.65, -22, 4.65],
    [-20, 90, 20, 90],
    blocked ? [20, 90, -20, 90] : [-20, 130, 20, 130],
  ]
  return liveSimulation(
    { mode: 'sea', count: 4, range: 7, scenario: 'single' },
    rows.map(([x, z, X, Z]) => new Route([V(x, z), V(X, Z)])),
  )
}
for (const obstacle of [false, true]) {
  const sim = simultaneous(obstacle)
  sim.advance(0.95)
  assert.equal(sim.checks.usedReserve, 0)
  const before = sim.latest
  sim.step()
  close(sim.time, 1)
  assert.equal(sim.checks.usedReserve, 4)
  assert.equal(sim.meetings.length, 0)
  const brakes = sim.latest
  for (const [i, q] of brakes.entries()) {
    assert.equal(q.peers, 0)
    assert.equal(q.phase, 'brake')
    close(q.speed, 1.85)
    close(q.speed - before[i].speed, 1.85 * dt)
  }
  while (!sim.done) sim.step()
  close(sim.time, 2)
  assert.equal(sim.meetings.length, 0)
  for (const [i, q] of sim.latest.entries()) {
    assert.equal(q.phase, 'blocked')
    assert.equal(q.speed, 0)
    close(Math.abs(q.p.x - brakes[i].p.x), 1.85 / 2)
    assert.equal(q.known, 1 << i)
  }
}
console.log('PASS short radius triggers a pre-authorised, finite-duration stop before contact')

// Reject an invalid previous sample after staging the first group. Do
// not publish the group, the new peer bits or partial statistics. Retry
// from the correct sample and compare to a clean run.
const declined = liveSimulation(cfg)
declined.advance(2.75)
const intact = declined.latest.at(-1).p
declined.latest.at(-1).p = { ...intact, x: intact.x + 10 }
const snapshot = () =>
  structuredClone([
    declined.time,
    declined.latest,
    declined.meetings,
    declined.closest,
    declined.closestTime,
    declined.done,
    declined.checks,
  ])
const before = snapshot()
assert.equal(declined.meetings.length, 0)
for (let i = 0; i < 2; i++) {
  assert.throws(() => declined.step(), /单步位移超过/)
  assert.deepEqual(snapshot(), before)
}
declined.latest.at(-1).p = intact
declined.step()
close(declined.meetings[0].time, 2.8)
while (!declined.done) declined.step()
assert.deepEqual(declined.meetings, run.meetings)
assert.deepEqual(declined.latest, run.latest)
assert.deepEqual(declined.checks, run.checks)
console.log('PASS failed tick keeps state, radio memory, clearance, counters and records intact')
