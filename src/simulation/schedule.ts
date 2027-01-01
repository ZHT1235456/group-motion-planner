import { waiting } from './body.ts'
import { resume } from './motion.ts'
import { comparePosition, dist2 } from './scenes.ts'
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
  // Canonicalise the entire search, including the brake guard and its
  // conflict witnesses. Only the public result uses the caller's order.
  const starts = legs.map((leg) => leg.at(0).p)
  const ids = legs.map((_, i) => i).sort((a, b) => comparePosition(starts[a], starts[b]))
  const plan = schedule(
    ids.map((i) => legs[i]),
    ctx,
    ids.map((i) => routes[i]),
    commit,
    range,
  )
  if (!plan) return
  const shifts = new Array<number>(ids.length)
  ids.forEach((id, i) => (shifts[id] = plan.shifts[i]))
  const { first, second } = plan.limiting
  return { ...plan, shifts, limiting: { ...plan.limiting, first: ids[first], second: ids[second] } }
}

function schedule(legs: Leg[], ctx: Context, routes: Route[], commit: number, range?: number) {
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
  const longest = order.slice().sort((a, b) => legs[b].duration - legs[a].duration)
  for (const list of [order, [...order].reverse(), longest, [...longest].reverse()]) {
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
  // Pair and signed slot offset fit exactly in an integer. Do not allocate
  // a string for every compatibility query in the inner priority search.
  const excluded = new Set<number>()
  const key = (i: number, j: number, d: number) =>
    (i < j ? i * n + j : j * n + i) * (2 * lastSlot + 1) + lastSlot + (i < j ? d : -d)
  function search(refined: boolean) {
    const screen = pairScreen(paths, barriers[ctx.mode], refined)
    function earliest(i: number, slots: number[], placed: number[], count: number, wait = 0) {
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
          if (
            (excluded.size && excluded.has(key(i, j, wait - slots[j]))) ||
            !screen.allows(i, j, wait - slots[j])
          ) {
            wait++
            continue retry
          }
        }
        return wait
      }
      return -1
    }
    for (let attempt = 0; attempt <= 96; attempt++) {
      let best = Infinity
      let selected: number[] | undefined
      let priority: number[] | undefined
      function evaluate(trial: number[]) {
        const offsets = new Array<number>(n).fill(0)
        let cost = 0,
          duration = 0
        for (let k = 0; k < n; k++) {
          const i = trial[k]
          const delay = earliest(i, offsets, trial, k)
          if (delay < 0) return
          offsets[i] = delay
          cost += delay
          duration = Math.max(duration, legs[i].duration + delay * slotSeconds)
          if (duration + 0.03 * cost * slotSeconds >= best) return
        }
        best = duration + 0.03 * cost * slotSeconds
        selected = offsets
        priority = trial
      }
      for (const trial of orders) evaluate(trial)
      // A feasible cyclic order need not minimise the cost. Try moving one
      // member in the best order, keeping the pair cache for this snapshot.
      for (let pass = 0; n > 3 && priority && pass < 2; pass++) {
        const seed: number[] = priority
        for (let i = 0; i < n; i++)
          for (let j = 0; j < n; j++) {
            if (i === j) continue
            const candidate = seed.slice()
            candidate.splice(j, 0, candidate.splice(i, 1)[0])
            evaluate(candidate)
          }
        if (seed === priority) break
      }
      // Search beyond the seed even when it is feasible. Once a prefix
      // is fixed, adding members can only delay each remaining first slot.
      // Equivalent prefixes share a key. A finite budget limits large groups.
      if (n > 3 || !selected) {
        const partial = new Array<number>(n).fill(-1)
        const placed: number[] = []
        const visited = new Set<string>()
        const budget = n <= 8 || !selected ? 4096 : 768
        function improve(cost: number, duration: number, earliestParent: number[]) {
          if (visited.size >= budget) return
          const state = partial.join(',')
          if (visited.has(state)) return
          visited.add(state)
          let lowerCost = cost,
            lowerTime = duration
          const floor = new Array<number>(n)
          for (const i of longest) {
            if (partial[i] >= 0) continue
            const delay = earliest(i, partial, placed, placed.length, earliestParent[i])
            if (delay < 0) return
            floor[i] = delay
            lowerCost += delay
            lowerTime = Math.max(lowerTime, legs[i].duration + delay * slotSeconds)
            if (lowerTime + 0.03 * lowerCost * slotSeconds >= best) return
          }
          if (placed.length === n) {
            const score = duration + 0.03 * cost * slotSeconds
            if (score < best) {
              best = score
              selected = partial.slice()
            }
            return
          }
          for (const i of longest) {
            if (partial[i] >= 0) continue
            const delay = floor[i]
            partial[i] = delay
            placed.push(i)
            improve(cost + delay, Math.max(duration, legs[i].duration + delay * slotSeconds), floor)
            placed.pop()
            partial[i] = -1
            if (visited.size >= budget || lowerTime + 0.03 * lowerCost * slotSeconds >= best) break
          }
        }
        improve(0, 0, new Array(n).fill(0))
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
