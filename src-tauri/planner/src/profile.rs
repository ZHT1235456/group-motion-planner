use super::*;

pub(super) const JERK: f64 = 2.8;
#[derive(Default, Clone, Copy)]
pub(super) struct Progress {
    pub s: f64,
    pub w: f64,
    pub a: f64,
    pub j: f64,
}
impl Progress {
    fn rest(s: f64) -> Self {
        Self {
            s,
            ..Self::default()
        }
    }
    fn step(self, j: f64, t: f64) -> Self {
        Self {
            s: self.s + t * (self.w + t * (self.a / 2. + j * t / 6.)),
            w: self.w + t * (self.a + j * t / 2.),
            a: self.a + j * t,
            j,
        }
    }
}
#[derive(Clone, Copy, Default)]
struct Segment {
    origin: Progress,
    start: f64,
    j: f64,
}
pub(super) struct Profile {
    // At most three ramps on each side of a constant-speed interval.
    segments: [Segment; 7],
    len: usize,
    end: Progress,
    pub duration: f64,
}
impl Profile {
    fn new(q: Progress) -> Self {
        Self {
            segments: [Segment::default(); 7],
            len: 0,
            end: q,
            duration: 0.,
        }
    }
    fn add(&mut self, t: f64, j: f64, a: f64) {
        if t <= 1e-12 {
            return;
        }
        let origin = Progress { a, ..self.end };
        self.segments[self.len] = Segment {
            origin,
            start: self.duration,
            j,
        };
        self.len += 1;
        self.end = origin.step(j, t);
        self.duration += t;
    }
    pub fn at(&self, t: f64) -> Progress {
        if t >= self.duration - 1e-12 || self.len == 0 {
            return self.end;
        }
        let mut k = self.len - 1;
        while k > 0 && self.segments[k].start > t {
            k -= 1
        }
        let arc = self.segments[k];
        arc.origin.step(arc.j, (t - arc.start).max(0.))
    }
    pub fn outbound(from: f64, end: f64, ctx: Context) -> Self {
        let mut p = Self::new(Progress::rest(from));
        let d = (end - from).max(0.);
        let a = ctx.accel;
        let mut speed = ctx.speed.min((d * a).sqrt());
        let mut ramp = 0.;
        if ctx.mode == Forest {
            let knee = a * a / JERK;
            let peak = if d < 2. * knee * a / JERK {
                (d * d * JERK / 4.).cbrt()
            } else {
                ((knee * knee + 4. * d * a).sqrt() - knee) / 2.
            };
            speed = speed.min(peak);
            ramp = (a / JERK).min((speed / JERK).sqrt())
        }
        if speed >= 1e-10 {
            let constant = (speed / a - ramp).max(0.);
            let coast = d / speed - (constant + 2. * ramp);
            for sign in [1., -1.] {
                if sign < 0. {
                    p.add(coast, 0., 0.)
                }
                p.add(ramp, sign * JERK, 0.);
                p.add(constant, 0., sign * a);
                p.add(ramp, -sign * JERK, sign * JERK * ramp)
            }
        }
        p.end = Progress::rest(end);
        p
    }
    pub fn braking(q: Body, ctx: Context, fraction: f64) -> Self {
        let mut p = Self::new(Progress {
            s: q.s,
            w: q.w,
            a: q.a,
            j: 0.,
        });
        let a = ctx.accel * fraction;
        if ctx.mode != Forest {
            p.add(q.w / a, 0., -a)
        } else if q.w > 1e-10 || q.a > 1e-10 {
            let b = a.max(-q.a).min((JERK * q.w + q.a * q.a / 2.).sqrt());
            p.add((q.a + b) / JERK, -JERK, q.a);
            p.add((q.w + (q.a * q.a / 2. - b * b) / JERK) / b, 0., -b);
            p.add(b / JERK, JERK, -b);
        }
        p.end = Progress::rest(p.end.s);
        p
    }
}
