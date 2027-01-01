import { dt, interpolate } from './planner.ts'
import type { Meeting, Options } from './planner.ts'
import type { Route } from './routes.ts'
import type { Tick } from './wire.ts'
import { Transport } from './transport.ts'

const planner = new Transport(
  () => new Worker(new URL('./planner.worker.ts', import.meta.url), { type: 'module' }),
)
// A bounded queue absorbs one round trip while WebGL draws the current
// interval. No seeking or full-run precomputation. Pausing stops requests.
// Publish a ledger change only when its physical tick is consumed.
export class NativeSimulation {
  readonly cfg: Options
  readonly routes: Route[]
  readonly meetings: Meeting[] = []
  private readonly token: number
  private previous: Tick
  private current: Tick
  private readonly ready: Tick[] = []
  private pending = false
  private failure?: Error
  private constructor(cfg: Options, routes: Route[], token: number, initial: Tick) {
    this.cfg = cfg
    this.routes = routes
    this.token = token
    this.current = this.previous = initial
    this.accept(initial)
  }
  static async create(cfg: Options, prior: Route[] = []) {
    const reuse = prior.slice(0, cfg.count)
    const { token, routes, initial } = await planner.start(cfg, reuse.length)
    return new NativeSimulation(cfg, reuse.concat(routes), token, initial)
  }
  get latest() {
    return this.current.latest
  }
  get time() {
    return this.current.tick * dt
  }
  get done() {
    return this.current.done
  }
  get checks() {
    return this.current.checks
  }
  get closest() {
    return this.current.closest
  }
  get closestTime() {
    return this.current.closestTime
  }
  private accept(next: Tick) {
    this.previous = this.current
    this.current = next
    for (const [i, m] of next.updates) this.meetings[i] = m
  }
  prepare(target: number, rate: number) {
    const tail = this.ready.at(-1) ?? this.current
    const missing = target - tail.tick * dt
    if (this.failure && missing > 1e-9) throw this.failure
    if (!this.pending && !this.failure && !tail.done && missing >= -dt * Math.ceil(rate) - 1e-9) {
      this.pending = true
      const count = Math.min(8, Math.max(4, Math.ceil(4 * rate)))
      void planner
        .step(this.cfg, this.token, tail.tick, count)
        .then((ticks) => {
          this.ready.push(...ticks)
        })
        .catch((err) => {
          this.failure = err instanceof Error ? err : new Error(String(err))
        })
        .finally(() => {
          this.pending = false
        })
    }
    return Math.min(target, tail.tick * dt)
  }
  advance(seconds: number) {
    while (this.ready.length && this.time + 1e-9 < seconds) this.accept(this.ready.shift()!)
    if (seconds + 1e-9 >= this.time) return this.latest
    return interpolate(
      this.previous.latest,
      this.latest,
      Math.max(0, Math.min(1, seconds / dt - this.previous.tick)),
    )
  }
}
