import type { Scenario } from './encounters.ts'
import { motionLimits, comparePosition, dist2, mix } from './scenes.ts'
import type { Mode, Point } from './scenes.ts'
import { checkAgentCount, makeRoutes } from './routes.ts'
import type { Route } from './routes.ts'
import { samplePeriod as step, nextCheck } from './timing.ts'
import { interpolateBody, InfeasibleTrajectory, waiting } from './body.ts'
import type { Body } from './body.ts'
import { bodyAt, positionAt, limits, initial, release, resume, hold, spliceError } from './motion.ts'
import type { Context, Motion, Stop } from './motion.ts'
import { solveSlots } from './schedule.ts'
import { flightJerk } from './profiles.ts'
import { clearsMap, insideEnvelope } from './constraints.ts'
import { barriers, heldState, margin, physicsStep, tolerance, validTravel } from './barrier.ts'

import { memberBits, componentsOf, hopsFrom, spread, link } from './radio.ts'
import {
  chooseStops,
  measureStops,
  separation,
  stopOptions,
  projectStop,
  unseenStop,
  maxBrakeVariants,
} from './stops.ts'
import type { Halt } from './stops.ts'
export { bitCount } from './radio.ts'
export { separation } from './stops.ts'
export const dt = physicsStep
export const decisionPeriod = step
export const phaseText = {
  travel: '自主运动',
  brake: '减速避让',
  relay: '传递停车通知',
  hold: '等待组员',
  share: '组内协商',
  queue: '等待通行',
  joint: '协同通行',
  done: '已抵达',
  blocked: '安全停车',
}
export type Phase = keyof typeof phaseText
export type Options = { mode: Mode; count: number; range: number; scenario?: Scenario }
export interface Sample extends Body {
  phase: Phase
  peers: number
  known: number
  group: number
  depart: number
  // Last complete physics interval, evaluated against all start neighbours.
  barrierPeer: number
  barrierMargin: number
}
export interface Meeting {
  conflict: Point
  trigger: 'clearance' | 'barrier' | 'reserve' | 'entry'
  // Times are physical seconds. Null denotes a stage not reached.
  notice: number[]
  receivedAt: number | null
  plannedAt: number | null
  acknowledgedAt: number | null
  hops: number
  stoppedOnly: boolean
  formation: { x: number; z: number; peers: number }[]
  time: number
  stop: number
  commit: number
  members: number[]
  candidates: number[]
  warning: number[]
  departures: number[]
  braking: number[]
  stops: Body[]
  stopTimes: number[]
  previous: number[]
  brakeGap: number
  barrier: {
    order: number
    brake: number
    release: number
    pair: number[]
    time: number
    stopRejected: number
    tested: number
    rejected: number
    refined: boolean
  }
}
export interface ScenePlan {
  cfg: Options
  routes: Route[]
}
export interface Run extends ScenePlan {
  frames: Sample[][]
  meetings: Meeting[]
  duration: number
  closest: number
  closestTime: number
}
const cl = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x))

function phase(m: Motion, t: number): Phase {
  if (m.noticeUntil !== undefined && t + 1e-9 < m.noticeUntil) return 'relay'
  if (t < m.stop) return 'brake'
  if (m.blocked) return 'blocked'
  if (t >= m.finish) return 'done'
  if (!m.event) return 'travel'
  if (t < m.event.stop) return 'hold'
  if (t < m.event.commit || m.event.acknowledgedAt === null) return 'share'
  if (t < m.depart) return 'queue'
  // At cruising speed, an agent may leave the temporary group.
  return t <= Math.max(...m.event.departures) || bodyAt(m, t).a > 1e-7 ? 'joint' : 'travel'
}

function stableEdges(ids: number[], frame: Sample[], stops: Halt[], range: number) {
  const edges = frame.map((_, i) => 1 << i)
  for (let i = 1; i < ids.length; i++)
    for (let j = 0; j < i; j++) {
      const a = ids[i],
        b = ids[j]
      if (!(frame[a].peers & (1 << b))) continue
      const x = stops[i].states,
        y = stops[j].states
      let stable = true
      for (let k = 1; k < Math.max(x.length, y.length); k++)
        if (dist2(heldState(x, k).p, heldState(y, k).p) > range * range) {
          stable = false
          break
        }
      if (stable) {
        edges[a] |= 1 << b
        edges[b] |= 1 << a
      }
    }
  return edges
}

function predictedConflict(
  members: number[],
  motions: Motion[],
  t: number,
  ctx: Context,
  heard: number[],
  affected = members,
) {
  const { spec, bound } = ctx
  // Keep original pair order and exact grid times, including the first
  // witness in a tie. Only materialize points that a pair actually needs.
  const event = motions[members[0]].event
  if (event && members.every((i) => motions[i].event === event)) return
  const limit = spec.radius * 2 + 0.29
  const limit2 = limit ** 2,
    closure = 2 * bound * step
  const tracks = new Array<Point[] | undefined>(members.length)
  function at(index: number, k: number) {
    const track = tracks[index] ?? (tracks[index] = [])
    if (track[k]) return track[k]
    return (track[k] = positionAt(motions[members[index]], t + k * step))
  }
  let first = Math.ceil(spec.horizon / step) + 1
  let conflict: { point: Point; pair: number[]; trigger: Meeting['trigger'] } | undefined
  for (let i = 1; i < members.length; i++)
    for (let j = 0; j < i; j++) {
      // Remote intent is usable only after both parties have received
      // this version, not merely learnt one another's task IDs.
      if (!(heard[members[i]] & (1 << members[j])) || !(heard[members[j]] & (1 << members[i]))) continue
      if (affected !== members && !affected.includes(members[i]) && !affected.includes(members[j])) continue
      const firstPlan = motions[members[i]],
        secondPlan = motions[members[j]]
      if ((firstPlan.blocked || firstPlan.finish <= t) && (secondPlan.blocked || secondPlan.finish <= t))
        continue
      const plan = firstPlan.event
      if (plan && plan === motions[members[j]].event) continue
      for (let k = 0; k < first;) {
        const a = at(i, k),
          b = at(j, k),
          d2 = dist2(a, b)
        if (d2 < limit2) {
          first = k
          conflict = { point: mix(a, b, 0.5), pair: [members[i], members[j]], trigger: 'clearance' }
          break
        }
        k += nextCheck(d2, limit, closure)
      }
    }
  if (conflict) return conflict
  // A geometrically separated approach may still lose its certificate.
  // Check before advancing so the local group can change the timing.
  const c = barriers[ctx.mode],
    limitSquared = c.limit ** 2
  // The original, longer geometric horizon still runs above. Screen an
  // independent approach over the nominal braking time plus one observation.
  // Flight includes ramping from positive acceleration and back to hover.
  // This is a trigger heuristic; every executed physical step is checked.
  const preview =
    spec.topSpeed / spec.accel + (ctx.mode === 'forest' ? (2 * spec.accel) / flightJerk : 0) + step
  let last = Math.ceil(preview / dt)
  for (let i = 1; i < members.length; i++)
    for (let j = 0; j < i; j++) {
      // Remote intent is usable only after both parties have received
      // this version, not merely learnt one another's task IDs.
      if (!(heard[members[i]] & (1 << members[j])) || !(heard[members[j]] & (1 << members[i]))) continue
      if (affected !== members && !affected.includes(members[i]) && !affected.includes(members[j])) continue
      const a = motions[members[i]],
        b = motions[members[j]]
      if (a.event && a.event === b.event) continue
      if ((a.blocked || a.finish <= t) && (b.blocked || b.finish <= t)) continue
      for (let k = 0; k < last;) {
        const now = t + k * dt
        const x = k % 2 === 0 ? at(i, k / 2) : positionAt(a, now)
        const y = k % 2 === 0 ? at(j, k / 2) : positionAt(b, now)
        const d2 = dist2(x, y)
        if (d2 > limitSquared) {
          k += nextCheck(d2, c.limit, 2 * c.maxTravel)
          continue
        }
        if (
          !(margin(c, bodyAt(a, now), bodyAt(b, now), bodyAt(a, now + dt), bodyAt(b, now + dt)) >= tolerance)
        ) {
          last = k
          conflict = { point: mix(x, y, 0.5), pair: [members[i], members[j]], trigger: 'barrier' }
          break
        }
        k++
      }
    }
  return conflict
}

// The two plans may come from different negotiations. Check their common
// exposure until the next observation. A settled neighbor remains occupied
// throughout the other agent's maneuver, including both end holds.
function compatible(a: Motion, b: Motion, t: number, ctx: Context) {
  const occupied = b.blocked || b.finish <= t
  const until = occupied
    ? Math.max(b.stop, a.blocked || !Number.isFinite(a.finish) ? a.stop : a.finish)
    : t + step
  const collides = ctx.spec.radius * 2 + 0.025
  let x = bodyAt(a, t),
    y = bodyAt(b, t)
  const count = occupied ? Math.ceil((until - t) / dt) + 1 : Math.round(step / dt)
  for (let k = 1; k <= count; k++) {
    const xx = bodyAt(a, t + k * dt),
      yy = bodyAt(b, t + k * dt)
    if (!(margin(barriers[ctx.mode], x, y, xx, yy) >= tolerance)) return false
    if (!(separation(x.p, xx.p, y.p, yy.p) > collides)) return false
    x = xx
    y = yy
  }
  return true
}

type Risk = { point: Point; pair: number[]; trigger: Meeting['trigger'] }
type Waiting = {
  event: Meeting
  messages?: number[]
  snap?: Body[]
  gathered?: number
  offer?: {
    time: number
    commit: number
    departures: number[]
    legs: ReturnType<typeof release>[]
    barrier: Meeting['barrier']
  }
}

const assembling = (m: Motion, t: number) =>
  // At the boundary itself, no interval of the new command has run yet.
  m.event && !m.blocked && (m.event.acknowledgedAt === null || t <= m.event.commit)

// A new command may start only on a decision boundary, after the last
// acknowledgement. Never invalidate the brake saved for the current interval.
function releaseBoundary(ackTick: number) {
  const stride = Math.round(decisionPeriod / dt)
  return (Math.floor(ackTick / stride) + 1) * stride * dt
}

// Advertised crossing, using only the approaching agent's current motion.
function approaches(moving: Motion, point: Point, t: number, ctx: Context, range: number, extra = 0) {
  const threshold = ctx.spec.radius * 2 + ctx.bound * step + 0.29 + extra
  const horizon = range / ctx.bound + ctx.spec.topSpeed / ctx.spec.accel
  for (let j = 0; j <= Math.ceil(horizon / step);) {
    const d = dist2(positionAt(moving, t + j * step), point)
    if (d <= threshold ** 2) return true
    j += nextCheck(d, threshold, ctx.bound * step)
  }
  return false
}

// A newly visible free mover approaching the group's crossing need not
// wait for an as-yet unknown release schedule. Ignore passing radio links.
function incoming(
  component: number[],
  frame: Sample[],
  motions: Motion[],
  t: number,
  ctx: Context,
  range: number,
): Risk | undefined {
  for (const q of component) {
    const moving = motions[q]
    if (frame[q].phase !== 'travel' || frame[q].speed < 1e-7) continue
    const now = frame[q].p,
      after = positionAt(moving, t + step)
    const seen = new Set<Meeting>()
    for (const i of component) {
      const old = motions[i].event
      if (
        !(frame[q].peers & (1 << i)) ||
        !old ||
        !assembling(motions[i], t) ||
        // At the release boundary the direct peer advertises an actual
        // trajectory. Let predictedConflict test it before the first step.
        // Merely crossing the old warning point later is not a conflict.
        (old.acknowledgedAt !== null && t >= old.commit) ||
        moving.event === old ||
        seen.has(old)
      )
        continue
      if (dist2(after, frame[i].p) >= dist2(now, frame[i].p)) continue
      seen.add(old)
      // The observed peer advertises the conflict location. Its future
      // controls and the unannounced departure order are not assumed.
      if (approaches(moving, old.conflict, t, ctx, range))
        return { point: old.conflict, pair: [i, q], trigger: 'entry' }
    }
  }
}

// The stable radio component is an upper bound on the group. Retain the
// warning pair, affected followers, whole unfinished negotiations, and a
// stable relay path for each of them. The real delayed brakes are checked
// again in reserveGroup, and the full component must still be able to stop.
function affectedGroup(
  ids: number[],
  graph: number[],
  risk: Risk,
  motions: Motion[],
  brakes: Motion[],
  heard: number[],
  t: number,
  ctx: Context,
  range: number,
) {
  if (ids.length <= 2 || !risk.pair.every((i) => ids.includes(i))) return ids
  const depths = hopsFrom(ids, graph, [risk.pair[0]])
  if (!depths) return ids
  const parents = new Map<number, number>()
  ids.forEach((id, j) => {
    const parent = ids.find((i, k) => graph[id] & (1 << i) && depths[k] === depths[j] - 1)
    if (parent !== undefined) parents.set(id, parent)
  })
  const needed = new Set<number>()
  function retain(id: number) {
    if (needed.has(id)) return
    needed.add(id)
    const parent = parents.get(id)
    if (parent !== undefined) retain(parent)
    if (assembling(motions[id], t)) motions[id].event!.members.forEach(retain)
  }
  risk.pair.forEach(retain)
  // An ongoing brake or an unreleased batch has no independent onward
  // trajectory. Keep the occupants of the crossing until they have cleared it.
  const approachBuffer = ctx.spec.topSpeed ** 2 / (2 * ctx.spec.accel)
  for (const j of ids) {
    if (
      assembling(motions[j], t) ||
      motions[j].depart > t ||
      approaches(motions[j], risk.point, t, ctx, range, approachBuffer)
    )
      retain(j)
  }
  const mixed = motions.slice()
  // Set iteration visits newly retained members too, including relays.
  for (const i of needed) {
    mixed[i] = brakes[i]
    for (const j of ids) {
      if (needed.has(j)) continue
      if (!(heard[i] & (1 << j)) || !(heard[j] & (1 << i))) continue
      const pair = [i, j]
      if (predictedConflict(pair, motions, t, ctx, heard) || predictedConflict(pair, mixed, t, ctx, heard))
        retain(j)
    }
  }
  return ids.filter((i) => needed.has(i))
}

// During preparation there is no release program, and no departure time.
function awaiting(h: Stop, t: number, event: Meeting, delay: number): Motion {
  return { ...hold(h, t), blocked: false, event, noticeUntil: t + delay }
}

function reserveGroup(
  ids: number[],
  frame: Sample[],
  motions: Motion[],
  routes: Route[],
  t: number,
  ctx: Context,
  range: number,
  risk: Risk,
  component: number[],
  meetings: Meeting[],
  edges: number[],
  fallback?: Halt[],
  candidates = ids,
) {
  const participants = memberBits(ids)
  const outside = component.filter((i) => !(participants & (1 << i)))
  const starts = risk.pair.filter((i) => ids.includes(i))
  if (!starts.length) return
  const layers = hopsFrom(ids, edges, starts)
  if (!layers) return
  // A pre-authorised fallback is already held locally. For a new warning
  // others carry out their old controls until the relay reaches them.
  const delays = layers.map((h) => (fallback ? 0 : h * dt))
  const stable = (stops: Halt[]) => {
    const graph = stableEdges(ids, frame, stops, range)
    const actual = hopsFrom(ids, graph, starts)
    // A multi-source warning can reach two disconnected halves. The
    // subsequent state and confirmation floods require a shared tree.
    if (starts.length > 1 && !hopsFrom(ids, graph, [ids[0]])) return false
    if (!actual || (!fallback && actual.some((h, i) => h > layers[i]))) return false
    return stops.every((s) => outside.every((i) => compatible(hold(s, t), motions[i], t, ctx)))
  }
  const stops = fallback ?? chooseStops(ids, motions, routes, t, ctx, delays, stable, range).stops
  if (!stops || (fallback && !stable(stops))) return
  const times = stops.map((s) => t + s.leg.duration)
  const stop = Math.max(...times)
  // A connected group of n members needs at most n-1 hops each way.
  // This deadline is provisional until a real stationary exchange completes.
  const commit = releaseBoundary(Math.ceil(stop / dt) + 2 * (ids.length - 1))
  const check = measureStops(stops, ctx)
  if (!(check.minimum >= tolerance)) return
  // Keep public records in display order; this order never selects a brake.
  const order = ids.map((_, j) => j).sort((a, b) => ids[a] - ids[b])
  const members = order.map((j) => ids[j])
  const event: Meeting = {
    members,
    candidates: candidates.slice().sort((a, b) => a - b),
    warning: risk.pair.slice(),
    time: t,
    stop,
    commit,
    conflict: risk.point,
    trigger: risk.trigger,
    formation: members.map((i) => ({
      x: frame[i].p.x,
      z: frame[i].p.z,
      peers: frame[i].peers & participants,
    })),
    departures: [],
    previous: members.map((i) => (motions[i].event ? meetings.indexOf(motions[i].event!) + 1 : 0)),
    braking: order.map((j) => stops[j].fraction),
    stops: order.map((j) => stops[j].parked),
    stopTimes: order.map((j) => times[j]),
    notice: order.map((j) => delays[j] + t),
    hops: 0,
    receivedAt: null,
    plannedAt: null,
    acknowledgedAt: null,
    stoppedOnly: false,
    brakeGap: check.gap,
    barrier: {
      order: barriers[ctx.mode].order,
      brake: check.minimum,
      release: NaN,
      pair: [],
      time: NaN,
      stopRejected: 0,
      rejected: 0,
      tested: 0,
      refined: false,
    },
  }
  const base = stops.map((s, i) => awaiting(s, t, event, delays[i]))
  return { event, base, ids }
}

// Never extrapolate a future group state into a release. Once everyone
// has actually stopped, exchange a fresh snapshot and subsequently the
// readiness of each member. Each round only uses last tick's messages.
function advanceMeeting(
  w: Waiting,
  t: number,
  frame: Sample[],
  routes: Route[],
  ctx: Context,
  range: number,
) {
  const m = w.event,
    ids = m.members,
    mask = memberBits(ids)
  if (t < m.stop) return { wait: w }
  if (!ids.every((i) => frame[i].speed < 1e-7 && Math.abs(frame[i].w) < 1e-7)) throw new Error('组员尚未停稳')
  // Keep kinematics only. Restoring a Sample would roll back the current
  // radio graph and the task IDs collected during the exchange.
  const snap =
    w.snap ??
    ids.map((i) => {
      const { s, w, a, p, velocity, speed, yaw, drive } = frame[i]
      return { s, w, a, p, velocity, speed, yaw, drive }
    })
  if (!ids.every((i, k) => spliceError(frame[i], snap[k]) < 1e-7)) throw new Error('协商状态与当前状态不一致')
  const edges = frame.map((q) => q.peers)
  const initial = frame.map((_, i) => 1 << i)
  const messages = w.messages ? spread(ids, edges, w.messages) : initial
  if (!ids.every((i) => (messages[i] & mask) === mask))
    return { wait: { ...w, messages, snap, gathered: w.gathered ?? t } }
  if (w.offer) {
    const { departures, legs, barrier, time, commit } = w.offer
    if (t >= commit) throw new Error('放行确认未赶上共同执行时刻')
    const update: Meeting = {
      ...m,
      commit,
      departures,
      barrier,
      plannedAt: time,
      receivedAt: time,
      acknowledgedAt: t,
      hops: Math.round((time - w.gathered!) / dt),
      stops: snap,
    }
    const base = ids.map((_, j) =>
      resume(
        { leg: waiting(snap[j]), parked: snap[j], fraction: m.braking[j] },
        t,
        departures[j],
        legs[j],
        update,
      ),
    )
    return { update, base }
  }
  try {
    // All members are now stopped. The second flood runs on the same
    // graph. A replacement discards both the offer and its confirmation.
    const hops = Math.round((t - w.gathered!) / dt)
    const commit = releaseBoundary(Math.round(t / dt) + hops)
    const legs = ids.map((id, j) => release(routes[id], ctx, snap[j]))
    const plan = solveSlots(
      legs,
      ctx,
      ids.map((i) => routes[i]),
      commit,
      range,
    )
    if (plan) {
      const departures = plan.shifts.map((v) => commit + v)
      const barrier = {
        ...m.barrier,
        release: plan.limiting.value,
        pair: [ids[plan.limiting.first], ids[plan.limiting.second]],
        time: plan.limiting.time,
        stopRejected: plan.stopRejected,
        rejected: plan.rejected,
        tested: plan.tested,
        refined: plan.refined,
      }
      return {
        wait: {
          event: m,
          snap,
          gathered: w.gathered,
          messages: initial,
          offer: { time: t, commit, departures, legs, barrier },
        },
      }
    }
  } catch (error) {
    if (!(error instanceof InfeasibleTrajectory)) throw error
  }
  // Fixed paths can still make passage impossible. Preserve occupation,
  // without classifying a safe hold as an arrival.
  const update: Meeting = {
    ...m,
    commit: t,
    stoppedOnly: true,
    receivedAt: t,
    hops: Math.round((t - w.gathered!) / dt),
  }
  return { update, base: snap.map((s) => hold({ leg: waiting(s), parked: s, fraction: 1 }, t)) }
}

// The desktop advances this solver in 50 ms increments, holding only the two
// states needed to draw the next frame. No future meetings are precomputed.
export function liveSimulation(cfg: Options, reuseRoutes?: Route[]) {
  checkAgentCount(cfg.count)
  const spec = motionLimits(cfg.mode, cfg.range)
  const ctx = limits(cfg.mode, spec)
  const policy = barriers[cfg.mode]
  if (!(Number.isFinite(cfg.range) && cfg.range >= policy.limit))
    throw new Error('感知半径不足以覆盖当前步的屏障检查')
  const routes =
    reuseRoutes?.length === cfg.count
      ? reuseRoutes
      : makeRoutes(cfg.mode, cfg.count, cfg.scenario, reuseRoutes)
  // Every body starts from rest at t=0. Only a live conflict can cause a wait.
  let accepted = routes.map((r) => initial(r, ctx))
  const meetings: Meeting[] = []
  let a: Sample[] = [],
    b: Sample[] = [],
    finished = false,
    k = 0
  let closest = Infinity,
    closestTime = 0
  // With a non-neighbor at the step endpoint, separation throughout the
  // last step is > range - 2*V*dt. Do not skip a pair until this bound
  // rules out a new minimum. The independent test still scans every pair.
  const farBound = cfg.range - 2 * ctx.bound * dt - 1e-9
  let waitingGroups: Waiting[] = []
  let saved: (Stop | undefined)[] = []
  let intents = routes.map((_, i) => 1 << i)
  let decisions = 0,
    brakeTests = 0,
    usedReserve = 0
  function step() {
    if (finished) return
    if (k >= 3600) throw new Error('仿真时限内未能全部抵达')
    const t = k * dt
    // Stage a complete tick. If any input, map or mixed-plan interval fails,
    // keep the last accepted commands, records, memory and clearance intact.
    const motions = accepted.slice()
    const ledger = meetings.slice()
    const staged: Waiting[] = []
    let nextReserve = saved
    let tests = 0,
      emergency = 0
    let minimum = closest
    const frame = motions.map<Sample>((m, i) => ({
      ...bodyAt(m, t),
      phase: phase(m, t),
      peers: 0,
      known: b[i]?.known ?? 1 << i,
      group: 0,
      depart: m.depart,
      barrierPeer: -1,
      barrierMargin: Infinity,
    }))
    const components = link(frame, cfg.range, b)
    const heard = spread(
      routes.map((_, i) => i),
      frame.map((q, i) => q.peers & (b[i]?.peers ?? 0)),
      intents,
    )
    frame.forEach((q, i) => {
      heard[i] |= q.peers
    })
    function install(id: number, m: Motion) {
      motions[id] = m
      // Only the outgoing controls can change at this instant.
      Object.assign(frame[id], bodyAt(m, t), { phase: phase(m, t), depart: m.depart })
    }

    // Process state and confirmation packets before considering new
    // arrivals. All changes stay local to this tick until validation.
    for (const w of waitingGroups) {
      if (!w.event.members.every((i) => motions[i].event === w.event)) continue
      const result = advanceMeeting(w, t, frame, routes, ctx, cfg.range)
      if (result.wait) staged.push(result.wait)
      if (result.update && result.base) {
        ledger[ledger.indexOf(w.event)] = result.update
        const programs = result.base
        w.event.members.forEach((i, j) => install(i, programs[j]))
      }
    }
    if (k % 2 === 0) {
      // A just-confirmed plan supersedes its previous hold. Only the
      // participants and direct observers know it at this decision.
      const revised = motions.reduce((bits, m, i) => (m === accepted[i] ? bits : bits | (1 << i)), 0)
      if (revised)
        frame.forEach((q, i) => {
          heard[i] =
            (heard[i] & ~revised) |
            q.peers |
            (1 << i) |
            (motions[i].event?.acknowledgedAt === t ? memberBits(motions[i].event!.members) : 0)
        })
      const edges = frame.map((q, i) => q.peers | (1 << i))
      const connected = new Set(components.flat())
      const checks = components.concat(frame.flatMap((_, i) => (connected.has(i) ? [] : [[i]])))
      nextReserve = []
      const spatial = (i: number, j: number) => comparePosition(frame[i].p, frame[j].p)
      for (const component of checks) component.sort(spatial)
      for (const component of checks.sort((a, b) => spatial(a[0], b[0]))) {
        const recordCount = ledger.length,
          waitingCount = staged.length
        const existing = component.map((i) => motions[i])
        const active = component.filter((i) => frame[i].phase !== 'done' && !motions[i].blocked)
        const outgoing = () =>
          chooseStops(
            component,
            motions,
            routes,
            t,
            ctx,
            component.map(() => decisionPeriod),
            undefined,
            cfg.range,
          )
        const park = (ids: number[]) => {
          const braking = chooseStops(
            ids,
            motions,
            routes,
            t,
            ctx,
            ids.map(() => 0),
            undefined,
            cfg.range,
          ).stops
          if (!braking) return false
          const base = braking.map((s) => hold(s, t))
          for (let i = 0; i < ids.length; i++)
            for (const j of component) {
              if (j === ids[i]) continue
              const index = ids.indexOf(j)
              if (!compatible(base[i], index < 0 ? motions[j] : base[index], t, ctx)) return false
            }
          ids.forEach((id, j) => install(id, base[j]))
          return true
        }
        const prepared =
          component.length > 1 &&
          (incoming(component, frame, motions, t, ctx, cfg.range) ??
            predictedConflict(component, motions, t, ctx, heard))
        if (prepared && active.length) {
          if (prepared.pair.some((i) => !active.includes(i))) {
            if (!park(prepared.pair.filter((i) => active.includes(i))))
              throw new Error('已抵达成员占用航路，无法安全停车')
          } else {
            // Edges which last throughout an immediate brake define local
            // candidates. Receipt delays are checked once more on the chosen
            // mixed controls, including all late arrivals.
            const h = active.map((i) => stopOptions(motions[i], t, routes[i], ctx, 0))
            const defaults = h.map((fn) => {
              for (let a = 0; a < maxBrakeVariants; a++) {
                const z = fn(a)
                if (z) return z
              }
            })
            if (defaults.every((s): s is Halt => !!s)) {
              const graph = stableEdges(active, frame, defaults, cfg.range)
              const groups = componentsOf(graph).map((ids) => ids.sort(spatial))
              const brakes = motions.slice()
              active.forEach((i, j) => (brakes[i] = hold(defaults[j], t)))
              for (const ids of groups.sort((a, b) => spatial(a[0], b[0]))) {
                const current = motions[ids[0]].event
                if (current && ids.every((i) => motions[i].event === current)) continue
                const local = prepared.pair.some((i) => ids.includes(i))
                  ? prepared
                  : predictedConflict(component, motions, t, ctx, heard, ids)
                if (!local) continue
                // An unfinished negotiation can be superseded only as a whole.
                if (
                  ids.some(
                    (i) =>
                      assembling(motions[i], t) && motions[i].event!.members.some((j) => !ids.includes(j)),
                  )
                )
                  continue
                const subset = affectedGroup(ids, graph, local, motions, brakes, heard, t, ctx, cfg.range)
                const reserve = (group: number[]) =>
                  reserveGroup(
                    group,
                    frame,
                    motions,
                    routes,
                    t,
                    ctx,
                    cfg.range,
                    local,
                    component,
                    ledger,
                    graph,
                    undefined,
                    ids,
                  )
                const outcome = reserve(subset) ?? (subset.length < ids.length ? reserve(ids) : undefined)
                if (!outcome) continue
                ledger.push(outcome.event)
                staged.push({ event: outcome.event })
                outcome.ids.forEach((id, j) => install(id, outcome.base[j]))
              }
            }
          }
        }
        // C_k and B_(k+1|k) use the *same* controls during the next 0.10 s.
        // If either fails the proposed step is not taken.
        tests++
        let check = outgoing()
        if (!check.stops) {
          const bad = check.conflict
          if (!bad.length) throw new Error('没有获得本轮停车判据')
          const risk: Risk = {
            pair: bad,
            trigger: 'reserve',
            point: mix(frame[bad[0]].p, frame[bad.at(-1)!].p, 0.5),
          }
          // Previously certified brake is local, so it requires no new
          // control packet. Never reset a velocity by freezing the clock.
          // Roll back any unaccepted offer in this component, then take
          // the very same tail selected by the preceding decision. It was
          // checked alongside the controls which have just been executed.
          component.forEach((i, j) => install(i, existing[j]))
          ledger.length = recordCount
          staged.length = waitingCount
          const fallback = active.map(
            (i) => saved[i] && projectStop(motions[i], t, routes[i], ctx, 0, 1, saved[i]),
          )
          const fail = () =>
            new Error(
              '当前局部组没有可接续的制动或放行计划 · ' +
                t.toFixed(2) +
                ' s · ' +
                bad.map((i) => i + 1).join('、'),
            )
          if (!active.length || !fallback.every((h): h is Halt => !!h && unseenStop(h, policy, cfg.range)))
            throw fail()
          const outcome =
            active.length > 1
              ? reserveGroup(
                  active,
                  frame,
                  motions,
                  routes,
                  t,
                  ctx,
                  cfg.range,
                  risk,
                  component,
                  ledger,
                  edges,
                  fallback,
                )
              : undefined
          if (outcome) {
            ledger.push(outcome.event)
            staged.push({ event: outcome.event })
            active.forEach((i, j) => install(i, outcome.base[j]))
          } else {
            if (!(measureStops(fallback, ctx).minimum >= tolerance)) throw fail()
            active.forEach((i, j) => install(i, hold(fallback[j], t)))
          }
          emergency++
          check = outgoing()
        }
        if (!check.stops) throw new Error('未能保留下一步共同停车能力 · ' + t.toFixed(2) + ' s')
        check.stops.forEach((s, j) => (nextReserve[component[j]] = s.tail))
      }
    }

    for (let i = 0; i < frame.length; i++) {
      if (!insideEnvelope(frame[i], ctx)) throw new Error(i + 1 + ' 号超出运动或控制输入限制')
      if (b.length && !validTravel(policy, b[i].p, frame[i].p))
        throw new Error(i + 1 + ' 号单步位移超过屏障使用的速率上界')
      if (!clearsMap(routes[i], b[i]?.p ?? frame[i].p, frame[i].p, ctx))
        throw new Error(i + 1 + ' 号超出通行边界')
      const ev = motions[i].event
      if (
        ev &&
        (frame[i].phase === 'brake' ||
          frame[i].phase === 'relay' ||
          frame[i].phase === 'share' ||
          frame[i].phase === 'hold' ||
          frame[i].phase === 'queue' ||
          frame[i].phase === 'joint')
      ) {
        frame[i].group = memberBits(ev.members)
      }
      for (let j = 0; j < i; j++) {
        // Local barrier check uses the graph at the BEGINNING of the step.
        // A pair leaving the radio range still owes this last certificate.
        // All non-neighbours are covered by Proposition 2. The independent
        // all-body collision diagnostic below does not select controls.
        const previous = b.length ? b : frame
        if (previous[i].peers & (1 << j)) {
          const m = b.length
            ? margin(policy, b[i], b[j], frame[i], frame[j])
            : Math.sqrt(dist2(frame[i].p, frame[j].p)) - policy.D
          if (!(m >= tolerance))
            throw new Error(j + 1 + '、' + (i + 1) + ' 号未通过体间屏障检查，已保留上次状态')
          if (b.length && m < frame[i].barrierMargin) {
            frame[i].barrierMargin = m
            frame[i].barrierPeer = j
          }
          if (b.length && m < frame[j].barrierMargin) {
            frame[j].barrierMargin = m
            frame[j].barrierPeer = i
          }
        }
        if (minimum <= farBound && !(frame[i].peers & (1 << j))) continue
        const old = b.length ? b : frame
        const d = separation(old[i].p, frame[i].p, old[j].p, frame[j].p)
        minimum = Math.min(minimum, d)
      }
    }
    if (!(minimum > spec.radius * 2)) throw new Error('检测到间距不足，仿真已停止')
    if (minimum < closest) closestTime = t
    closest = minimum
    // Superseded forecast packets remain invalid even after someone
    // reconnects. Each relay transfers only the preceding sample's bits.
    const changed = motions.reduce((bits, m, i) => (m === accepted[i] ? bits : bits | (1 << i)), 0)
    intents = heard.map((bits, i) => (bits & ~changed) | (1 << i))
    accepted = motions
    meetings.splice(0, meetings.length, ...ledger)
    waitingGroups = staged.filter((w) => w.event.members.every((i) => motions[i].event === w.event))
    saved = nextReserve
    if (k % 2 === 0) decisions++
    brakeTests += tests
    usedReserve += emergency
    a = b.length ? b : frame
    b = frame
    finished = frame.every((q) => q.phase === 'done' || q.phase === 'blocked')
    k++
  }
  step()
  return {
    cfg,
    routes,
    meetings,
    get checks() {
      return { decisions, brakeTests, usedReserve }
    },
    get latest() {
      return b
    },
    get time() {
      return (k - 1) * dt
    },
    get done() {
      return finished
    },
    get closest() {
      return closest
    },
    get closestTime() {
      return closestTime
    },
    step,
    advance(seconds: number) {
      while (!finished && (k - 1) * dt + 1e-9 < seconds) step()
      if (seconds + 1e-9 >= (k - 1) * dt) return b
      return interpolate(a, b, cl(seconds / dt - (k - 2), 0, 1))
    },
  }
}
export type LiveSimulation = ReturnType<typeof liveSimulation>

// Batch adapter for numerical regression only. The application has no
// recording, seeking or playback buffer.
export function simulate(cfg: Options): Run {
  const live = liveSimulation(cfg)
  const frames = [live.latest]
  while (!live.done) {
    live.step()
    frames.push(live.latest)
  }
  return {
    cfg,
    routes: live.routes,
    frames,
    meetings: live.meetings,
    duration: live.time,
    closest: live.closest,
    closestTime: live.closestTime,
  }
}
export function interpolate(a: Sample[], b: Sample[], u: number) {
  if (u <= 0) return a
  if (u >= 1) return b
  return a.map((q, i) => ({
    ...q,
    ...interpolateBody(q, b[i], u),
  }))
}

export function sample(run: Run, t: number) {
  const tick = cl(t / dt, 0, run.frames.length - 1)
  const k = Math.floor(tick + 1e-8),
    u = Math.max(0, tick - k)
  const a = run.frames[k],
    b = run.frames[k + 1] || a
  return interpolate(a, b, u)
}
