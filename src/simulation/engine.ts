import type { Options } from './planner.ts'

export type EngineRequest = { token: number } & (
  { cfg: Options; reuse: number } | { tick: number; count: number }
)
export type RequestMessage = { id: number; request: EngineRequest }
export type ResponseMessage = { id: number; buffer: ArrayBuffer } | { id: number; error: string }

type Exports = {
  memory: WebAssembly.Memory
  data(): number
  start(mode: number, scenario: number, count: number, range: number, reuse: number): number
  advance(tick: number, count: number): number
}

// All mutable solver data belongs to a single worker. The only memory
// shared with the caller is a transferred copy of the current reply.
export async function loadEngine(bytes: ArrayBuffer) {
  const { instance } = await WebAssembly.instantiate(bytes, {})
  const wasm = instance.exports as unknown as Exports
  let active: number | undefined
  function read(size: number) {
    const start = wasm.data()
    if (size < 0) throw new Error(new TextDecoder().decode(new Uint8Array(wasm.memory.buffer, start, -size)))
    return wasm.memory.buffer.slice(start, start + size)
  }
  return (req: EngineRequest) => {
    if ('cfg' in req) {
      const { mode, scenario, count, range } = req.cfg
      const result = read(
        wasm.start(
          ['road', 'sea', 'forest'].indexOf(mode),
          scenario === 'chain' ? 0 : 1,
          count,
          range,
          req.reuse,
        ),
      )
      active = req.token
      return result
    }
    if (req.token !== active) throw new Error('仿真已重置，原请求已失效')
    return read(wasm.advance(req.tick, req.count))
  }
}
