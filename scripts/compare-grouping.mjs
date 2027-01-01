// Run both planners on the *same* unmodified 1.6.0 routes and static
// environments. Usage: node scripts/compare-grouping.mjs <1.6.0 root> [output]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { registerHooks } from 'node:module'
import assert from 'node:assert/strict'

const [source, output = '.qa/group-comparison'] = process.argv.slice(2)
assert.ok(source, 'Specify the root of the extracted 1.6.0 source archive')
const prior = resolve(source)
const current = fileURLToPath(new URL('../', import.meta.url))
const version = (root) => JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
assert.equal(version(prior), '1.6.0')
assert.notEqual(version(current), version(prior))
const file = (root, name) => pathToFileURL(join(root, 'src', 'simulation', name + '.ts')).href
const previous = await import(file(prior, 'planner'))
const { makeRoutes, environmentOf } = await import(file(prior, 'routes'))
const { modes, sizes, ranges, motionLimits } = await import(file(prior, 'scenes'))
const { scenarios } = await import(file(prior, 'encounters'))
// A route's environment is stored in a WeakMap in its defining module.
// Share that module too, so neither map guard sees unregistered routes.
const geometry = new Map(['routes', 'encounters'].map((name) => [file(current, name), file(prior, name)]))
const hook = registerHooks({
  resolve(specifier, ctx, next) {
    const result = next(specifier, ctx)
    return geometry.has(result.url) ? { ...result, url: geometry.get(result.url) } : result
  },
})
const next = await import(file(current, 'planner'))
const { barriers, margin, tolerance, reserve } = await import(file(current, 'barrier'))
const { insideEnvelope, clearsMap } = await import(file(current, 'constraints'))
const { limits } = await import(file(current, 'motion'))
hook.deregister()
const { dt } = previous
assert.equal(dt, next.dt)
const rows = []
const sum = (rows, f) => rows.reduce((n, v) => n + f(v), 0)
const rounded = (v) => Number(v.toFixed(9))

function measure(planner, cfg, routes) {
  const s = planner.liveSimulation(cfg, routes)
  const ctx = limits(cfg.mode, motionLimits(cfg.mode, cfg.range))
  assert.equal(s.routes, routes)
  assert.ok(s.latest.every((q) => q.speed === 0 && q.depart === 0))
  let idle = 0,
    stops = 0,
    checks = 0,
    gap = Infinity,
    certificate = Infinity
  while (!s.done) {
    const before = s.latest
    s.step()
    const frame = s.latest
    if (s.time === dt) assert.ok(frame.every((q) => q.speed > 0 && q.phase === 'travel'))
    for (let i = 0; i < frame.length; i++) {
      const x = before[i],
        y = frame[i]
      assert.ok(insideEnvelope(y, ctx) && clearsMap(routes[i], x.p, y.p, ctx))
      if (y.phase !== 'done' && y.speed < 1e-7) {
        if (x.speed >= 1e-7) stops++
        else idle++
      }
      for (let j = 0; j < i; j++) {
        const u = before[j],
          v = frame[j]
        gap = Math.min(gap, planner.separation(x.p, y.p, u.p, v.p) - 2 * ctx.spec.radius)
        certificate = Math.min(certificate, margin(barriers[cfg.mode], x, u, y, v))
        checks++
      }
    }
  }
  assert.ok(
    s.latest.every((q) => q.phase === 'done'),
    JSON.stringify(cfg),
  )
  assert.ok(gap >= reserve && certificate >= tolerance)
  assert.ok(Math.abs(gap + 2 * ctx.spec.radius - s.closest) < 1e-8)
  const confirmed = s.meetings.filter((m) => m.acknowledgedAt !== null)
  return {
    arrival_s: rounded(s.time),
    events: s.meetings.length,
    confirmed: confirmed.length,
    memberships: sum(s.meetings, (m) => m.members.length),
    confirmed_memberships: sum(confirmed, (m) => m.members.length),
    omitted: sum(s.meetings, (m) => (m.candidates ?? m.members).length - m.members.length),
    stops,
    stationary_agent_s: rounded(idle * dt),
    post_ack_s: rounded(sum(confirmed, (m) => m.commit - m.acknowledgedAt)),
    slot_wait_agent_s: rounded(sum(confirmed, (m) => sum(m.departures, (d) => d - m.commit))),
    gap_m: rounded(gap),
    certificate_m: rounded(certificate),
    pair_intervals: checks,
  }
}

for (const scenario of scenarios)
  for (const mode of modes) {
    for (const count of sizes)
      for (const range of ranges) {
        const cfg = { scenario, mode, count, range }
        const routes = makeRoutes(mode, count, scenario)
        assert.ok(routes.every((r) => environmentOf(r)?.chain === (scenario === 'chain')))
        const before = measure(previous, cfg, routes)
        const after = measure(next, cfg, routes)
        rows.push({ cfg, before, after })
      }
    console.log('PASS same missions and physical checks', scenario, mode, rows.length)
  }
assert.equal(rows.length, 306)
function stats(runs) {
  const total = (k) => sum(runs, (r) => r[k])
  return {
    mean_arrival_s: rounded(total('arrival_s') / runs.length),
    events: total('events'),
    confirmed: total('confirmed'),
    memberships: total('memberships'),
    confirmed_memberships: total('confirmed_memberships'),
    mean_confirmed_size: rounded(total('confirmed_memberships') / total('confirmed')),
    candidates_not_selected: total('omitted'),
    total_stops: total('stops'),
    stationary_agent_s: rounded(total('stationary_agent_s')),
    mean_post_ack_s: rounded(total('post_ack_s') / total('confirmed')),
    slot_wait_agent_s: rounded(total('slot_wait_agent_s')),
    min_gap_m: Math.min(...runs.map((r) => r.gap_m)),
    min_certificate_m: Math.min(...runs.map((r) => r.certificate_m)),
    pair_intervals: total('pair_intervals'),
  }
}
function compare(group) {
  return {
    tasks: group.length,
    faster: group.filter(({ before, after }) => after.arrival_s < before.arrival_s).length,
    slower: group.filter(({ before, after }) => after.arrival_s > before.arrival_s).length,
    unchanged: group.filter(({ before, after }) => after.arrival_s === before.arrival_s).length,
    more_stops: group.filter(({ before, after }) => after.stops > before.stops).length,
    more_memberships: group.filter(({ before, after }) => after.memberships > before.memberships).length,
    before: stats(group.map((r) => r.before)),
    after: stats(group.map((r) => r.after)),
  }
}
const report = {
  baseline: version(prior),
  candidate: version(current),
  missions: version(prior),
  overall: compare(rows),
}
for (const scenario of scenarios) report[scenario] = compare(rows.filter((x) => x.cfg.scenario === scenario))
mkdirSync(output, { recursive: true })
const headers = Object.keys(rows[0].before).flatMap((k) => ['before_' + k, 'after_' + k])
const lines = rows.map(({ cfg, before, after }) =>
  [...Object.values(cfg), ...Object.keys(before).flatMap((k) => [before[k], after[k]])].join(','),
)
writeFileSync(
  join(output, 'comparison.csv'),
  [['scenario', 'mode', 'count', 'range', ...headers].join(','), ...lines].join('\n') + '\n',
)
writeFileSync(join(output, 'comparison.json'), JSON.stringify(report, null, 2) + '\n')
console.log(report.overall)
