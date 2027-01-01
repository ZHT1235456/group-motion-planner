import { loadEngine } from './engine.ts'
import type { RequestMessage } from './engine.ts'

async function boot() {
  const path = import.meta.env.DEV
    ? '/src-tauri/target/wasm32-unknown-unknown/release/motion_planner.wasm'
    : '/planner.wasm'
  const response = await fetch(path)
  if (!response.ok) throw new Error('无法读取内置 Rust 规划器')
  return loadEngine(await response.arrayBuffer())
}
let ready: ReturnType<typeof boot> | undefined
self.onmessage = async ({ data: { id, request } }: MessageEvent<RequestMessage>) => {
  try {
    const run = await (ready ??= boot())
    const buffer = run(request)
    self.postMessage({ id, buffer }, { transfer: [buffer] })
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) })
  }
}
