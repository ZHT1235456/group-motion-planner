// Run the very same compiler output, ABI and decoder embedded in the desktop
// distribution, without graphics or any reliance on the TypeScript solver.
import { readFileSync } from 'node:fs'
import { loadEngine } from '../src/simulation/engine.ts'
import { readPacket } from '../src/simulation/wire.ts'
const bytes = readFileSync('src-tauri/target/wasm32-unknown-unknown/release/motion_planner.wasm')
const run = await loadEngine(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length))
let token = 0
export function* packets(cfg) {
  const id = ++token
  const read = (req) => readPacket(run({ token: id, ...req }), cfg.mode, cfg.count)
  let packet = read({ cfg, reuse: 0 })
  yield packet
  while (!packet.ticks.at(-1).done) {
    packet = read({ tick: packet.ticks.at(-1).tick, count: 4 })
    yield packet
  }
}
export function liveEngine(cfg) {
  function* states() {
    for (const packet of packets(cfg)) yield* packet.ticks
  }
  const source = states()
  let frame = source.next().value
  return {
    get latest() {
      return frame.latest
    },
    get done() {
      return frame.done
    },
    step() {
      if (!frame.done) frame = source.next().value
    },
  }
}
