import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync, mkdirSync } from 'node:fs'
import { cpus } from 'node:os'
import { liveSimulation, dt } from '../src/simulation/planner.ts'
import { modes } from '../src/simulation/scenes.ts'
import { scenarios } from '../src/simulation/encounters.ts'

const options = modes.flatMap((mode) =>
  scenarios.map((scenario) => ({ mode, scenario, count: 20, range: 18 })),
)
const repeats = Number(process.argv[2] || 12)
assert.ok(Number.isInteger(repeats) && repeats >= 2)
const exe = 'src-tauri/target/release/examples/measure' + (process.platform === 'win32' ? '.exe' : '')
const measureJS = (cfg) => {
  const elapsed = []
  const start = performance.now()
  const run = liveSimulation(cfg)
  const setup = performance.now() - start
  while (!run.done) {
    const before = performance.now()
    run.step()
    elapsed.push(performance.now() - before)
  }
  const total = performance.now() - start
  assert.ok(run.latest.every((x) => x.phase === 'done'))
  const warning = [],
    planning = [],
    ordinary = []
  const warnings = new Set(run.meetings.map((m) => m.time))
  const solves = new Set(run.meetings.map((m) => m.plannedAt))
  for (const [k, ms] of elapsed.entries()) {
    const t = (k + 1) * dt
    if (warnings.has(t)) warning.push(ms)
    if (solves.has(t)) planning.push(ms)
    if (!warnings.has(t) && !solves.has(t)) ordinary.push(ms)
  }
  return {
    setup,
    total,
    ordinary,
    warning,
    planning,
    ticks: elapsed.length,
    groups: run.meetings.length,
    checks: run.checks,
  }
}
const strategies = {
  ts: (cases) => cases.map(measureJS),
  rust: (cases) =>
    JSON.parse(execFileSync(exe, [JSON.stringify(cases)], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })),
}
function stats(times) {
  const sorted = times.toSorted((a, b) => a - b)
  const q = (p) => sorted[Math.ceil(p * sorted.length) - 1]
  const mid = Math.floor(sorted.length / 2)
  return {
    n: sorted.length,
    p50: (sorted[mid] + sorted[sorted.length - 1 - mid]) / 2,
    p95: q(0.95),
    p99: q(0.99),
    max: sorted.at(-1),
  }
}
const records = options.map((cfg) => ({ cfg, ts: [], rust: [] }))
const sums = { ts: [], rust: [] },
  warmup = 3
for (let r = -warmup; r < repeats; r++) {
  const indices = options.map((_, i) => (i + r + options.length) % options.length)
  const cases = indices.map((i) => options[i])
  for (const name of r % 2 ? ['rust', 'ts'] : ['ts', 'rust']) {
    const result = strategies[name](cases)
    if (r < 0) continue
    sums[name].push(result.reduce((s, x) => s + x.total, 0))
    for (const [j, x] of result.entries()) records[indices[j]][name].push(x)
  }
}
const summary = records.map(({ cfg, ts, rust }) => {
  for (const batch of [ts, rust])
    for (const item of batch) {
      for (const k of ['ticks', 'groups', 'checks']) assert.deepEqual(item[k], ts[0][k])
      for (const k of ['ordinary', 'warning', 'planning']) assert.equal(item[k].length, ts[0][k].length)
    }
  const compute = (a) =>
    Object.fromEntries(
      ['setup', 'total', 'ordinary', 'warning', 'planning'].map((k) => [
        k,
        stats(a.flatMap((row) => row[k])),
      ]),
    )
  const a = compute(ts),
    b = compute(rust)
  return { cfg, ts: a, rust: b, speedup: a.total.p50 / b.total.p50 }
})
const report = {
  cpu: cpus()[0].model,
  node: process.version,
  rust: execFileSync('rustc', ['-V'], { encoding: 'utf8' }).trim(),
  warmup,
  repeats,
  unit: 'ms',
  summary,
  suite: { ts: stats(sums.ts), rust: stats(sums.rust), speedup: stats(sums.ts).p50 / stats(sums.rust).p50 },
}
mkdirSync('.qa/1.8.0', { recursive: true })
writeFileSync('.qa/1.8.0/benchmark.json', JSON.stringify(report, null, 2) + '\n')
writeFileSync('.qa/1.8.0/timings.json', JSON.stringify({ records, sums }) + '\n')
console.table(
  summary.map(({ cfg: a, ts: j, rust: r, speedup: x }) => ({
    mode: a.mode,
    layout: a.scenario,
    JS: j.total.p50.toFixed(2),
    Rust: r.total.p50.toFixed(2),
    speedup: x.toFixed(2),
    jsReplan: j.planning.p50.toFixed(2),
    rsReplan: r.planning.p50.toFixed(2),
  })),
)
console.log(report.suite)
