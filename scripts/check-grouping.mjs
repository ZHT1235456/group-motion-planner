// Re-label physical missions, never the routes or the initial conditions.
// --all runs a second copy of every supported case with permuted task IDs.
import assert from 'node:assert/strict'
import { liveSimulation, dt, decisionPeriod } from '../src/simulation/planner.ts'
import { modes, sizes, ranges, motionLimits, V, seedRandom } from '../src/simulation/scenes.ts'
import { makeRoutes, Route } from '../src/simulation/routes.ts'
import { scenarios } from '../src/simulation/encounters.ts'
import { limits, release } from '../src/simulation/motion.ts'
import { solveSlots } from '../src/simulation/schedule.ts'
import { memberBits } from '../src/simulation/radio.ts'
import { tolerance } from '../src/simulation/barrier.ts'

const all = process.argv.includes('--all')
const shuffled = (n) => {
  const order = Array.from({ length: n }, (_, i) => i)
  const random = seedRandom(2718 + n)
  for (let i = n - 1; i; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  return order
}

// The fourth vehicle stays in direct range on a parallel road. The
// following third car must brake. Radio connectivity alone cannot tell
// which one needs to join. The fifth remains completely out of range.
const nearby = [
  [-92, 2.55, 67, 2.55],
  [2.55, 97, 2.55, -68],
  [-99, 2.55, 53, 2.55],
  [-92, -9.45, 67, -9.45],
  [-99, 180, 85, 180],
].map(([x, z, u, v]) => new Route([V(x, z), V(u, v)]))
const demo = liveSimulation({ mode: 'road', range: 14, count: 5 }, nearby)
demo.advance(28.5)
assert.deepEqual(demo.meetings[0].candidates, [0, 1, 2, 3])
assert.deepEqual(demo.meetings[0].members, [0, 1, 2])
assert.deepEqual(
  demo.latest.map((q) => q.phase),
  ['brake', 'brake', 'relay', 'travel', 'travel'],
)
assert.ok(demo.latest[3].peers & 1)
while (!demo.done) {
  assert.equal(demo.latest[3].group, 0)
  assert.equal(demo.latest[3].depart, 0)
  demo.step()
}
assert.equal(demo.meetings.length, 1)
assert.ok(demo.latest.every((q) => q.phase === 'done'))
console.log('PASS connected bystander keeps moving, following car receives a stop notice')

// The six-of-ten record in the manual must reflect the live controls.
// Follow the four nonparticipants from just before warning to first release.
const crossing = liveSimulation({ mode: 'road', range: 22, count: 20, scenario: 'single' })
const before = crossing.advance(22.85)
const outside = [4, 5, 10, 11]
crossing.step()
const third = crossing.meetings[2]
assert.equal(third.time.toFixed(2), '22.90')
assert.deepEqual(third.members, [2, 3, 6, 7, 12, 13])
assert.deepEqual(
  third.candidates.filter((id) => !third.members.includes(id)),
  outside,
)
let observed = 0
for (;;) {
  for (const id of outside) {
    const q = crossing.latest[id]
    assert.equal(q.phase, 'travel')
    assert.ok(q.speed > 0 && !q.group)
    assert.equal(q.depart, before[id].depart)
    observed++
  }
  const record = crossing.meetings[2]
  assert.equal(crossing.meetings.length, 3)
  if (record.acknowledgedAt !== null && crossing.time >= record.commit) break
  assert.ok(!crossing.done && crossing.time < 26)
  crossing.step()
}
assert.equal(observed, 172)
console.log('PASS four unselected road neighbours keep travelling through release', observed, 'samples')

const counts = { runs: 0, frames: 0, bodies: 0, groups: 0, omitted: 0, reorderedSolves: 0 }
function compare(cfg, order, rerun = false) {
  const { mode, count, range, scenario } = cfg
  const routes = makeRoutes(mode, count, scenario)
  const a = liveSimulation(cfg, routes)
  const b = liveSimulation(
    cfg,
    order.map((i) => routes[i]),
  )
  const reverse = routes.map((_, i) => order.indexOf(i))
  const mask = (bits) => {
    let result = 0
    for (let v = bits; v; v &= v - 1) result |= 1 << order[31 - Math.clz32(v & -v)]
    return result
  }
  for (;;) {
    assert.equal(a.time, b.time)
    assert.equal(a.done, b.done)
    assert.equal(a.meetings.length, b.meetings.length)
    for (let i = 0; i < count; i++) {
      const x = a.latest[i],
        y = b.latest[reverse[i]]
      for (const k of ['x', 'y', 'z']) {
        assert.equal(x.p[k], y.p[k])
        assert.equal(x.velocity[k], y.velocity[k])
      }
      for (const k of ['s', 'w', 'a', 'speed', 'yaw', 'phase', 'depart', 'barrierMargin'])
        assert.equal(x[k], y[k])
      for (const k of ['group', 'known', 'peers']) assert.equal(x[k], mask(y[k]))
    }
    counts.frames++
    counts.bodies += count
    if (a.done) break
    a.step()
    b.step()
  }
  assert.ok(a.latest.every((q) => q.phase === 'done'))
  assert.equal(a.closest, b.closest)
  assert.deepEqual(a.checks, b.checks)
  for (const [i, m] of a.meetings.entries()) {
    const n = b.meetings[i]
    for (const k of [
      'time',
      'trigger',
      'stop',
      'commit',
      'plannedAt',
      'receivedAt',
      'acknowledgedAt',
      'hops',
      'brakeGap',
    ])
      assert.equal(m[k], n[k])
    for (const k of ['members', 'warning', 'candidates'])
      assert.equal(memberBits(m[k]), mask(memberBits(n[k])))
    assert.deepEqual(m.conflict, n.conflict)
    assert.ok(m.members.every((id) => m.candidates.includes(id)))
    for (const [j, id] of m.members.entries()) {
      const k = n.members.indexOf(reverse[id])
      assert.ok(k >= 0)
      for (const field of ['stops', 'stopTimes', 'braking', 'notice', 'departures', 'previous'])
        assert.deepEqual(m[field][j], n[field][k])
    }
    counts.groups++
    counts.omitted += m.candidates.length - m.members.length
    if (m.acknowledgedAt === null) {
      assert.deepEqual(m.departures, [])
      continue
    }
    assert.ok(m.commit > m.acknowledgedAt && m.commit - m.acknowledgedAt <= decisionPeriod + 1e-9)
    assert.equal(Math.round(m.commit / dt) % 2, 0)
    assert.equal(Math.min(...m.departures), m.commit)
    assert.ok(m.barrier.brake >= tolerance && m.barrier.release >= tolerance)
    assert.deepEqual(m.barrier, { ...n.barrier, pair: n.barrier.pair.map((j) => order[j]) })
    if (rerun) {
      const ctx = limits(mode, motionLimits(mode, range))
      const p = shuffled(m.members.length)
      const paths = p.map((j) => routes[m.members[j]])
      const legs = p.map((j, k) => release(paths[k], ctx, m.stops[j]))
      const solution = solveSlots(legs, ctx, paths, m.commit, range)
      assert.ok(solution)
      assert.deepEqual(
        solution.shifts.map((d) => d + m.commit),
        p.map((j) => m.departures[j]),
      )
      counts.reorderedSolves++
    }
  }
  counts.runs++
  if (rerun)
    console.log('PASS', mode, range, 'm', scenario, 'IDs 17/18 swapped, same arrival', a.time.toFixed(2), 's')
}
const swap = Array.from({ length: 20 }, (_, i) => (i === 16 ? 17 : i === 17 ? 16 : i))
for (const [mode, range] of [
  ['forest', 14],
  ['sea', 22],
  ['road', 18],
])
  compare({ mode, range, scenario: 'single', count: 20 }, swap, true)
for (const mode of modes)
  for (const scenario of scenarios)
    for (const count of all ? sizes : [6, 14, 20])
      for (const range of all ? ranges : [18]) compare({ mode, count, range, scenario }, shuffled(count))
assert.ok(counts.omitted > 0)
console.log('PASS relabelled plans and exact physical state histories', counts)
