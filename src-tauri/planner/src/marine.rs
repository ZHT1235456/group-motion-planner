//! Underactuated surge, sway and yaw. Passive sway continues through braking.
use super::*;
const C1: f64 = 4. / 3.;
const C2: f64 = 3. / 4.;
const C3: f64 = -0.45;
const CU: f64 = 0.18;
const CV: f64 = 1.4;
const CR: f64 = 0.8;
const INC: f64 = 0.025;
const ALIGN: f64 = 1.5;

fn velocity(yaw: f64, u: f64, sway: f64) -> Point {
    let (s, c) = yaw.sin_cos();
    v(u * c - sway * s, u * s + sway * c)
}
fn vessel(
    q: Progress,
    p: Point,
    yaw: f64,
    uvw: [f64; 3],
    cmd: [f64; 2],
    ground: Option<Point>,
) -> Body {
    let [u, w, r] = uvw;
    let drive = Drive::Sea {
        surge: u,
        sway: w,
        yaw_rate: r,
        force: cmd[0] - C1 * w * r + CU * u,
        moment: cmd[1] - C3 * u * w + CR * r,
    };
    Body {
        s: q.s,
        w: q.w,
        a: q.a,
        p,
        yaw,
        speed: norm2(u, w),
        velocity: ground.unwrap_or_else(|| velocity(yaw, u, w)),
        drive,
    }
}
fn stopped(q: Progress, p: Point, yaw: f64) -> Body {
    vessel(q, p, yaw, [0.; 3], [0.; 2], Some(Point::default()))
}

pub(super) struct Coasting {
    profile: Profile,
    yaw0: f64,
    u: f64,
    sway: f64,
    r: f64,
    c: f64,
    d: f64,
    e: f64,
    knots: Vec<(Point, Point)>,
}
impl Coasting {
    pub fn plan(start: Body, ctx: Context, fraction: f64) -> Option<Leg> {
        let Drive::Sea {
            surge: u,
            sway,
            yaw_rate: r,
            ..
        } = start.drive
        else {
            return None;
        };
        let profile = Profile::braking(start, ctx, fraction);
        let h = profile.duration;
        if h <= 1e-10 || u <= 1e-10 {
            if sway.abs() + r.abs() > 1e-7 {
                return None;
            }
            return Some(Leg::fixed(stopped(profile.at(0.), start.p, start.yaw)));
        }
        let c = (3. - CV * h) * sway - h * C2 * u * r;
        let d = ((4. - CV * h) * c + CV * h * sway) / (h * C2 * u);
        let e = CV * c / (C2 * u);
        let n = (h / INC).ceil().max(1.) as usize;
        let mut m = Self {
            profile,
            yaw0: start.yaw,
            u,
            sway,
            r,
            c,
            d,
            e,
            knots: Vec::with_capacity(n + 1),
        };
        m.knots.push((start.p, m.derivative(0.)));
        for k in 0..n {
            let b = (k + 1) as f64 / n as f64;
            let right = m.derivative(b);
            let p = m.advance(k, k as f64 / n as f64, b, right);
            m.knots.push((p, right));
        }
        Some(Leg::coast(h, m))
    }
    fn yaw(&self, q: f64) -> f64 {
        self.yaw0
            + self.profile.duration
                * q
                * (self.r
                    + q * ((self.d - self.r) / 2. + q * ((self.e - self.d) / 3. - q * self.e / 4.)))
    }
    fn sway(&self, q: f64) -> f64 {
        (1. - q).powi(3) * (self.sway + self.c * q)
    }
    fn derivative(&self, q: f64) -> Point {
        velocity(self.yaw(q), (1. - q) * self.u, self.sway(q))
    }
    fn advance(&self, k: usize, a: f64, b: f64, right: Point) -> Point {
        let (p, l) = self.knots[k];
        let m = self.derivative((a + b) / 2.);
        let h = self.profile.duration * (b - a) / 6.;
        v(
            p.x + h * (l.x + 4. * m.x + right.x),
            p.z + h * (l.z + 4. * m.z + right.z),
        )
    }
    pub fn position(&self, t: f64, ground: Option<Point>) -> Point {
        let h = self.profile.duration;
        let n = self.knots.len() - 1;
        if t >= h - 1e-12 {
            return self.knots[n].0;
        }
        if t <= 0. {
            return self.knots[0].0;
        }
        let q = t / h;
        let k = (q * n as f64) as usize;
        self.advance(
            k,
            k as f64 / n as f64,
            q,
            ground.unwrap_or_else(|| self.derivative(q)),
        )
    }
    pub fn at(&self, t: f64) -> Body {
        let h = self.profile.duration;
        if t >= h - 1e-12 {
            return stopped(
                self.profile.at(h),
                self.knots.last().unwrap().0,
                self.yaw(1.),
            );
        }
        let q = (t / h).clamp(0., 1.);
        let r = (1. - q) * (self.r + q * (self.d + self.e * q));
        let dr = (self.d - self.r + q * (2. * (self.e - self.d) - 3. * self.e * q)) / h;
        let (yaw, u, w) = (self.yaw(q), self.u * (1. - q), self.sway(q));
        let ground = Some(velocity(yaw, u, w));
        vessel(
            self.profile.at(t),
            self.position(t, ground),
            yaw,
            [u, w, r],
            [-self.u / h, dr],
            ground,
        )
    }
}

#[derive(Clone, Copy)]
struct State {
    p: Point,
    yaw: f64,
    sway: f64,
}
#[derive(Clone, Copy)]
struct Command {
    station: Progress,
    theta: f64,
    turn: f64,
    d_turn: f64,
    speed: f64,
    accel: f64,
}
struct Steering {
    curve: Arc<Curve>,
    profile: Profile,
    bias: f64,
    from: f64,
    offset: Point,
    inlet: f64,
    adjust: Point,
    tail: f64,
    outlet: f64,
}
fn offset(j: &mut Jet, delta: Point, q: f64, inv: f64) {
    if q <= 0. || q >= 1. {
        return;
    }
    j.d = j.d.plus(delta, 30. * q * q * sq(1. - q) * inv);
    j.dd =
        j.dd.plus(delta, 60. * q * (1. - q) * (1. - 2. * q) * inv * inv);
    j.ddd = j
        .ddd
        .plus(delta, 60. * (1. - 6. * q + 6. * q * q) * inv.powi(3))
}
fn cross(d: Point, e: Point) -> f64 {
    d.x * e.z - d.z * e.x
}
impl Steering {
    fn inputs(&self, t: f64) -> Option<Command> {
        let station = self.profile.at(t);
        let Progress { s, w, a, .. } = station;
        let mut j = self.curve.at(s);
        offset(
            &mut j,
            self.offset,
            1. - (s - self.from) / self.inlet,
            -1. / self.inlet,
        );
        offset(
            &mut j,
            self.adjust,
            (s - self.tail) / self.outlet,
            1. / self.outlet,
        );
        let Jet { d, dd, ddd, .. } = j;
        let h2 = d.dot(d);
        let h = h2.sqrt();
        if h < 0.1 {
            return None;
        }
        let curvature = cross(d, dd) / h2;
        let rate = cross(d, ddd) / h2 - 2. * curvature * d.dot(dd) / h2;
        let q = (t / ALIGN).min(1.);
        let bias = self.bias;
        Some(Command {
            station,
            theta: d.z.atan2(d.x) + bias * (1. - q * q * (3. - 2. * q)),
            turn: w * curvature - 6. * bias * q * (1. - q) / ALIGN,
            d_turn: a * curvature + w * w * rate
                - if q < 1. {
                    6. * bias * (1. - 2. * q) / (ALIGN * ALIGN)
                } else {
                    0.
                },
            speed: w * h,
            accel: a * h + w * w * d.dot(dd) / h,
        })
    }
}
impl State {
    fn rates(self, c: Command) -> Self {
        let delta = self.yaw - c.theta;
        let u = c.speed * delta.cos();
        let r = (c.turn - CV * delta.tan()) / (1. - C2);
        Self {
            p: velocity(self.yaw, u, self.sway),
            yaw: r,
            sway: -C2 * u * r - CV * self.sway,
        }
    }
    fn extend(self, f: Self, h: f64) -> Self {
        Self {
            p: self.p.plus(f.p, h),
            yaw: self.yaw + h * f.yaw,
            sway: self.sway + h * f.sway,
        }
    }
    fn advance(self, h: f64, a: Command, m: Command, b: Command) -> Self {
        let k1 = self.rates(a);
        let k2 = self.extend(k1, h / 2.).rates(m);
        let k3 = self.extend(k2, h / 2.).rates(m);
        let k4 = self.extend(k3, h).rates(b);
        let sum = |f: fn(Self) -> f64| f(self) + h / 6. * (f(k1) + 2. * (f(k2) + f(k3)) + f(k4));
        Self {
            p: v(sum(|k| k.p.x), sum(|k| k.p.z)),
            yaw: sum(|k| k.yaw),
            sway: sum(|k| k.sway),
        }
    }
    fn body(self, c: Command) -> Body {
        let delta = self.yaw - c.theta;
        let cos = delta.cos();
        let u = c.speed * cos;
        let r = (c.turn - CV * delta.tan()) / (1. - C2);
        let du = c.accel * cos - c.speed * delta.sin() * (r - c.turn);
        let dr = (c.d_turn - CV * (r - c.turn) / (cos * cos)) / (1. - C2);
        vessel(
            c.station,
            self.p,
            self.yaw,
            [u, self.sway, r],
            [du, dr],
            None,
        )
    }
}

pub(super) struct Sailing {
    steering: Steering,
    time: f64,
    times: Vec<f64>,
    grid: Vec<(State, Command)>,
    stop: Leg,
}
impl Sailing {
    pub fn plan(curve: Arc<Curve>, ctx: Context, from: f64, initial: Option<Body>) -> Option<Leg> {
        let end = curve.length;
        let profile = Profile::outbound(from, end, ctx);
        let first = curve.at(from);
        let goal = curve.position(end);
        let angle = first.d.z.atan2(first.d.x);
        let start = State {
            p: initial.map_or(first.p, |b| b.p),
            yaw: initial.map_or(angle, |b| b.yaw),
            sway: 0.,
        };
        let bias = wrap(start.yaw - angle);
        let offset = start.p.sub(first.p);
        let peak = ctx.speed.min(((end - from).max(0.) * ctx.accel).sqrt());
        if peak < 1e-7 {
            return Some(Leg::fixed(stopped(
                profile.at(profile.duration),
                start.p,
                start.yaw,
            )));
        }
        let ramp = peak / ctx.accel;
        let time = profile.duration - ramp;
        let target = profile.at(time).s;
        let inlet = (target - from).min(11.);
        let outlet = (target - from).min(12.);
        let tail = target - outlet;
        let mut steering = Steering {
            curve,
            profile,
            bias,
            from,
            offset,
            inlet,
            adjust: Point::default(),
            tail,
            outlet,
        };
        let when = |s: f64| {
            let d = (s - from).max(0.);
            if d < peak * ramp / 2. {
                (2. * d / ctx.accel).sqrt()
            } else {
                ramp / 2. + d / peak
            }
        };
        let mut marks = [ramp, time, ALIGN, when(from + inlet), when(tail)];
        marks.sort_by(|&a, &b| order(a, b));
        let mut times = vec![0.];
        for mark in marks {
            if mark > time {
                continue;
            }
            let t = *times.last()?;
            let n = ((mark - t) / INC - 1e-9).ceil() as usize;
            for i in 1..=n {
                times.push(t + (mark - t) * i as f64 / n as f64)
            }
        }
        let mut grid = Vec::with_capacity(times.len());
        grid.push((start, steering.inputs(0.)?));
        let mut head = 0;
        // Reintegrate only the corrected terminal segment.
        for attempt in 0..=12 {
            grid.truncate(head + 1);
            for i in head + 1..times.len() {
                let (a, b) = (times[i - 1], times[i]);
                let (last, old) = grid[i - 1];
                let cmd = steering.inputs(b)?;
                let q = last.advance(b - a, old, steering.inputs((a + b) / 2.)?, cmd);
                grid.push((q, cmd));
                if cmd.station.s < tail {
                    head = i
                }
            }
            let &(q, c) = grid.last()?;
            let stop = Coasting::plan(q.body(c), ctx, 1.)?;
            let actual = stop.position(stop.duration);
            let err = actual.d2(goal);
            if err < 1e-16 || (attempt == 12 && err < 1e-10) {
                return Some(Leg::sail(
                    time + stop.duration,
                    Self {
                        steering,
                        time,
                        times,
                        grid,
                        stop,
                    },
                ));
            }
            steering.adjust = steering.adjust.plus(goal.sub(actual), 1.);
        }
        None
    }
    fn current(&self, t: f64) -> Body {
        let lo = self
            .times
            .partition_point(|&x| x <= t)
            .saturating_sub(1)
            .min(self.times.len().saturating_sub(2));
        let h = t - self.times[lo];
        let (state, old) = self.grid[lo];
        if h < 1e-10 {
            return state.body(old);
        }
        match (self.steering.inputs(t), self.steering.inputs(t - h / 2.)) {
            (Some(c), Some(mid)) => state.advance(h, old, mid, c).body(c),
            _ => Body {
                speed: f64::NAN,
                ..state.body(old)
            },
        }
    }
    pub fn at(&self, t: f64) -> Body {
        if t >= self.time - 1e-11 {
            self.stop.at(t - self.time)
        } else {
            self.current(t)
        }
    }
    pub fn position(&self, t: f64) -> Point {
        if t >= self.time {
            self.stop.position(t - self.time)
        } else {
            self.current(t).p
        }
    }
}
