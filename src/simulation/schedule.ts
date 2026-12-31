import { waiting } from './body.ts'
import { resume } from './motion.ts'
import { dist2 } from './scenes.ts'
import { stopOptions, chooseStops, stopPair, unseenStop, maxBrakeVariants } from './stops.ts'
import type { Halt } from './stops.ts'
import type { Leg, Body } from './body.ts'
import {
  allowedShift,
  barriers,
  heldState,
  margin,
  physicsStep,
  tolerance,
  validTravel,
  releaseGap,
} from './barrier.ts'
import type { Barrier } from './barrier.ts'
import type { Context } from './motion.ts'
import type { Route } from './routes.ts'
import type { Point } from './scenes.ts'
import { clearsMap, insideEnvelope } from './constraints.ts'
import { samplePeriod as step, slotStride, lastSlot, releaseChecks } from './timing.ts'

export const slotSeconds = step * slotStride
const ticks = slotSeconds / physicsStep
export const clearanceFor = ({ spec, bound }: Context) => spec.radius * 2 + bound * step + releaseGap
export function releaseTrack(leg: Leg, route: Route, ctx: Context) {
  const track: Point[] = []
  let previous: Point | undefined
  for (let k = 0; k <= 2 * Math.ceil(leg.duration / step); k++) {
    const q = leg.at((k * step) / 2)
    if (!insideEnvelope(q, ctx) || !clearsMap(route, previous ?? q.p, q.p, ctx)) return
    previous = q.p
    if (k % 2 === 0) track.push(q.p)
  }
  return track
}

// Commit need not lie on a physical tick. Keep its fractional phase when
// reusing a pair decision across integer release offsets (Proposition 4).
export function timedTrack(leg: Leg, route: Route, ctx: Context, commit: number) {
  const phase = Math.floor(commit / physicsStep) * physicsStep - commit
  const path: Body[] = []
  for (let k = 0; k <= Math.ceil((leg.duration - phase) / physicsStep); k++) {
    const q = leg.at(Math.max(0, k * physicsStep + phase))
    const prev = path[k - 1]?.p ?? q.p
    if (
      !insideEnvelope(q, ctx) ||
      !validTravel(barriers[ctx.mode], prev, q.p) ||
      !clearsMap(route, prev, q.p, ctx)
    )
      return
    path.push(q)
  }
  return path
}

// Build a fresh, symmetric cache for one immutable group decision only.
export function pairScreen(paths: Body[][], c: Barrier, refined = false) {
  const cache = new Map<number, boolean>()
  let rejected = 0
  function allows(i: number, j: number, offset: number) {
    if (i > j) return query(j, i, -offset)
    return query(i, j, offset)
  }
  function query(i: number, j: number, offset: number) {
    const key = (i * paths.length + j) * (2 * lastSlot + 1) + offset + lastSlot
    const known = cache.get(key)
    if (known !== undefined) return known
    const ok = allowedShift(paths[i], paths[j], offset * ticks, c, refined)
    cache.set(key, ok)
    if (!ok) rejected++
    return ok
  }
  return {
    allows,
    get rejected() {
      return rejected
    },
    get tested() {
      return cache.size
    },
  }
}

// Rescan only the chosen offsets to record the actual minimum, its pair
// and time. This includes footprints of members that have already arrived.
function minimumRelease(paths: Body[][], slots: number[], c: Barrier, commit: number, refined: boolean) {
  let value = Infinity,
    first = -1,
    second = -1,
    tick = 0
  for (let j = 1; j < paths.length; j++)
    for (let i = 0; i < j; i++) {
      const a = paths[i],
        b = paths[j],
        u = slots[i] * ticks,
        v = slots[j] * ticks
      const end = Math.max(u + a.length - 1, v + b.length - 1)
      let x = heldState(a, -u),
        y = heldState(b, -v)
      for (let k = 0; k <= end; k++) {
        const X = heldState(a, k + 1 - u),
          Y = heldState(b, k + 1 - v)
        const m = margin(c, x, y, X, Y, refined)
        if (!(m >= tolerance)) return
        if (m < value) {
          value = m
          first = i
          second = j
          tick = k
        }
        x = X
        y = Y
      }
    }
  return { value, first, second, time: (Math.floor(commit / physicsStep) + tick) * physicsStep }
}

// Test the same nominal release offsets against a possible stop at the
// next decision. Only a failed joint response excludes an otherwise
// certified timing. This is a screen: the live guard also sees outsiders.
function releaseGuard(
  legs: Leg[],
  paths: Body[][],
  ctx: Context,
  routes: Route[],
  commit: number,
  range: number,
) {
  const c = barriers[ctx.mode],
    base = Math.floor(commit / physicsStep)
  const motions = legs.map((leg, i) => {
    const parked = paths[i][0]
    return resume({ leg: waiting(parked), parked, fraction: 1 }, 0, commit, leg, null)
  })
  // All incident pairs share one response per member at this decision.
  // Keep only the latest phase. Holding every historical brake would
  // retain thousands of full state arrays and integration closures.
  const cached: (Halt | undefined)[] = []
  const recent: number[] = []
  // A rejected schedule may only have changed one member's phase. Keep
  // a small record of the successful *default* pairs, never of a local
  // alternate brake that depended on who else was nearby. Equal local tick
  // and signed slot difference imply identical ticks on both fixed legs.
  const verified = legs.map((_, i) => Array.from({ length: i }, () => new Set<number>()))
  const limit = range ** 2
  function at(i: number, k: number) {
    const phase = Math.min(paths[i].length, Math.max(-2, k))
    if (phase !== recent[i]) {
      recent[i] = phase
      cached[i] = undefined
      const time = (base + phase) * physicsStep
      const options = stopOptions(motions[i], time, routes[i], ctx, step)
      for (let j = 0; j < maxBrakeVariants; j++) {
        const h = options(j)
        if (h && unseenStop(h, c, range)) {
          cached[i] = h
          break
        }
      }
    }
    return cached[i]
  }
  return (slots: number[]) => {
    const offsets = slots.map((s) => s * ticks)
    const total = Math.max(...paths.map((p, i) => p.length + offsets[i]))
    const active = motions.map((m, i) => ({
      ...m,
      depart: m.depart + offsets[i] * physicsStep,
      finish: m.finish + offsets[i] * physicsStep,
    }))
    for (let k = -(base % 2); k < total; k += 2) {
      const close = new Set<number>()
      let failed = false
      for (let i = 1; i < paths.length; i++)
        for (let j = 0; j < i; j++) {
          const u = k - offsets[i],
            v = k - offsets[j]
          if (u <= -2 && v <= -2) continue
          if (dist2(heldState(paths[i], u).p, heldState(paths[j], v).p) > limit) continue
          close.add(i)
          close.add(j)
          const pair = verified[i][j]
          const sample = u * (2 * lastSlot + 1) + slots[i] - slots[j]
          if (pair.has(sample)) continue
          const a = at(i, u),
            b = at(j, v)
          if (!a || !b || !stopPair(a, b, c)) failed = true
          else pair.add(sample)
        }
      if (!failed) continue
      const ids = [...close].sort((a, b) => a - b)
      const result = chooseStops(
        ids,
        active,
        routes,
        (base + k) * physicsStep,
        ctx,
        ids.map(() => step),
        undefined,
        range,
      )
      if (!result.stops) return result.conflict
    }
  }
}

export function solveSlots(legs: Leg[], ctx: Context, routes: Route[], commit: number, range?: number) {
  const tracks: Point[][] = []
  const paths: Body[][] = []
  for (let i = 0; i < legs.length; i++) {
    const track = releaseTrack(legs[i], routes[i], ctx)
    if (!track) return
    tracks.push(track)
    const path = timedTrack(legs[i], routes[i], ctx, commit)
    if (!path) return
    paths.push(path)
  }
  const rejected = releaseChecks(tracks, clearanceFor(ctx), ctx.bound)
  const n = legs.length,
    order = legs.map((_, i) => i)
  const orders: number[][] = []
  const seen = new Set<string>()
  // Try multiple deterministic priority orders, retaining the earliest
  // finishing valid local schedule. No information from outsiders is used.
  for (const list of [
    order,
    [...order].reverse(),
    [...order].sort((a, b) => legs[b].duration - legs[a].duration),
  ]) {
    for (let k = 0; k < n; k++) {
      const trial = list.slice(k).concat(list.slice(0, k))
      const signature = trial.join(',')
      if (!seen.has(signature)) {
        orders.push(trial)
        seen.add(signature)
      }
    }
  }
  const check = range === undefined ? null : releaseGuard(legs, paths, ctx, routes, commit, range)
  const excluded = new Set<string>()
  const key = (i: number, j: number, d: number) => (i < j ? [i, j, d].join(':') : [j, i, -d].join(':'))
  function search(refined: boolean) {
    const screen = pairScreen(paths, barriers[ctx.mode], refined)
    function earliest(i: number, slots: number[], placed: number[], count: number) {
      let wait = 0
      retry: while (wait <= lastSlot) {
        for (let u = 0; u < count; u++) {
          const j = placed[u]
          const skip = refined ? 0 : rejected(i, j, wait, slots[j])
          if (skip > 0) {
            wait += skip
            continue retry
          }
          // A failed derivative bound certifies no adjacent offset. Advance
          // exactly one slot, unlike the geometric exclusion intervals.
          if (excluded.has(key(i, j, wait - slots[j])) || !screen.allows(i, j, wait - slots[j])) {
            wait++
            continue retry
          }
        }
        return wait
      }
      return -1
    }
    for (let attempt = 0; attempt <= 96; attempt++) {
      let best = Infinity,
        selected: number[] | null = null
      for (const trial of orders) {
        const offsets = new Array<number>(n).fill(0)
        let cost = 0,
          duration = 0,
          ok = true
        for (let k = 0; k < n; k++) {
          const i = trial[k]
          const delay = earliest(i, offsets, trial, k)
          if (delay < 0) {
            ok = false
            break
          }
          offsets[i] = delay
          cost += delay * slotSeconds
          duration = Math.max(duration, legs[i].duration + delay * slotSeconds)
          if (duration + 0.03 * cost >= best) {
            ok = false
            break
          }
        }
        if (ok) {
          best = duration + 0.03 * cost
          selected = offsets
        }
      }
      // A cyclic priority sweep can miss a valid ordering at a narrow channel.
      // Backtrack over the next member to release, sharing the same pair cache.
      if (!selected) {
        const partial = new Array<number>(n).fill(-1)
        const placed: number[] = []
        let budget = 4096
        function tryOrder(): boolean {
          if (--budget < 0) return false
          if (placed.length === n) return true
          for (let i = 0; i < n; i++) {
            if (partial[i] >= 0) continue
            const delay = earliest(i, partial, placed, placed.length)
            if (delay < 0) continue
            partial[i] = delay
            placed.push(i)
            if (tryOrder()) return true
            placed.pop()
            partial[i] = -1
          }
          return false
        }
        if (tryOrder()) selected = partial
      }
      if (!selected) return
      const blocked = check?.(selected)
      if (blocked) {
        if (blocked.length !== 2) return
        const [i, j] = blocked
        excluded.add(key(i, j, selected[i] - selected[j]))
        continue
      }
      const limiting = minimumRelease(paths, selected, barriers[ctx.mode], commit, refined)
      if (!limiting) return
      return {
        stopRejected: excluded.size,
        shifts: selected.map((slot) => slot * slotSeconds),
        limiting,
        tested: screen.tested,
        rejected: screen.rejected,
        refined,
      }
    }
  }
  return search(false) ?? search(true)
}
