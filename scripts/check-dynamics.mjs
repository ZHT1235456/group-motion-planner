// Numerical consistency and adversarial handoff tests. The RHS below is
// evaluated independently of the trajectory generator.
import assert from 'node:assert/strict'
import { dt, liveSimulation, separation } from '../src/simulation/planner.ts'
import { initial, limits, release, resume, stopping, bodyAt, spliceError } from '../src/simulation/motion.ts'
import { makeRoutes, Route } from '../src/simulation/routes.ts'
import { V, dist2, motionLimits } from '../src/simulation/scenes.ts'
import { clearsMap, insideEnvelope } from '../src/simulation/constraints.ts'
import { norm, wrap } from '../src/simulation/curve.ts'
import { flightJerk, outbound, braking } from '../src/simulation/profiles.ts'
import { gravity } from '../src/simulation/body.ts'

const residuals = {}

// A chord across the outside of a junction may have two legal endpoints.
// The candidate and execution guards must reject it in either direction.
for (const layout of ['single', 'chain']) {
  const ctx = limits('road', motionLimits('road', 18))
  const road = makeRoutes('road', 4, layout)[0]
  const passes = (a, b) => clearsMap(road, a, b, ctx)
  const x = V(10, 0)
  const z = V(0, 10)
  assert.ok(passes(x, x) && passes(z, z))
  assert.ok(!passes(x, z) && !passes(z, x))
  assert.ok(passes(V(-6, 2.55), V(6, 2.55)))
  assert.ok(!passes(V(-6, 3), V(-6, 2.55)))
}
console.log('PASS swept road envelope at both junctions, including unsafe interior and legal endpoints')

const delta = (a, b) => Math.sqrt(dist2(a, b))
const h = 1e-5
const diff = (l, r) => (r - l) / (2 * h)
function near(name, error, limit = 0.0001) {
  residuals[name] = Math.max(residuals[name] ?? 0, Math.abs(error))
  assert.ok(Math.abs(error) < limit, name + ' residual ' + error)
}
let checked = 0
function checkEquations(leg, ctx) {
  for (let t = 0.00314159; t < leg.duration - h; t += 0.01379) {
    const a = leg.at(t - h),
      b = leg.at(t + h),
      q = leg.at(t),
      d = q.drive
    assert.ok(insideEnvelope(q, ctx), 'physical envelope ' + JSON.stringify([ctx.mode, t, d]))
    assert.ok(delta(q.p, leg.position(t)) < 1e-8)
    for (const axis of ['x', 'y', 'z']) {
      near(ctx.mode + ' velocity', diff(a.p[axis], b.p[axis]) - q.velocity[axis])
      if (d.kind === 'forest') {
        near(
          'flight thrust',
          diff(a.velocity[axis], b.velocity[axis]) - d.thrust[axis] + (axis === 'y' ? gravity : 0),
        )
        if (
          a.drive.jerk[axis] * b.drive.jerk[axis] >= 0 &&
          Math.abs(a.drive.jerk[axis] - b.drive.jerk[axis]) < 0.01
        )
          near('flight jerk', diff(a.drive.thrust[axis], b.drive.thrust[axis]) - d.jerk[axis])
      }
    }
    if (d.kind !== 'forest') {
      near(ctx.mode + ' heading', wrap(b.yaw - a.yaw) / (2 * h) - d.yawRate)
      const c = Math.cos(q.yaw),
        s = Math.sin(q.yaw)
      const u = c * q.velocity.x + s * q.velocity.z,
        v = -s * q.velocity.x + c * q.velocity.z
      if (d.kind === 'road') {
        near('no side slip', v)
        near('forward speed', u - q.speed)
        near('road acceleration', diff(a.speed, b.speed) - d.acceleration)
      } else {
        const r = d.yawRate
        near('body forward', u - d.surge)
        near('body lateral', v - d.sway)
        near('surge ODE', diff(a.drive.surge, b.drive.surge) - ((4 * v * r) / 3 - 0.18 * u + d.force))
        near('sway ODE', diff(a.drive.sway, b.drive.sway) - (-0.75 * u * r - 1.4 * v))
        near('yaw ODE', diff(a.drive.yawRate, b.drive.yawRate) - (-0.45 * u * v - 0.8 * r + d.moment), 0.0005)
      }
    }
    checked++
  }
}

for (const [mode, id, t] of [
  ['road', 3, 13.5],
  ['sea', 3, 21.6],
  ['forest', 0, 0.85],
]) {
  const ctx = limits(mode, motionLimits(mode, 18))
  const route = makeRoutes(mode, id + 1, 'chain')[id],
    first = initial(route, ctx)
  const q = bodyAt(first, t),
    stop = stopping(first, q, t, route, ctx)
  if (mode === 'forest') {
    assert.ok(q.a > 2 && q.speed > 0)
    assert.ok(norm(q.drive.thrust) > gravity)
    const bad = { ...q, drive: { ...q.drive, thrust: V(0, 0, gravity) } }
    assert.ok(spliceError(q, bad) > 1)
    assert.equal(stopping(first, bad, t, route, ctx), undefined)
  }
  if (mode === 'sea') {
    assert.ok(Math.abs(q.drive.sway) > 0.8 && Math.abs(q.drive.yawRate) > 1)
    assert.ok(Math.abs(stop.leg.at(0.1).drive.sway) > 0.6)
    assert.ok(delta(stop.parked.p, route.at(stop.parked.s)) > 0.2)
  }
  assert.ok(stop)
  const next = release(route, ctx, stop.parked)
  const second = resume(stop, t, t + stop.leg.duration + 1.8, next, null)
  assert.ok(spliceError(q, bodyAt(second, t)) < 1e-7)
  const mid = t + stop.leg.duration * 0.48
  const third = stopping(second, bodyAt(second, mid), mid, route, ctx)
  assert.ok(third)
  assert.ok(spliceError(stop.parked, third.parked) < 1e-7)
  assert.ok(spliceError(stop.parked, next.at(0)) < 1e-7)
  assert.ok(stop.parked.speed < 1e-7)
  assert.ok(delta(next.at(next.duration).p, route.points.at(-1)) < 1e-5)
  for (const leg of [first.go, stop.leg, next]) checkEquations(leg, ctx)
}
for (const distance of [0.0001, 0.025, 0.45, 1, 3, 4.5, 6, 7.5, 12, 51]) {
  const spec = motionLimits('forest', 18)
  const go = outbound(0, distance, spec, true)
  for (let k = 0; k <= 100; k++) {
    const q = go.at((go.duration * k) / 100)
    assert.ok(q.w >= -1e-8 && q.w <= spec.topSpeed + 1e-8)
    const stop = braking(q, spec, true),
      end = stop.at(stop.duration)
    assert.ok(end.s <= distance + 1e-7 && end.s >= q.s - 1e-8 && !end.w && !end.a)
    const start = stop.at(0)
    assert.ok(Math.abs(start.w - q.w) < 1e-7 && Math.abs(start.a - q.a) < 1e-7)
    let prev = q
    for (let i = 1; i <= 50; i++) {
      const z = stop.at((stop.duration * i) / 50)
      assert.ok(z.s + 1e-8 >= prev.s && z.w >= -1e-8)
      assert.ok(Math.abs(z.a - prev.a) <= (flightJerk * stop.duration) / 50 + 1e-8)
      prev = z
    }
  }
}
console.log(
  'PASS physical ODE, handoff in a turn or during acceleration, re-braking, short trips',
  checked,
  residuals,
)

function freeSpace(entries) {
  const routes = entries.map(([x, z, u, v]) => new Route([V(x, z), V(u, v)]))
  return liveSimulation({ mode: 'road', range: 14, count: routes.length }, routes)
}
const five = [
  [-92, 2.55, 67, 2.55],
  [2.55, 97, 2.55, -68],
  [-99, 2.55, 53, 2.55],
  // Intercept the same accelerating convoy after the shorter handshake.
  [8, -108.5, 8, 60],
  [-99, 180, 85, 180],
]
for (const offset of [0, 18.3, -100]) {
  const run = freeSpace(five.map(([x, z, u, v]) => [x + offset, z - offset, u + offset, v - offset]))
  let collisionIfFull = 0,
    measured = Infinity
  while (!run.done) {
    const old = run.latest
    run.step()
    const now = run.latest
    for (let i = 1; i < 5; i++)
      for (let j = 0; j < i; j++)
        measured = Math.min(measured, separation(old[i].p, now[i].p, old[j].p, now[j].p) - 4.24)
    if (Math.abs(run.time - 33.2) < dt / 2) {
      const stopX = (q) => q.p.x + q.speed ** 2 / (2 * 2.25)
      // The following car is a relay recipient. It must coast for one
      // physics tick before its newly commanded brake can take effect.
      assert.equal(now[2].phase, 'relay')
      near('awaiting relay', now[2].drive.acceleration, 1e-9)
      collisionIfFull = stopX(now[0]) - stopX(now[2]) - now[2].speed * dt - 4.24
      assert.ok(now[4].speed > 3 && !now[4].group)
      near('selected deceleration', now[0].drive.acceleration + 1.125, 1e-9)
    }
    if (Math.abs(run.time - 33.25) < dt / 2) {
      assert.equal(now[2].phase, 'brake')
      near('received brake', now[2].drive.acceleration + 2.25, 1e-9)
    }
  }
  const [a, b] = run.meetings
  assert.equal(run.meetings.length, 2)
  assert.ok(Math.abs(a.time - 28.5) < 1e-7 && Math.abs(b.time - 33.2) < 1e-7)
  assert.deepEqual(
    b.notice.map((t) => Math.round((t - b.time) / dt)),
    [0, 1, 1, 0],
  )
  assert.deepEqual(b.previous, [1, 1, 1, 0])
  assert.deepEqual(b.braking, [0.5, 1, 1, 1])
  assert.ok(collisionIfFull < -0.37 && measured > 0.304 && measured < 0.305)
  assert.ok(run.latest.every((s) => s.phase === 'done'))
  if (!offset) console.log('PASS five cars', { collisionIfFull, measured, arrival: run.time })
}
// The first agent has no feasible continuation once the second has parked
// across its fixed route. Reaching that endpoint is never reported as a win.
const occupied = freeSpace([
  [-60, 0, 10, 0],
  [0, -12, 0, 0],
  [-99, 180, 85, 180],
  [-99, 200, 85, 200],
])
while (!occupied.done) occupied.step()
assert.deepEqual(
  occupied.latest.map((q) => q.phase),
  ['blocked', 'done', 'done', 'done'],
)
assert.ok(occupied.latest[0].p.x < -4.24 && occupied.latest[0].speed === 0)
assert.ok(occupied.closest > 4.24)
console.log('PASS parked-agent occupancy and explicit safe hold')
