import type { Body } from './body.ts'
import type { Mode, Point } from './scenes.ts'
import { dist2, specs } from './scenes.ts'
import { samplePeriod } from './timing.ts'
import { constraints } from './constraints.ts'
import { gravity } from './body.ts'

// All P_l are divided by lambda^l. The certificate minimum has units of
// metres but is not the actual clearance of the two bodies.
export const physicsStep = samplePeriod / 2
export const gain = 12
export const reserve = 0.05
export const tolerance = 1e-7
export const releaseGap = 0.13
const decay = Math.exp(-gain * physicsStep)
const inverseGain = 1 / gain
const inverseSquare = inverseGain ** 2

function envelope(mode: Mode, acceleration: number, jerk = 0) {
  const speed = mode === 'sea' ? constraints.sea.groundSpeed : specs[mode].topSpeed
  const D = 2 * specs[mode].radius + reserve
  const W = 2 * speed,
    A = 2 * acceleration,
    J = 2 * jerk
  const dt = physicsStep
  const arcError = (A * dt ** 2) / 8
  const Z = W * dt + arcError
  const high = J
    ? Z + (3 * (W + (J * dt ** 2) / 8)) / gain + (3 * (A + (J * dt) / 2)) / gain ** 2 + J / gain ** 3
    : Z + (2 * (W + (A * dt) / 2)) / gain + A / gain ** 2
  const cutoff = D + Math.max(high, (W * dt) / (1 - decay)) + tolerance
  return {
    mode,
    D,
    W,
    A,
    J,
    order: J ? 3 : 2,
    arcError,
    cutoff,
    // A guard band for comparisons and the possible step-length roundoff.
    limit: cutoff + 1e-5,
    maxTravel: speed * dt + 1e-8,
  }
}
export const barriers = {
  road: envelope('road', 5.1),
  sea: envelope('sea', 6.3),
  forest: envelope('forest', gravity, constraints.forest.jerk),
}
export type Barrier = typeof barriers.road
export const validTravel = (c: Barrier, a: Point, b: Point) => dist2(a, b) <= c.maxTravel ** 2

// Equations (3), (7)-(9). Use the fixed *initial* separation normal at both
// endpoints. Recomputing it at the end would miss an exchange of positions.
// The continuous-model claim is conditional on whole-step derivative bounds.
// Integrating b' + gain*b >= 0 with this same fixed normal gives
// b1 >= exp(-gain*dt)*b0. Keep it as an explicit endpoint consistency
// check for the sampled states and their chord, not a second controller.
export function margin(c: Barrier, x: Body, y: Body, X: Body, Y: Body, refined = false) {
  const dx = x.p.x - y.p.x,
    dy = x.p.y - y.p.y,
    dz = x.p.z - y.p.z
  const distance = Math.sqrt(dx * dx + dy * dy + dz * dz)
  if (!(distance > 0)) return -Infinity
  const project = (p: Point, q: Point) => (dx * (p.x - q.x) + dy * (p.y - q.y) + dz * (p.z - q.z)) / distance
  const b0 = distance - c.D,
    b1 = project(X.p, Y.p) - c.D
  const v0 = project(x.velocity, y.velocity),
    v1 = project(X.velocity, Y.velocity)
  const first = b0 + v0 * inverseGain
  const position = Math.min(b0, b1) - c.arcError
  // Corollary 1. Preserve the original post-release physical gap when the
  // coarser speed-only test has excluded every ordering.
  if (refined && !(position + reserve >= releaseGap + tolerance)) return -Infinity
  const discrete = (b1 - decay * b0) / (1 - decay)
  if (c.order === 2) {
    const lower = position + (v0 + v1 - c.A * physicsStep) * inverseGain - c.A * inverseSquare
    return Math.min(b0, first, lower, discrete)
  }
  if (
    x.drive.kind !== 'forest' ||
    y.drive.kind !== 'forest' ||
    X.drive.kind !== 'forest' ||
    Y.drive.kind !== 'forest'
  )
    return -Infinity
  // Gravity cancels in the relative acceleration; thrust cannot be reset.
  const a0 = project(x.drive.thrust, y.drive.thrust)
  const a1 = project(X.drive.thrust, Y.drive.thrust)
  const second = b0 + 2 * v0 * inverseGain + a0 * inverseSquare
  const velocity = Math.min(v0, v1) - (c.J * physicsStep ** 2) / 8
  const accel = (a0 + a1 - c.J * physicsStep) / 2
  const lower = position + 3 * velocity * inverseGain + 3 * accel * inverseSquare - c.J * inverseGain ** 3
  return Math.min(b0, first, second, lower, discrete)
}

// A held endpoint represents the entire time spent waiting for peers.
export function heldState(states: Body[], k: number) {
  return states[k < 0 ? 0 : k >= states.length ? states.length - 1 : k]
}

// Screen a fixed post-stop pair at an integer shift of the actual physics
// grid, including the first partial release step and both terminal holds.
export function allowedShift(a: Body[], b: Body[], shift: number, c: Barrier, refined = false) {
  const end = Math.max(b.length - 1, a.length - 1 + shift)
  const d2 = c.limit ** 2,
    closure = 2 * c.maxTravel
  for (let k = Math.min(shift, 0) - 1; k <= end;) {
    const x = heldState(a, k - shift),
      y = heldState(b, k)
    const squared = dist2(x.p, y.p)
    if (squared > d2) {
      // The verified per-member displacement bound holds on the sampled
      // tracks. Stop skipping at the first step potentially below the cutoff.
      k += Math.max(1, Math.floor((Math.sqrt(squared) - c.limit) / closure))
      continue
    }
    if (!(margin(c, x, y, heldState(a, k + 1 - shift), heldState(b, k + 1), refined) >= tolerance))
      return false
    k++
  }
  return true
}
