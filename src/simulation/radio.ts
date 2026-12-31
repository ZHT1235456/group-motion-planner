import { dist2 } from './scenes.ts'
import type { Sample } from './planner.ts'

export function memberBits(a: number[]) {
  return a.reduce((mask, i) => mask | (1 << i), 0)
}
export function bitCount(n: number) {
  let k = 0
  for (; n; n &= n - 1) k++
  return k
}

// Radius links and their intersections are undirected and contain self bits.
// Visit each row once, then enumerate set bits in the original ID order.
export function componentsOf(edges: number[]) {
  const result: number[][] = []
  let visited = 0
  for (let i = 0; i < edges.length; i++) {
    const start = 1 << i
    if (visited & start || edges[i] === start) continue
    let pending = start,
      group = 0
    while (pending) {
      const bit = pending & -pending
      group |= bit
      pending = (pending | edges[31 - Math.clz32(bit)]) & ~group
    }
    visited |= group
    const ids: number[] = []
    for (let bits = group; bits; bits &= bits - 1) ids.push(31 - Math.clz32(bits & -bits))
    result.push(ids)
  }
  return result
}

// Direct observations are local. Values received over a link cannot be
// forwarded on another link during the same tick. No routing through a
// contact which is no longer present. Known IDs are not live state.
export function link(samples: Sample[], range: number, previous: Sample[]) {
  const edges = samples.map((_, i) => 1 << i)
  for (let i = 0; i < samples.length; i++)
    for (let j = 0; j < i; j++) {
      if (dist2(samples[i].p, samples[j].p) > range * range) continue
      samples[i].peers |= 1 << j
      samples[j].peers |= 1 << i
      edges[i] |= 1 << j
      edges[j] |= 1 << i
      samples[i].known |= 1 << j
      samples[j].known |= 1 << i
      if (previous[i]?.peers & (1 << j)) {
        samples[i].known |= previous[j].known
        samples[j].known |= previous[i].known
      }
    }
  return componentsOf(edges)
}

// Breadth-first delivery in physical ticks over a single local group.
export function hopsFrom(ids: number[], edges: number[], seeds: number[]) {
  const mask = memberBits(ids)
  let frontier = mask & memberBits(seeds),
    seen = frontier
  const depth = edges.map(() => -1)
  for (let d = 0; frontier; d++) {
    let next = 0
    for (let u = frontier; u; u &= u - 1) {
      const i = 31 - Math.clz32(u & -u)
      depth[i] = d
      next |= edges[i]
    }
    frontier = next & mask & ~seen
    seen |= frontier
  }
  if (seen !== mask) return
  return ids.map((id) => depth[id])
}

export function spread(ids: number[], edges: number[], packets: number[]) {
  const next = packets.slice()
  for (const i of ids) for (const j of ids) if (edges[i] & (1 << j)) next[i] |= packets[j]
  return next
}
