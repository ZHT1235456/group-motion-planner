import { V, mix } from './scenes.ts'
import type { Point } from './scenes.ts'
import { addScaled, scale, dot, norm, crossXZ, wrap } from './curve.ts'
import type { Curve } from './curve.ts'
import type { Profile, Station } from './profiles.ts'

export interface Car {
  kind: 'road'
  acceleration: number
  yawRate: number
}
export interface Boat {
  kind: 'sea'
  surge: number
  sway: number
  yawRate: number
  force: number
  moment: number
}
export interface Aircraft {
  kind: 'forest'
  thrust: Point
  jerk: Point
  tilt: number
  axisRate: number
}
export type Drive = Car | Boat | Aircraft

export interface Body extends Station {
  p: Point
  velocity: Point
  speed: number
  // Radians in the XZ plane from +X toward +Z, with Y pointing up.
  yaw: number
  drive: Drive
}

export interface Leg {
  duration: number
  at: (t: number) => Body
  position: (t: number) => Point
}
export class InfeasibleTrajectory extends Error {}
export const gravity = 9.81

export function waiting(body: Body): Leg {
  return { duration: 0, at: () => body, position: () => body.p }
}

// Inverse dynamics for the disturbance-free vehicle and thrust-axis models.
// There is no numerical heading difference and no lateral input to a car.
export function pathLeg(curve: Curve, schedule: Profile, flight: boolean): Leg {
  const at = (t: number): Body => {
    const { s, w, a, j } = schedule.at(t)
    const { p, d, dd, ddd } = curve(s)
    const h = norm(d)
    if (h < 1e-7) throw new InfeasibleTrajectory('路线切向不连续，无法构造可行航向')
    const velocity = scale(d, w),
      speed = w * h
    const yaw = Math.atan2(d.z, d.x)
    let drive: Drive
    if (!flight) {
      drive = {
        kind: 'road',
        acceleration: a * h + (w * w * dot(d, dd)) / h,
        yawRate: (w * crossXZ(d, dd)) / (h * h),
      }
    } else {
      const acceleration = addScaled(scale(d, a), dd, w * w)
      const thrust = addScaled(acceleration, V(0, 0, 1), gravity)
      const jerk = addScaled(addScaled(scale(d, j), dd, 3 * a * w), ddd, w * w * w)
      const b2 = dot(thrust, thrust)
      drive = {
        kind: 'forest',
        thrust,
        jerk,
        tilt: Math.atan2(Math.hypot(thrust.x, thrust.z), thrust.y),
        axisRate: Math.sqrt(Math.max(0, dot(jerk, jerk) * b2 - dot(jerk, thrust) ** 2)) / b2,
      }
    }
    return { p, s, w, a, velocity, speed, yaw, drive }
  }
  return { duration: schedule.duration, at, position: (t) => curve(schedule.at(t).s).p }
}

export function interpolateBody(a: Body, b: Body, u: number): Body {
  // Interpolate continuous states only. Do not announce the next tick's
  // force, brake or jerk command before an intervening handoff takes effect.
  const blend = (x: number, y: number) => x + (y - x) * u
  const x = a.drive,
    y = b.drive
  let drive: Drive = x
  if (x.kind === 'sea' && y.kind === 'sea')
    drive = {
      kind: 'sea',
      surge: blend(x.surge, y.surge),
      sway: blend(x.sway, y.sway),
      yawRate: blend(x.yawRate, y.yawRate),
      force: x.force,
      moment: x.moment,
    }
  if (x.kind === 'road' && y.kind === 'road')
    drive = { kind: 'road', acceleration: x.acceleration, yawRate: blend(x.yawRate, y.yawRate) }
  if (x.kind === 'forest' && y.kind === 'forest')
    drive = {
      kind: 'forest',
      thrust: mix(x.thrust, y.thrust, u),
      jerk: x.jerk,
      tilt: blend(x.tilt, y.tilt),
      axisRate: x.axisRate,
    }
  return {
    p: mix(a.p, b.p, u),
    velocity: mix(a.velocity, b.velocity, u),
    speed: blend(a.speed, b.speed),
    s: blend(a.s, b.s),
    w: blend(a.w, b.w),
    a: x.kind === 'forest' ? blend(a.a, b.a) : a.a,
    yaw: a.yaw + wrap(b.yaw - a.yaw) * u,
    drive,
  }
}
