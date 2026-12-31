import { curveFor } from '../simulation/curve.ts'
import type { Curve } from '../simulation/curve.ts'
import { V, mix } from '../simulation/scenes.ts'
import type { Mode, Point } from '../simulation/scenes.ts'
import type { Route } from '../simulation/routes.ts'
import type { Sample } from '../simulation/planner.ts'

// Store only the last few metres on screen. This keeps the wake attached to
// the physical hull through lateral drift and a change of plan. A developer
// jump with no intermediate samples uses the smoothed course for the gap.
export class Trail {
  curve: Curve
  private history: { s: number; p: Point }[] = []
  constructor(mode: Mode, route: Route) {
    this.curve = curveFor(mode, route)
  }
  push(q: Sample) {
    const h = this.history,
      last = h.at(-1)
    if (last && (q.s < last.s - 1e-7 || q.s - last.s > 2)) h.length = 0
    if (h.length && Math.abs(last!.s - q.s) < 1e-9) return
    while (h.length > 1 && h[1].s < q.s - 13) h.shift()
    if (h.length >= 2 && q.s - h[h.length - 2].s < 0.14) h.pop()
    h.push({ s: q.s, p: q.p })
  }
  at(s: number): Point {
    const h = this.history
    let lo = 0,
      hi = h.length - 1
    if (!h.length || s < h[0].s) return this.curve(s).p
    if (s >= h[hi].s) return h[hi].p
    while (hi - lo > 1) {
      const k = (hi + lo) >>> 1
      if (h[k].s <= s) lo = k
      else hi = k
    }
    return mix(h[lo].p, h[hi].p, (s - h[lo].s) / (h[hi].s - h[lo].s))
  }
  direction(s: number) {
    const a = this.at(Math.max(0, s - 0.25)),
      b = this.at(Math.max(0, s + 0.25))
    const d = Math.hypot(b.x - a.x, b.z - a.z)
    if (d < 1e-8) return this.curve(s).d
    return V((b.x - a.x) / d, (b.z - a.z) / d)
  }
}
