import { dist2 } from './scenes.ts'
import type { Point } from './scenes.ts'

// One release slot = two prediction samples. Index arithmetic stays integral.
export const samplePeriod = 0.1
export const slotStride = 2
export const lastSlot = 320
const width = 2 * lastSlot + 1
const hold = (x: Point[], k: number) => x[k < 0 ? 0 : k < x.length ? k : x.length - 1]

// Distance can decrease by at most closure per sample. Always check the
// boundary sample itself. The caller has just checked squared >= limit^2.
export function nextCheck(squared: number, limit: number, closure: number) {
  if (squared < (limit + 2 * closure) ** 2) return 1
  return Math.max(1, Math.floor((Math.sqrt(squared) - limit) / closure))
}

// If a collision was seen at track index k against a fixed witness, delaying
// this track by q slots puts it at k - q*slotStride at the same instant.
// Stop at the first unproven slot. Once index zero still hits, all later
// starts also hit, since waiting is at the initial position.
function extend(track: Point[], k: number, witness: Point, limit2: number, room: number) {
  if (k <= 0) return room
  const onEnd = Math.max(0, Math.floor((k - track.length + 1) / slotStride))
  for (let q = onEnd + 1; q <= room; q++) {
    const at = k - q * slotStride
    if (dist2(track[Math.max(0, at)], witness) >= limit2) return q - 1
    if (at <= 0) return room
  }
  return room
}

// The table belongs to exactly one immutable post-stop snapshot. It never
// crosses a revision or a group boundary. For each unordered pair and relative
// start slot, store the number of rejected slots in each direction.
// 0 = unknown, -1 = feasible, positive = proven rejection span (inclusive).
export function releaseChecks(tracks: Point[][], clearance: number, maxSpeed: number) {
  const n = tracks.length
  const tables = new Array<Int16Array | undefined>(n * n)
  const threshold = clearance ** 2,
    closure = 2 * maxSpeed * samplePeriod
  return (candidate: number, other: number, candidateSlot: number, otherSlot: number): number => {
    const forward = candidate < other
    const i = forward ? candidate : other,
      j = forward ? other : candidate
    const diff = forward ? candidateSlot - otherSlot : otherSlot - candidateSlot
    const idx = diff + lastSlot,
      key = i * n + j
    const table = tables[key] ?? (tables[key] = new Int16Array(2 * width))
    const cell = forward ? idx : idx + width
    const cached = table[cell]
    if (cached !== 0) return cached < 0 ? 0 : cached

    // k is measured from j's start. i has started diff slots later.
    const a = tracks[i],
      b = tracks[j],
      shift = diff * slotStride
    const end = Math.max(b.length - 1, a.length - 1 + shift)
    for (let k = Math.min(0, shift); k <= end;) {
      const pa = hold(a, k - shift),
        pb = hold(b, k)
      const d2 = dist2(pa, pb)
      if (d2 < threshold) {
        const hi = idx + extend(a, k - shift, pb, threshold, width - 1 - idx)
        const lo = idx - extend(b, k, pa, threshold, idx)
        for (let z = lo; z <= hi; z++) {
          table[z] = Math.max(table[z], hi - z + 1)
          table[width + z] = Math.max(table[width + z], z - lo + 1)
        }
        return table[cell]
      }
      k += nextCheck(d2, clearance, closure)
    }
    table[idx] = table[width + idx] = -1
    return 0
  }
}
