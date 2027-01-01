// Exercise delayed / stale replies independently of the display's refresh rate.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadEngine } from '../src/simulation/engine.ts'
import { liveSimulation, dt } from '../src/simulation/planner.ts'
import { readPacket } from '../src/simulation/wire.ts'

const bytes = readFileSync('src-tauri/target/wasm32-unknown-unknown/release/motion_planner.wasm')
const evaluate = await loadEngine(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length))
const cfg = { mode: 'road', scenario: 'chain', range: 18, count: 6 }
const init = () => evaluate({ token: 7, cfg, reuse: 0 })
const first = init()
assert.equal(readPacket(first, 'road', 6).ticks[0].tick, 0)
assert.throws(() => readPacket(first.slice(0, -8), 'road', 6))
assert.throws(() => readPacket(first, 'road', 5))
assert.throws(() => evaluate({ token: 5, tick: 0, count: 4 }))
assert.throws(() => evaluate({ token: 7, tick: 2, count: 4 }))
assert.throws(() => evaluate({ token: 7, tick: 0, count: 9 }))
assert.throws(() => evaluate({ token: 7, cfg: { ...cfg, count: 21 }, reuse: 0 }))
assert.throws(() => evaluate({ token: 7, cfg: { ...cfg, range: 0 }, reuse: 0 }))
const step = evaluate({ token: 7, tick: 0, count: 1 })
assert.equal(readPacket(step, 'road', 6).ticks[0].tick, 1)

const replies = []
globalThis.Worker = class TestWorker {
  postMessage({ id, request }) {
    const buffer = evaluate(request)
    replies.push(() => this.onmessage({ data: { id, buffer } }))
  }
}
const { NativeSimulation } = await import('../src/simulation/native.ts')
const deliver = async (index = 0) => {
  assert.ok(replies[index])
  replies.splice(index, 1)[0]()
  await new Promise((resolve) => setImmediate(resolve))
}
async function reset(cfg, prior) {
  const pending = NativeSimulation.create(cfg, prior)
  await deliver(replies.length - 1)
  return pending
}
const old = await reset(cfg)
assert.equal(old.prepare(0.04, 1), 0)
assert.equal(old.prepare(0.12, 1), 0)
assert.equal(replies.length, 1)
const run = await reset({ ...cfg, count: 7 }, old.routes)
assert.equal(run.routes[0], old.routes[0])
assert.equal(run.routes.length, 7)
await deliver() // Old reply arrives after the new run.
assert.equal(run.time, 0)
assert.equal(run.latest.length, 7)
assert.equal(run.meetings.length, 0)
const ref = liveSimulation(run.cfg)
let time = 0,
  n = 0
while (!run.done && n < 5000) {
  const rate = [0.5, 1, 1.5, 2, 4][Math.floor(n / 40) % 5]
  const goal = time + (n % 4 === 0 ? 0.06 : 0.0167) * rate
  const current = run.prepare(goal, rate)
  const a = run.advance(current)
  const b = ref.advance(current)
  assert.equal(run.time, ref.time)
  assert.deepEqual(run.checks, ref.checks)
  assert.equal(run.meetings.length, ref.meetings.length)
  for (const [i, q] of a.entries()) {
    assert.equal(q.phase, b[i].phase)
    assert.equal(q.group, b[i].group)
    assert.ok(Math.abs(q.p.x - b[i].p.x) + Math.abs(q.p.z - b[i].p.z) < 1e-7)
  }
  if (replies.length) {
    const pause = run.time
    const history = run.meetings.length
    await deliver()
    // A completed calculation while paused must not advance physical time.
    assert.equal(run.time, pause)
    assert.equal(run.meetings.length, history)
    assert.deepEqual(run.advance(current), a)
  }
  time = current
  n++
}
assert.ok(run.done && ref.done)
assert.ok(run.meetings.length >= 3)
assert.equal(run.time, ref.time)
assert.ok(run.latest.every((q) => q.phase === 'done'))
assert.equal(replies.length, 0)
console.log(
  'PASS worker packet integrity, stale / delayed replies, pause, reset, changing rates and interpolation',
  n,
  'draws',
  Math.round(run.time / dt),
  'steps',
)
