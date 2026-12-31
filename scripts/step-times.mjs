import { liveSimulation } from '../src/simulation/planner.ts'
import { modes } from '../src/simulation/scenes.ts'
import { scenarios } from '../src/simulation/encounters.ts'
import { mkdirSync, writeFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import assert from 'node:assert/strict'

const report = []
const stats = (all) => {
  const times = all.slice().sort((a, b) => a - b)
  const quantile = (p) => times[Math.ceil(times.length * p) - 1]
  return {
    samples: times.length,
    p50: quantile(0.5),
    p95: quantile(0.95),
    p99: quantile(0.99),
    max: times.at(-1),
  }
}
for (const mode of modes)
  for (const scenario of scenarios) {
    const cfg = { mode, scenario, count: 20, range: 18 }
    const setup = [],
      steady = [],
      formation = [],
      planning = []
    for (let i = -2; i < 8; i++) {
      const t = performance.now()
      const run = liveSimulation(cfg)
      if (i >= 0) setup.push(performance.now() - t)
      const ticks = []
      while (!run.done) {
        const begin = performance.now()
        run.step()
        const ms = performance.now() - begin
        if (i >= 0) ticks.push([run.time, ms])
      }
      assert.ok(run.latest.every((q) => q.phase === 'done'))
      // Reconstruct classifications *after* the run. A confirmation records
      // the time of the earlier actual solve, just after the state flood.
      const warnings = new Set(run.meetings.map((m) => m.time))
      const solves = new Set(run.meetings.map((m) => m.plannedAt))
      for (const [t, ms] of ticks) {
        if (warnings.has(t)) formation.push(ms)
        if (solves.has(t)) planning.push(ms)
        if (!warnings.has(t) && !solves.has(t)) steady.push(ms)
      }
    }
    report.push({
      ...cfg,
      setup: stats(setup),
      ordinaryStep: stats(steady),
      warningStep: stats(formation),
      replanningStep: stats(planning),
    })
  }
mkdirSync('.qa', { recursive: true })
writeFileSync(
  '.qa/step-times.json',
  JSON.stringify({ runtime: process.version, unit: 'ms', warmup: 2, runs: 8, report }, null, 2) + '\n',
)
console.table(
  report.map((r) => ({
    scene: r.mode,
    layout: r.scenario,
    setupMedian: r.setup.p50.toFixed(2),
    ordinaryP99: r.ordinaryStep.p99.toFixed(3),
    warningP95: r.warningStep.p95.toFixed(2),
    planningMedian: r.replanningStep.p50.toFixed(2),
    planningP95: r.replanningStep.p95.toFixed(2),
  })),
)
console.log('Node.js solver time in ms, 20 agents, 18 m, excluding the renderer')
