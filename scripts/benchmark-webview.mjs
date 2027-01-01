// Use an isolated copy of the release app. The instrumented page is paused.
// Time both implementations in the same WebView2, including worker messages.
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { resolve } from 'node:path'
import { writeFileSync, mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'

const port = Number(process.argv[2])
assert.ok(Number.isInteger(port) && port > 0 && port <= 65535)
const app = await chromium.connectOverCDP('http://127.0.0.1:' + port, { timeout: 12000 })
const ctx = app.contexts()[0]
const page = ctx.pages()[0] || (await ctx.waitForEvent('page', { timeout: 5000 }))
const errors = []
page.on('pageerror', (err) => errors.push(err.message))
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text())
})
const entry = resolve('planner-bench-entry.mjs')
const code = `
import { Transport } from './src/simulation/transport.ts'
import { liveSimulation, dt } from './src/simulation/planner.ts'
const transport=new Transport(()=>new Worker(window.benchWorkerUrl,{type:'module'}))
export async function measure(cfg, batch) {
  let last,groups,ticks,checks,calls=0,setup,closest
  const durations=[]
  const begin=performance.now()
  if (batch) {
    const {initial,token}=await transport.start(cfg,0)
    setup=performance.now()-begin
    const records=[]
    let state=initial
    while(!state.done){
      const before=performance.now()
      const next=await transport.step(cfg,token,state.tick,batch)
      for (const f of next)for(const [i,m] of f.updates)records[i]=m
      state=next.at(-1)
      durations.push(performance.now()-before)
      calls++
    }
    last=state.latest
    groups=records.length
    ticks=state.tick
    checks=state.checks
    closest=state.closest
  }else{
    const run=liveSimulation(cfg)
    setup=performance.now()-begin
    while(!run.done){
      const before=performance.now()
      run.step()
      durations.push(performance.now()-before)
    }
    last=run.latest
    groups=run.meetings.length
    ticks=Math.round(run.time/dt)
    checks=run.checks
    closest=run.closest
  }
  const total=performance.now()-begin
  if(!last.every(q=>q.phase==='done'))throw Error('Agent failed to arrive')
  durations.sort((a,b)=>a-b)
  return {total,setup,groups,ticks,checks,closest,calls,p50:durations[durations.length>>1],p99:durations[Math.ceil(durations.length*.99)-1],max:durations.at(-1)}
}
`
const median = (values) => {
  const a = values.toSorted((x, y) => x - y),
    m = a.length >> 1
  return (a[m] + a[a.length - 1 - m]) / 2
}
try {
  // The planner now starts in parallel with the opening artwork and may
  // predate the CDP connection. Attach before boot for both app versions.
  await page.waitForSelector('#app[data-running]', { state: 'attached', timeout: 60000 })
  await page.waitForSelector('#splash', { state: 'detached', timeout: 60000 })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#app[data-running=active]', { state: 'attached', timeout: 60000 })
  await page.waitForSelector('#splash', { state: 'detached', timeout: 60000 })
  await page.keyboard.press('Space')
  await page.waitForSelector('#app[data-running=paused]')
  const worker = page.workers().find((w) => w.url().includes('planner.worker'))
  assert.ok(worker, 'Missing desktop Rust worker')
  await page.evaluate((url) => {
    window.benchWorkerUrl = url
  }, worker.url())
  const bundle = await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'measure',
        resolveId(id) {
          if (id.replaceAll('\\', '/') === entry.replaceAll('\\', '/')) return entry
        },
        load(id) {
          if (id === entry) return code
        },
      },
    ],
    build: { write: false, minify: true, target: 'es2022', lib: { entry, name: 'bench', formats: ['iife'] } },
  })
  const script = bundle[0].output.find((x) => x.type === 'chunk').code
  await page.evaluate(script + '\nwindow.measurePlanner=bench.measure;void 0')
  await page.waitForSelector('#app.idle')
  const repeats = Number(process.env.PLANNER_ROUNDS || 7)
  const warmup = Number(process.env.PLANNER_WARMUP || 2)
  const batches = (process.env.PLANNER_BATCHES || '0,4,8').split(',').map(Number)
  const count = Number(process.env.PLANNER_COUNT || 20)
  const trial = process.env.PLANNER_TRIAL || ''
  assert.ok(/^[a-z0-9-]*$/i.test(trial))
  assert.ok(Number.isInteger(count) && count >= 4 && count <= 20)
  assert.ok(Number.isInteger(repeats) && repeats > 0 && Number.isInteger(warmup) && warmup >= 0)
  assert.ok(batches.every((n) => Number.isInteger(n) && n >= 0 && n <= 8))
  const cases = ['road', 'sea', 'forest'].flatMap((mode) =>
    ['chain', 'single'].map((scenario) => ({ mode, scenario, count, range: 18 })),
  )
  const records = cases.map((cfg) => ({ cfg, data: Object.fromEntries(batches.map((n) => [n, []])) }))
  const sums = Object.fromEntries(batches.map((n) => [n, []]))
  const warmupSums = []
  for (let r = -warmup; r < repeats; r++) {
    const seq = cases.map((_, i) => (i + r + cases.length * (warmup + 1)) % cases.length)
    const round = Object.fromEntries(batches.map((n) => [n, 0]))
    for (const i of seq) {
      const cfg = cases[i]
      const order = batches.map((_, k) => batches[(k + i + r + batches.length * 10) % batches.length])
      let reference
      for (const batch of order) {
        const row = await page.evaluate(([cfg, n]) => window.measurePlanner(cfg, n), [cfg, batch])
        reference ??= row
        for (const k of ['ticks', 'groups', 'checks']) assert.deepEqual(row[k], reference[k])
        assert.ok(Math.abs(row.closest - reference.closest) < 1e-7)
        if (r >= 0) records[i].data[batch].push(row)
        round[batch] += row.total
      }
    }
    if (r < 0) warmupSums.push(round)
    else for (const batch of batches) sums[batch].push(round[batch])
    console.log('round', r, JSON.stringify(round))
  }
  const summary = records.map(({ cfg, data }) => ({
    mode: cfg.mode,
    scenario: cfg.scenario,
    ...Object.fromEntries(
      batches.map((n) => [n ? 'wasm' + n : 'webviewJS', median(data[n].map((r) => r.total))]),
    ),
  }))
  const suite = Object.fromEntries(batches.map((n) => [n, median(sums[n])]))
  console.table(summary)
  console.log('suite median', JSON.stringify(suite))
  const browser = await page.evaluate(() => navigator.userAgent)
  mkdirSync('.qa/1.8.0', { recursive: true })
  writeFileSync(
    '.qa/1.8.0/webview-' + count + (trial ? '-' + trial : '') + '.json',
    JSON.stringify(
      { browser, count, warmup, repeats, batches, warmupSums, summary, suite, sums, records },
      null,
      2,
    ) + '\n',
  )
  assert.deepEqual(errors, [])
  await page.mouse.move(300, 150)
  await page
    .locator('[data-action=quit]')
    .click({ timeout: 5000 })
    .catch((e) => {
      if (!e.message.includes('closed')) throw e
    })
} finally {
  await app.close()
}
