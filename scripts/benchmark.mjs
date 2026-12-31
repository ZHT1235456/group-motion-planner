// Compare two local source trees. No rendering, network, disk writes or
// assertions in timed regions. Includes the first step of liveSimulation.
import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'
import { scenarios } from '../src/simulation/encounters.ts'
import { modes, sizes, ranges } from '../src/simulation/scenes.ts'

// Current platform models do not give frame-identical results to 1.2.0.
// Without a baseline directory, profile their actual event and step times.
if (process.argv.length === 2) {
  await import('./step-times.mjs')
  process.exit(0)
}
const [ref, target = '.qa/benchmark', repeats = '16', reference = '../重规划相容性/基线-1.3.1'] =
  process.argv.slice(2)
const { makeRoutes } = await import(pathToFileURL(resolve(reference, 'simulation/routes.ts')).href)
const rounds = Number(repeats),
  warmup = 4
assert.ok(ref && resolve(ref) !== resolve('.'), 'Specify a separate local 1.2.0 source directory')
assert.ok(Number.isInteger(rounds) && rounds >= 2 && rounds % 2 === 0, 'Use an even number of timing pairs')
const load = async (dir) => {
  const version = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version
  const mod = await import(
    pathToFileURL(resolve(dir, dir === reference ? 'simulation/planner.ts' : 'src/simulation/planner.ts'))
      .href
  )
  // Compare planning kernels on identical missions. In 1.2.0 the chain
  // flag also imposed staggered starts. Supplying our own routes and using
  // its simultaneous-start branch isolates this difference. Both timed
  // "fromScratch" runs include the same current spatial route builder.
  function live(cfg, routes) {
    const plan = routes ?? makeRoutes(cfg.mode, cfg.count, cfg.scenario)
    const options = version === '1.2.0' ? { ...cfg, scenario: 'single' } : cfg
    return mod.liveSimulation(options, plan)
  }
  return { version, live }
}
const before = await load(ref),
  after = await load(reference)
assert.equal(before.version, '1.2.0')
assert.equal(after.version, '1.3.1')
const configs = scenarios.flatMap((scenario) =>
  modes.flatMap((mode) =>
    sizes.flatMap((count) => ranges.map((range) => ({ scenario, mode, count, range }))),
  ),
)
const jobs = []
let frames = 0,
  events = 0,
  callsBefore = 0,
  callsAfter = 0
function countCalls(run, cfg, plan) {
  let calls = 0
  const routes = plan.map((route) => {
    const proxy = Object.create(route)
    proxy.at = (s) => {
      calls++
      return route.at(s)
    }
    return proxy
  })
  const live = run(cfg, routes)
  while (!live.done) live.step()
  return calls
}
for (const cfg of configs) {
  const old = before.live(cfg),
    now = after.live(cfg)
  for (let i = 0; i < cfg.count; i++) {
    assert.deepEqual(now.routes[i].points, old.routes[i].points)
    assert.deepEqual(now.routes[i].offsets, old.routes[i].offsets)
  }
  for (;;) {
    assert.equal(now.time, old.time)
    assert.equal(now.done, old.done)
    assert.deepEqual(now.latest, old.latest)
    assert.equal(now.closest, old.closest)
    assert.equal(now.closestTime, old.closestTime)
    assert.equal(now.meetings.length, old.meetings.length)
    frames++
    if (old.done) break
    old.step()
    now.step()
  }
  assert.deepEqual(now.meetings, old.meetings)
  events += now.meetings.length
  jobs.push({ cfg, old: old.routes, now: now.routes })
}
console.log('PASS identical spatial paths, complete samples, closest distances and meeting logs', {
  configs: configs.length,
  frames,
  events,
})
const runBatch = (fn, key, plan) => {
  let checksum = 0
  const start = performance.now()
  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i]
    const s = fn(job.cfg, plan ? undefined : job[key])
    while (!s.done) s.step()
    checksum += s.time + s.closest + s.meetings.length
  }
  const elapsed = performance.now() - start
  return { elapsed, checksum }
}
function median(list) {
  const a = [...list].sort((a, b) => a - b)
  const n = Math.floor(a.length / 2)
  return (a[n - 1] + a[n]) / 2
}
const series = {}
for (const plan of [false, true]) {
  const label = plan ? 'fromScratch' : 'online'
  const pairs = []
  for (let i = -warmup; i < rounds; i++) {
    const rev = i % 2 !== 0
    const a = rev ? runBatch(after.live, 'now', plan) : runBatch(before.live, 'old', plan)
    const b = rev ? runBatch(before.live, 'old', plan) : runBatch(after.live, 'now', plan)
    assert.equal(a.checksum, b.checksum)
    if (i >= 0)
      pairs.push({
        order: rev ? 'BA' : 'AB',
        beforeMs: rev ? b.elapsed : a.elapsed,
        afterMs: rev ? a.elapsed : b.elapsed,
      })
  }
  const beforeMs = median(pairs.map((p) => p.beforeMs)),
    afterMs = median(pairs.map((p) => p.afterMs))
  const stats = {
    beforeMs,
    afterMs,
    speedup: beforeMs / afterMs,
    saving: 1 - afterMs / beforeMs,
    faster: pairs.filter((p) => p.beforeMs > p.afterMs).length,
  }
  console.log(label, stats)
  series[label] = { ...stats, pairs }
}
// Collect counts only after timing so instrumented objects do not affect JIT feedback.
for (const job of jobs) {
  job.oldCalls = countCalls(before.live, job.cfg, job.old)
  job.newCalls = countCalls(after.live, job.cfg, job.now)
  callsBefore += job.oldCalls
  callsAfter += job.newCalls
}
console.log({ callsBefore, callsAfter })
const result = {
  cpu: cpus()[0].model,
  runtime: process.version,
  arch: process.arch,
  platform: process.platform,
  baseline: before.version,
  protocol:
    'Common current routes, simultaneous starts. Baseline uses the 1.2.0 single start branch for both layouts.',
  current: after.version,
  configs: configs.length,
  frames,
  events,
  callsBefore,
  callsAfter,
  warmup,
  rounds,
  series,
  counts: jobs.map(({ cfg, oldCalls, newCalls }) => ({ ...cfg, oldCalls, newCalls })),
}
mkdirSync(target, { recursive: true })
writeFileSync(join(target, 'benchmark.json'), JSON.stringify(result, null, 2) + '\n')
