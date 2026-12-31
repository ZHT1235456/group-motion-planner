import assert from 'node:assert/strict'
import { limits, release, spliceError } from '../src/simulation/motion.ts'
import { liveSimulation, simulate } from '../src/simulation/planner.ts'
import { Route, makeRoutes } from '../src/simulation/routes.ts'
import { samplePeriod, slotStride, lastSlot, releaseChecks } from '../src/simulation/timing.ts'
import { scenarios } from '../src/simulation/encounters.ts'
import { modes, sizes, ranges, motionLimits, dist2, V, seedRandom } from '../src/simulation/scenes.ts'

assert.equal(samplePeriod, 0.1)
assert.equal(slotStride, 2)
assert.equal(lastSlot, 320)
const width = 641,
  rng = seedRandom(217)
let checks = 0,
  pairCount = 0,
  groupCount = 0,
  nontrivial = 0,
  legal = 0
// Reference oracle enumerates every sampled time, including start and end holds.
function allowed(a, b, d, limit2) {
  const shift = 2 * d
  const end = Math.max(a.length - 1 + shift, b.length - 1)
  for (let k = Math.min(shift, 0); k <= end; k++) {
    const pa = a[Math.max(0, Math.min(k - shift, a.length - 1))]
    const pb = b[Math.max(0, Math.min(k, b.length - 1))]
    if (dist2(pa, pb) < limit2) return false
  }
  return true
}
// Rebuild each release from the logged physical state. This also works for a
// plan that was replaced before the time it expected to come to rest.
function rebuild(run, m, ctx) {
  return m.members.map((id, k) => {
    const state = m.stops[k]
    const leg = release(run.routes[id], ctx, state)
    assert.ok(spliceError(state, leg.at(0)) < 1e-6)
    const track = Array.from({ length: Math.ceil(leg.duration / 0.1) + 1 }, (_, i) => leg.at(0.1 * i).p)
    for (let i = 1; i < track.length; i++)
      assert.ok(dist2(track[i], track[i - 1]) < (ctx.bound * 0.1 + 1e-6) ** 2)
    return track
  })
}
function verify(tracks, threshold, speed, tag) {
  const skip = releaseChecks(tracks, threshold, speed)
  const grid = Array.from({ length: width }, (_, k) => k)
  for (let i = 0; i < tracks.length; i++)
    for (let j = i + 1; j < tracks.length; j++) {
      const ref = grid.map((k) => allowed(tracks[i], tracks[j], k - lastSlot, threshold ** 2))
      const prefix = [0]
      for (const safe of ref) prefix.push(prefix.at(-1) + Number(safe))
      const order = [...grid]
      for (let pos = order.length - 1; pos > 0; pos--) {
        const earlier = Math.floor(rng() * (pos + 1))
        const tmp = order[pos]
        order[pos] = order[earlier]
        order[earlier] = tmp
      }
      for (const cell of order) {
        const a = Math.max(0, cell - lastSlot),
          b = Math.max(0, lastSlot - cell)
        const jumpA = skip(i, j, a, b),
          jumpB = skip(j, i, b, a)
        if ((jumpA === 0) !== ref[cell] || (jumpB === 0) !== ref[cell])
          throw Error('Feasibility ' + tag + ' ' + [i, j, cell])
        if (
          cell + jumpA > width ||
          cell - jumpB + 1 < 0 ||
          prefix[cell + jumpA] !== prefix[cell] ||
          prefix[cell + 1] !== prefix[cell - jumpB + 1]
        )
          throw Error('Jump skipped a feasible slot ' + tag + ' ' + [i, j, cell])
        if (jumpA > 1 || jumpB > 1) nontrivial++
        checks++
        legal += Number(ref[cell])
      }
      pairCount++
    }
}
for (const scenario of scenarios)
  for (const mode of modes)
    for (const count of sizes)
      for (const range of ranges) {
        const run = simulate({ scenario, mode, count, range }),
          spec = motionLimits(mode, range)
        for (const m of run.meetings) {
          if (m.acknowledgedAt === null) {
            assert.equal(m.departures.length, 0)
            continue
          }
          const ctx = limits(mode, spec),
            tracks = rebuild(run, m, ctx)
          const clearance = 2 * spec.radius + ctx.bound * 0.1 + 0.13
          for (let i = 0; i < tracks.length; i++)
            for (let j = 0; j < i; j++) {
              const d = Math.round((m.departures[i] - m.departures[j]) / 0.2)
              assert.ok(
                allowed(tracks[i], tracks[j], d, clearance ** 2),
                'An accepted release violates the baseline check',
              )
            }
          verify(tracks, clearance, ctx.bound, JSON.stringify(run.cfg) + ' ' + m.time)
          groupCount++
        }
      }
console.log(
  'PASS exhaustive hold/clearance oracle, inclusive [-320,320] start differences, both query directions',
  { groupCount, pairCount, checks, legal, nontrivial },
)
const casesStart = checks
for (const separation of [1.99999999, 2, 2.00000001]) {
  verify([[V(0, 0)], [V(separation, 0)]], 2, 3, 'stationary boundary')
}
for (let round = 0; round < 50; round++) {
  const tracks = Array.from({ length: 3 }, () => {
    let x = 6 * rng() - 3,
      z = 6 * rng() - 3
    return Array.from({ length: 1 + Math.floor(rng() * 120) }, () => {
      const angle = 2 * Math.PI * rng()
      x += 0.24 * Math.cos(angle)
      z += 0.24 * Math.sin(angle)
      return V(x, z)
    })
  })
  verify(tracks, 1.7, 2.5, 'nonmonotone paths ' + round)
}
for (const scenario of scenarios)
  for (const mode of modes) {
    let prior = []
    for (const count of [4, 20, 9, 6, 19, 4, 6]) {
      const routes = makeRoutes(mode, count, scenario, prior)
      assert.deepEqual(routes, makeRoutes(mode, count, scenario))
      for (let i = 0; i < Math.min(count, prior.length); i++) assert.equal(routes[i], prior[i])
      prior = routes
    }
  }
for (const count of [-1, 0, 4.5, 21, Number.NaN]) {
  assert.throws(() => makeRoutes('road', count), RangeError)
  assert.throws(() => liveSimulation({ count, mode: 'road', range: 18 }), RangeError)
}
const touch = [0, 4.24].map((x) => new Route([V(x, 0), V(x, 10)]))
assert.throws(
  () => liveSimulation({ count: 2, mode: 'road', range: 18 }, touch),
  /间距不足|可行的错峰时序|没有可接续的制动或放行计划/,
)
console.log('PASS extra boundary and reversals', checks - casesStart, 'offsets, route reuse, initial contact')
