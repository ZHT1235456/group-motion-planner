// Rebuild releases on the absolute physical clock. The oracle has no time
// skips, cached decisions, or calls to the production margin / cutoff code.
import assert from 'node:assert/strict'
import { liveSimulation } from '../src/simulation/planner.ts'
import { limits, release } from '../src/simulation/motion.ts'
import { modes, sizes, ranges, motionLimits } from '../src/simulation/scenes.ts'
import { scenarios } from '../src/simulation/encounters.ts'
import { timedTrack, pairScreen } from '../src/simulation/schedule.ts'
import { barriers } from '../src/simulation/barrier.ts'
const pad = 1281,
  stride = 9,
  decay = Math.exp(-0.6)
const params = { road: [4.29, 10.2, 0], sea: [4.33, 12.6, 0], forest: [2.29, 19.62, 10] }
const at = (t) => t * stride
function direct(leg, commit, production) {
  const base = Math.floor(commit / 0.05)
  const end = Math.ceil((commit + leg.duration) * 20) - base
  const maximum = 3600 // Maximum horizon of a simulated run, in ticks.
  assert.ok(end <= maximum)
  const states = new Float64Array(at(maximum + 1 + 2 * pad))
  for (let k = 0; k <= end; k++) {
    const t = Math.max(0, (base + k) * 0.05 - commit),
      q = leg.at(t)
    const ref = production[Math.min(k, production.length - 1)]
    const out = (p, v) => [p.x, p.y, p.z, v.x, v.y, v.z]
    const values = out(q.p, q.velocity),
      known = out(ref.p, ref.velocity)
    if (q.drive.kind === 'forest') {
      for (const dim of ['x', 'y', 'z']) {
        values.push(q.drive.thrust[dim])
        known.push(ref.drive.thrust[dim])
      }
    }
    for (let j = 0; j < values.length; j++) assert.ok(Math.abs(known[j] - values[j]) < 1e-7, 'grid phase')
    states.set(values, at(pad + k))
  }
  for (let i = 0; i < pad; i++) {
    states.copyWithin(at(i), at(pad), at(pad + 1))
  }
  for (let i = 0; i < pad + maximum - end; i++) {
    states.copyWithin(at(pad + end + 1 + i), at(pad + end), at(pad + end + 1))
  }
  return { states, end }
}
// Return 0 for certificate failure, 1 for bare success and 2 if the
// alternative 0.13 m post-release lower bound passes as well.
function oracle(one, two, shift, D, A, J) {
  const a = one.states,
    b = two.states
  const end = at(pad + Math.max(one.end + shift, two.end))
  let j = at(pad + Math.min(0, shift) - 1),
    i = j - at(shift),
    result = 2
  for (; j <= end; j += 9, i += 9) {
    const x = a[i] - b[j],
      y = a[i + 1] - b[j + 1],
      z = a[i + 2] - b[j + 2]
    const d2 = x * x + y * y + z * z
    // 8 m is conservatively beyond the largest proved cutoff of 6.21 m.
    // We still examine every tick and separately verify both endpoints.
    if (d2 > 64) continue
    if (!(d2 > 0)) return 0
    const d = Math.sqrt(d2)
    const b0 = d - D,
      b1 = (x * (a[i + 9] - b[j + 9]) + y * (a[i + 10] - b[j + 10]) + z * (a[i + 11] - b[j + 11])) / d - D
    const w = (x * (a[i + 3] - b[j + 3]) + y * (a[i + 4] - b[j + 4]) + z * (a[i + 5] - b[j + 5])) / d
    const u = (x * (a[i + 12] - b[j + 12]) + y * (a[i + 13] - b[j + 13]) + z * (a[i + 14] - b[j + 14])) / d
    const B = Math.min(b0, b1) - A / 3200
    if (!(b0 >= 1e-7 && b0 + w / 12 >= 1e-7 && (b1 - decay * b0) / (1 - decay) >= 1e-7)) return 0
    if (B + 0.05 < 0.1300001) result = 1
    if (J) {
      const a0 = (x * (a[i + 6] - b[j + 6]) + y * (a[i + 7] - b[j + 7]) + z * (a[i + 8] - b[j + 8])) / d
      const a1 = (x * (a[i + 15] - b[j + 15]) + y * (a[i + 16] - b[j + 16]) + z * (a[i + 17] - b[j + 17])) / d
      if (!(
        b0 + w / 6 + a0 / 144 >= 1e-7 &&
        B + (Math.min(w, u) - J / 3200) / 4 + (a0 + a1 - J / 20) / 96 - J / 1728 >= 1e-7
      ))
        return 0
    } else if (!(B + (w + u - A / 20) / 12 - A / 144 >= 1e-7)) return 0
  }
  return result
}
let groups = 0,
  pairs = 0,
  checks = 0,
  accepted = 0,
  refined = 0
for (const mode of modes) {
  const [D, A, J] = params[mode]
  for (const scenario of scenarios)
    for (const count of sizes)
      for (const range of ranges) {
        const run = liveSimulation({ scenario, mode, count, range })
        while (!run.done) run.step()
        const ctx = limits(mode, motionLimits(mode, range))
        for (const m of run.meetings) {
          if (m.acknowledgedAt === null) {
            assert.equal(m.departures.length, 0)
            continue
          }
          const paths = [],
            raw = []
          for (const [k, id] of m.members.entries()) {
            const route = run.routes[id],
              leg = release(route, ctx, m.stops[k])
            const path = timedTrack(leg, route, ctx, m.commit)
            assert.ok(path)
            paths.push(path)
            raw.push(direct(leg, m.commit, path))
          }
          const coarse = pairScreen(paths, barriers[mode]),
            fine = pairScreen(paths, barriers[mode], true)
          let unique = 0
          for (let i = 0; i < raw.length; i++)
            for (let j = i + 1; j < raw.length; j++) {
              const used = Math.round((m.departures[i] - m.departures[j]) / 0.2)
              assert.ok(Math.abs(used) <= 320)
              for (let k = 0; k <= 640; k++) {
                // Permute the 641 offsets and alternate which member queries first.
                const v = ((k * 197 + 17) % 641) - 320
                const expected = oracle(raw[i], raw[j], 4 * v, D, A, J)
                const u = k % 2 ? i : j,
                  w = k % 2 ? j : i,
                  t = k % 2 ? v : -v
                if (
                  coarse.allows(u, w, t) !== expected >= 1 ||
                  coarse.allows(w, u, -t) !== expected >= 1 ||
                  fine.allows(w, u, -t) !== (expected === 2) ||
                  fine.allows(u, w, t) !== (expected === 2)
                )
                  throw Error(
                    JSON.stringify({ mode, scenario, count, range, time: m.time, i, j, v, expected }),
                  )
                if (v === used) assert.ok(expected >= (m.barrier.refined ? 2 : 1))
                checks++
                unique++
                accepted += Number(expected >= 1)
                refined += Number(expected === 2)
              }
              pairs++
            }
          assert.equal(coarse.tested, unique)
          assert.equal(fine.tested, unique)
          groups++
        }
      }
  console.log('PASS', mode, 'cumulative pair-offsets', checks)
}
assert.equal(checks, pairs * 641)
console.log('PASS independent physical clock, all offsets, both orientations and both clearance tests', {
  groups,
  pairs,
  checks,
  accepted,
  refined,
})
