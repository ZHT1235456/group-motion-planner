import assert from 'node:assert/strict'
import { dt } from '../src/simulation/planner.ts'
import { flightJerk } from '../src/simulation/profiles.ts'
import { dist2, motionLimits } from '../src/simulation/scenes.ts'

// A meeting can be replaced before its announced stop or commit. Sweep the
// effective half-open intervals, including overlapping, disjoint groups.
export function participation(meetings) {
  const intervals = meetings.map((m, index) => {
    const newer = meetings
      .slice(index + 1)
      .find((n) => n.time < m.commit && n.members.some((i) => m.members.includes(i)))
    assert.ok(
      !newer || m.members.every((i) => newer.members.includes(i)),
      'partial replacement needs a member-level audit',
    )
    return { ...m, until: newer?.time ?? m.commit }
  })
  const sizesAt = (t) => {
    const active = intervals.filter((m) => m.time <= t && t < m.until)
    return {
      preparing: new Set(active.flatMap((m) => m.members)).size,
      sharing: new Set(active.filter((m) => m.stop <= t).flatMap((m) => m.members)).size,
    }
  }
  const edges = [...new Set(intervals.flatMap((m) => [m.time, m.stop, m.until]))].sort((a, b) => a - b)
  return { intervals, sizesAt, boundaries: edges.map(sizesAt) }
}

export function audit(run) {
  const { cfg, frames, meetings } = run
  const label = JSON.stringify(cfg)
  const { accel } = motionLimits(cfg.mode, cfg.range)
  const [start, next] = frames
  assert.equal(start.length, cfg.count)
  for (const [i, q] of start.entries()) {
    assert.deepEqual([q.phase, q.s, q.speed, q.depart, q.group], ['travel', 0, 0, 0, 0], label)
    const b = next[i]
    assert.ok(b.phase === 'travel' && b.depart === 0 && !b.group, label)
    const flight = cfg.mode === 'forest'
    const w = flight ? (flightJerk * dt ** 2) / 2 : accel * dt
    const s = flight ? (flightJerk * dt ** 3) / 6 : (accel * dt ** 2) / 2
    assert.ok(Math.abs(b.w - w) < 1e-9 && Math.abs(b.s - s) < 1e-9 && b.speed > 0, label)
    assert.ok(dist2(b.p, q.p) > 0, label)
  }
  assert.ok(meetings.length >= 2 && meetings[0].time > dt, label)
  const { intervals, sizesAt, boundaries } = participation(meetings)
  const started = intervals.filter((m) => m.until > m.stop)
  const rounds = intervals.filter((m) => m.until === m.commit && m.commit > m.stop)
  // A superseded plan can already have entered the sharing phase. Require
  // two distinct completed rounds even when all interrupted ones are removed.
  assert.ok(
    rounds.some((m, k) =>
      rounds.slice(k + 1).some((n) => n.time > m.until && n.members.some((i) => !m.members.includes(i))),
    ),
    label + ' needs two separate encounters',
  )
  const peak = Math.max(...boundaries.map((s) => s.sharing))
  const preparing = Math.max(...boundaries.map((s) => s.preparing))
  assert.ok(peak >= 2 && preparing < cfg.count, label + ' includes the whole fleet')
  let minOutside = cfg.count
  const free = (q) => !q.group && q.phase === 'travel' && q.speed > 0.1
  for (const [k, f] of frames.entries()) {
    const t = k * dt
    const { sharing, preparing: active } = sizesAt(t)
    assert.equal(f.filter((q) => q.phase === 'share').length, sharing, label)
    assert.equal(f.filter((q) => ['relay', 'brake', 'hold', 'share'].includes(q.phase)).length, active, label)
    assert.ok(
      f.some((q) => !q.group),
      label + ' everyone attached to a plan',
    )
    if (k && t < meetings[0].time)
      assert.ok(
        f.every((q) => q.speed > 0 && q.phase === 'travel'),
        label,
      )
    if (!active) continue
    // Triggers are on the step grid. One and the same outsider must be
    // travelling freely at both ends of the interpolated segment.
    const moving = f.filter(
      (q, i) => free(q) && free(frames[k + 1][i]) && dist2(q.p, frames[k + 1][i].p) > 0,
    ).length
    assert.ok(moving > 0, label + ' no free motion at ' + t)
    minOutside = Math.min(minOutside, moving)
  }
  return {
    start_moving: next.filter((q) => q.speed > 0).length,
    first_trigger_s: meetings[0].time,
    rounds: rounds.length,
    started_negotiations: started.length,
    replaced_before_stop: intervals.length - started.length,
    interrupted_negotiations: started.length - rounds.length,
    peak_negotiating: peak,
    peak_braking_to_commit: preparing,
    min_outside_moving: minOutside,
  }
}
