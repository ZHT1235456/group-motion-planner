import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'

const rounds = process.argv.slice(2)
assert.ok(rounds.length && rounds.every((v) => /^\d+$/.test(v)), 'Provide one or more paired round numbers')
assert.equal(new Set(rounds).size, rounds.length, 'Repeated round')
const path = '.qa/1.8.0/'
const modes = ['road', 'sea', 'forest']
const focus = JSON.parse(readFileSync(path + 'frames-before-' + rounds[0] + '.json', 'utf8')).focus || ''
assert.ok(!focus || modes.includes(focus))
const keys = (focus ? [focus] : modes).flatMap((mode) =>
  ['chain', 'single'].map((scenario) => mode + '-' + scenario),
)
let screen
function read(label) {
  const result = JSON.parse(readFileSync(path + 'frames-' + label + '.json', 'utf8'))
  assert.equal(result.label, label)
  screen ??= result.screen
  assert.deepEqual(result.screen, screen)
  assert.equal(result.focus || '', focus)
  const counted = result.results.filter((r) => !r.warmup)
  const ids = (rows) => rows.map((r) => r.mode + '-' + r.scenario).sort()
  assert.deepEqual(ids(counted), (focus ? [...keys, ...keys] : keys).toSorted())
  assert.deepEqual(ids(result.results.filter((r) => r.warmup)), focus ? keys.toSorted() : [])
  for (const r of result.results) {
    assert.equal(r.actual.arrivals, '20 / 20')
    assert.equal(r.actual.rate, '4×')
    assert.equal(r.actual.range, '18 m')
    assert.equal(r.actual.groups, r.scenario === 'chain' ? 7 : r.mode === 'road' ? 4 : 3)
    assert.ok(r.times.length > 0 && r.times.every((v) => v >= 0 && Number.isFinite(v)))
  }
  return counted
}
function measure(rows) {
  const times = rows.flatMap((r) => r.times).toSorted((a, b) => a - b)
  const tasks = rows.flatMap((r) => r.tasks)
  const elapsed = times.reduce((t, v) => t + v, 0)
  const quantile = (q) => times[Math.ceil(q * times.length) - 1]
  return {
    missions: rows.length,
    frames: times.length,
    seconds: elapsed / 1000,
    fps: (1000 * times.length) / elapsed,
    p95: quantile(0.95),
    p99: quantile(0.99),
    max: times.at(-1),
    longTasks: tasks.length,
    longestTask: Math.max(0, ...tasks),
    over100ms: times.filter((t) => t > 100.5).length,
  }
}
function summarize(name) {
  const sets = rounds.map((round) => read(name + '-' + round))
  const combined = sets.flat()
  return {
    rounds: sets.map(measure),
    scenarios: Object.fromEntries(
      keys.map((key) => [key, measure(combined.filter((r) => r.mode + '-' + r.scenario === key))]),
    ),
    total: measure(combined),
  }
}
const before = summarize('before')
const after = summarize('after')
const table = [...keys, 'total'].map((key) => {
  const a = key === 'total' ? before.total : before.scenarios[key]
  const b = key === 'total' ? after.total : after.scenarios[key]
  return {
    key,
    oldFPS: a.fps.toFixed(2),
    newFPS: b.fps.toFixed(2),
    oldLongTasks: a.longTasks,
    newLongTasks: b.longTasks,
    oldMax: a.max.toFixed(1),
    newMax: b.max.toFixed(1),
  }
})
console.table(table)
writeFileSync(
  path + 'frames-summary-' + rounds.join('-') + '.json',
  JSON.stringify({ rounds, screen, focus, before, after }, null, 2) + '\n',
)
