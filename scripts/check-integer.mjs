// Certify the finite binary64 state tables on a dyadic lattice. No call
// to the planner's certificate, near/far filter or collision diagnostic.
// Usage: node scripts/check-integer.mjs output-dir [another source root]
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const desktop = process.argv[3] === '--wasm'
const source = resolve(
  (desktop ? undefined : process.argv[3]) || fileURLToPath(new URL('../', import.meta.url)),
)
const target = resolve(process.argv[2] || '.qa/integer')
const version = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8')).version
const src = existsSync(join(source, 'src', 'simulation')) ? join(source, 'src') : source
const { liveSimulation, dt } = desktop
  ? { liveSimulation: (await import('./engine-adapter.mjs')).liveEngine, dt: 0.05 }
  : await import(pathToFileURL(join(src, 'simulation', 'planner.ts')).href)
assert.equal(dt, 0.05)
const S = 2n ** 36n,
  K = 8640000n,
  unit = S * K
const round = (x) => {
  if (!Number.isFinite(x) || Math.abs(x) > 256) throw Error('state too large for the conversion check')
  // The input is a finite binary64. Scaling by a power of two is exact here.
  return BigInt(Math.round(x * 2 ** 36))
}
const encode = (p) => [round(p.x), round(p.y), round(p.z)]
const flat = (q) => [
  encode(q.p),
  encode(q.velocity),
  q.drive.kind === 'forest' ? encode(q.drive.thrust) : null,
]
const min = (a, b) => (a < b ? a : b)
const abs = (x) => (x < 0n ? -x : x)
const diff = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (x, y) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2]
function isqrt(u) {
  // The floating square root is a hint only. Both inequalities are exact.
  let l = BigInt(Math.floor(Math.sqrt(Number(u))))
  while (l * l > u) l--
  while ((l + 1n) * (l + 1n) <= u) l++
  return l
}
function project(X, l, Z) {
  if (abs(Z[0]) + abs(Z[1]) + abs(Z[2]) > 8n * l) throw Error('projection guard')
  const p = dot(X, Z)
  // Direction error < 4/l. Position, velocity or thrust difference error
  // < 2/S. One extra unit covers truncation towards zero in either sign.
  return [p / (p < 0n ? l : l + 1n) - 35n, p / (p < 0n ? l + 1n : l) + 35n]
}
const constants = { road: [429n, 1020n, 0n], sea: [433n, 1260n, 0n], forest: [229n, 1962n, 10n] }
function policy(mode) {
  const [D, A, J] = constants[mode] // D and A in hundredths. J in SI.
  const lo = (D * S) / 100n,
    hi = lo + 1n
  const pen = J
    ? S * (A * (K / 320000n) + J * (K / 12800n + K / 1920n + K / 1728n))
    : S * A * (K / 320000n + K / 24000n + K / 14400n)
  return function bound(a, b, c, d) {
    const X = diff(a[0], b[0]),
      l = isqrt(dot(X, X))
    if (l <= 2n) throw Error('coincident centres')
    const [y, Y] = project(X, l, diff(c[0], d[0]))
    const [w, W] = project(X, l, diff(a[1], b[1])),
      [u, U] = project(X, l, diff(c[1], d[1]))
    const b0 = l - 2n - hi,
      B0 = l + 3n - lo,
      b1 = y - hi,
      B1 = Y - lo
    const physical = min(b0, b1) * K + unit / 20n
    // For q in [0,11/20], the minimum of C is attained at one endpoint.
    const C = min(b1 * K, (20n * b1 - 11n * B0) * (K / 9n))
    let entry = min(b0 * K, b0 * K + w * (K / 12n))
    let lower = min(b0, b1) * K - pen,
      upper = min(B0, B1) * K - pen
    if (J) {
      const [z, Z] = project(X, l, diff(a[2], b[2])),
        [h, H] = project(X, l, diff(c[2], d[2]))
      entry = min(entry, b0 * K + w * (K / 6n) + z * (K / 144n))
      lower += min(w, u) * (K / 4n) + (z + h) * (K / 96n)
      upper += min(W, U) * (K / 4n) + (Z + H) * (K / 96n)
    } else {
      lower += (w + u) * (K / 12n)
      upper += (W + U) * (K / 12n)
    }
    return { entry, lower, upper, C, physical, m: min(entry, min(C, lower)) }
  }
}
const keys = ['entry', 'lower', 'C', 'physical', 'm']
function empty() {
  return Object.fromEntries(keys.map((key) => [key, 1000n * unit]))
}
function summarize(values) {
  const out = {}
  for (const key of keys) {
    const t = values[key]
    // Downward-rounded decimal presentation. Comparisons use exact units.
    const digits = (t >= 0n ? t * 1000000000n : t * 1000000000n - unit + 1n) / unit
    out[key] =
      (digits < 0n ? '-' : '') +
      String(abs(digits) / 1000000000n) +
      '.' +
      String(abs(digits) % 1000000000n).padStart(9, '0')
  }
  return out
}
const rows = [],
  failures = [],
  summary = {}
mkdirSync(target, { recursive: true })
for (const mode of ['road', 'sea', 'forest']) {
  const verify = policy(mode)
  const overall = empty()
  let total = 0,
    failed = 0
  for (const scenario of ['chain', 'single'])
    for (let count = 4; count <= 20; count++)
      for (const range of [14, 18, 22]) {
        const cfg = { mode, scenario, count, range }
        const sim = liveSimulation(cfg),
          sha = createHash('sha256')
        const data = new Float64Array(count * (mode === 'forest' ? 9 : 6))
        function next() {
          let k = 0
          for (const q of sim.latest)
            for (const p of [q.p, q.velocity, q.drive.thrust])
              if (p) {
                data[k++] = p.x
                data[k++] = p.y
                data[k++] = p.z
              }
          assert.equal(k, data.length)
          sha.update(data)
          return sim.latest.map(flat)
        }
        let prev = next(),
          steps = 0,
          bad = 0
        const minima = empty()
        while (!sim.done) {
          sim.step()
          const frame = next()
          for (let i = 1; i < count; i++)
            for (let j = 0; j < i; j++) {
              const r = verify(prev[i], prev[j], frame[i], frame[j])
              for (const key of keys) if (r[key] < minima[key]) minima[key] = r[key]
              if (r.m * 10000000n < unit) {
                // An ambiguous interval is never interpreted as failure or success.
                assert.ok(r.upper < 0n && r.entry > 0n && r.C > 0n, 'undecided interval')
                failures.push({
                  ...cfg,
                  step: steps,
                  i: j + 1,
                  j: i + 1,
                  highestUpperUnits: r.upper.toString(),
                })
                bad++
              }
            }
          prev = frame
          steps++
        }
        assert.ok(sim.latest.every((q) => q.phase === 'done'))
        for (const key of keys) overall[key] = min(overall[key], minima[key])
        const countPairs = (steps * count * (count - 1)) / 2
        total += countPairs
        failed += bad
        rows.push({
          ...cfg,
          steps,
          checked: countPairs,
          negative: bad,
          ...summarize(minima),
          sha256: sha.digest('hex'),
        })
      }
  assert.ok(overall.entry > 0n && overall.C > 0n)
  if (version === '1.5.0') {
    assert.ok(overall.m * 50n > unit)
    assert.ok(overall.physical * 100n > 44n * unit)
  }
  summary[mode] = { checked: total, negative: failed, ...summarize(overall) }
  console.log(mode, summary[mode])
}
assert.equal(rows.length, 306)
assert.equal(failures.length, version === '1.4.0' ? 89 : 0)
function csv(name, keys, rows) {
  writeFileSync(
    join(target, name + '.csv'),
    [keys.join(','), ...rows.map((r) => keys.map((k) => r[k]).join(','))].join('\n') + '\n',
  )
}
csv('bounds', Object.keys(rows[0]), rows)
csv('negative', ['mode', 'scenario', 'count', 'range', 'step', 'i', 'j', 'highestUpperUnits'], failures)
writeFileSync(
  join(target, 'report.json'),
  JSON.stringify(
    {
      version,
      engine: desktop ? 'rust-wasm' : 'typescript',
      scale: S.toString(),
      unit: unit.toString(),
      summary,
    },
    null,
    2,
  ) + '\n',
)
console.log(
  'PASS all integer enclosures',
  version,
  rows.length,
  'tasks,',
  failures.length,
  'negative highest-order bounds',
)
