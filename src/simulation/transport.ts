import type { Options } from './planner.ts'
import type { EngineRequest, ResponseMessage } from './engine.ts'
import { readPacket } from './wire.ts'

export class Transport {
  private serial = 0
  private callbacks = new Map<number, { resolve: (bytes: ArrayBuffer) => void; reject: (e: Error) => void }>()
  private worker?: Worker
  private make: () => Worker
  constructor(make: () => Worker) {
    this.make = make
  }
  private open() {
    const w = this.make()
    w.onmessage = ({ data }: MessageEvent<ResponseMessage>) => {
      const next = this.callbacks.get(data.id)
      if (!next) return
      this.callbacks.delete(data.id)
      if ('error' in data) next.reject(new Error(data.error))
      else next.resolve(data.buffer)
    }
    w.onerror = w.onmessageerror = () => {
      w.terminate()
      this.worker = undefined
      for (const cb of this.callbacks.values()) cb.reject(new Error('规划线程无法响应'))
      this.callbacks.clear()
    }
    this.worker = w
    return w
  }
  private request(request: EngineRequest) {
    const worker = this.worker ?? this.open()
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const id = ++this.serial
      this.callbacks.set(id, { resolve, reject })
      try {
        worker.postMessage({ id, request })
      } catch (error) {
        this.callbacks.delete(id)
        reject(error)
      }
    })
  }
  async start(cfg: Options, reuse: number) {
    const token = ++this.serial
    const buffer = await this.request({ token, cfg, reuse })
    const { routes, ticks } = readPacket(buffer, cfg.mode, cfg.count)
    if (routes.length + reuse !== cfg.count || ticks.length !== 1 || ticks[0].tick !== 0)
      throw new Error('规划器没有返回初始状态')
    return { token, routes, initial: ticks[0] }
  }
  async step(cfg: Options, token: number, tick: number, count: number) {
    const buffer = await this.request({ token, tick, count })
    const packet = readPacket(buffer, cfg.mode, cfg.count)
    if (
      packet.routes.length ||
      packet.ticks.length > count ||
      packet.ticks.some((q, i) => q.tick !== tick + 1 + i)
    )
      throw new Error('规划器步序不连续')
    return packet.ticks
  }
}
