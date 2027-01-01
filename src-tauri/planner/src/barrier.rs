use super::*;
pub(super) const TOL: f64 = 1e-7;
pub(super) const GAIN: f64 = 12.;
const RESERVE: f64 = 0.05;
pub(super) const RELEASE_GAP: f64 = 0.13;
const INV: f64 = 1. / GAIN;

#[derive(Clone, Copy)]
pub(super) struct Barrier {
    pub d: f64,
    pub accel: f64,
    pub jerk: f64,
    pub arc_error: f64,
    pub limit: f64,
    pub max_travel: f64,
    pub decay: f64,
    pub order: usize,
}
pub(super) fn held<T>(xs: &[T], k: i32) -> &T {
    &xs[(k.max(0) as usize).min(xs.len() - 1)]
}
pub(super) fn next_check(d2: f64, limit: f64, closure: f64) -> i32 {
    if d2 < sq(limit + 2. * closure) {
        1
    } else {
        (((d2.sqrt() - limit) / closure).floor() as i32).max(1)
    }
}
impl Barrier {
    pub fn new(mode: Mode, radius: f64) -> Self {
        let (speed, a, j) = match mode {
            Road => (3.7, 5.1, 0.),
            Sea => (4., 6.3, 0.),
            Forest => (3.1, GRAVITY, 5.),
        };
        let (w, a, j) = (2. * speed, 2. * a, 2. * j);
        let d = 2. * radius + RESERVE;
        let decay = (-GAIN * DT).exp();
        let arc_error = a * sq(DT) / 8.;
        let z = w * DT + arc_error;
        let high = if j > 0. {
            z + 3. * (w + j * sq(DT) / 8.) / GAIN
                + 3. * (a + j * DT / 2.) / sq(GAIN)
                + j / GAIN.powi(3)
        } else {
            z + 2. * (w + a * DT / 2.) / GAIN + a / sq(GAIN)
        };
        let limit = d + high.max(w * DT / (1. - decay)) + TOL + 1e-5;
        Self {
            d,
            accel: a,
            jerk: j,
            arc_error,
            limit,
            max_travel: speed * DT + 1e-8,
            decay,
            order: if j > 0. { 3 } else { 2 },
        }
    }
    pub fn travel(&self, a: Point, b: Point) -> bool {
        a.d2(b) <= sq(self.max_travel)
    }
    // The same starting separation normal is used at both endpoints.
    pub fn margin(&self, x: &Body, y: &Body, end_x: &Body, end_y: &Body, refined: bool) -> f64 {
        let delta = x.p.sub(y.p);
        let distance = delta.norm();
        if !distance.is_finite() || distance <= 0. {
            return f64::NEG_INFINITY;
        }
        let project = |p: Point, q: Point| delta.dot(p.sub(q)) / distance;
        let b0 = distance - self.d;
        let b1 = project(end_x.p, end_y.p) - self.d;
        let v0 = project(x.velocity, y.velocity);
        let v1 = project(end_x.velocity, end_y.velocity);
        let first = b0 + v0 * INV;
        let position = b0.min(b1) - self.arc_error;
        if refined && position + RESERVE < RELEASE_GAP + TOL {
            return f64::NEG_INFINITY;
        }
        let discrete = (b1 - self.decay * b0) / (1. - self.decay);
        if self.order == 2 {
            let lower = position + (v0 + v1 - self.accel * DT) * INV - self.accel * sq(INV);
            return b0.min(first).min(lower).min(discrete);
        }
        let (
            Drive::Forest { thrust: p, .. },
            Drive::Forest { thrust: q, .. },
            Drive::Forest { thrust: r, .. },
            Drive::Forest { thrust: s, .. },
        ) = (&x.drive, &y.drive, &end_x.drive, &end_y.drive)
        else {
            return f64::NEG_INFINITY;
        };
        let a0 = project(*p, *q);
        let a1 = project(*r, *s);
        let second = b0 + 2. * v0 * INV + a0 * sq(INV);
        let velocity = v0.min(v1) - self.jerk * sq(DT) / 8.;
        let accel = (a0 + a1 - self.jerk * DT) / 2.;
        let lower = position + 3. * velocity * INV + 3. * accel * sq(INV) - self.jerk * INV.powi(3);
        b0.min(first).min(second).min(lower).min(discrete)
    }
    pub fn allowed(&self, a: &[Body], b: &[Body], shift: i32, refined: bool) -> bool {
        let end = (b.len() as i32 - 1).max(a.len() as i32 - 1 + shift);
        let mut k = shift.min(0) - 1;
        while k <= end {
            let x = held(a, k - shift);
            let y = held(b, k);
            let d2 = x.p.d2(y.p);
            if d2 > sq(self.limit) {
                k += next_check(d2, self.limit, 2. * self.max_travel);
                continue;
            }
            if self.margin(x, y, held(a, k + 1 - shift), held(b, k + 1), refined) < TOL {
                return false;
            }
            k += 1
        }
        true
    }
}
pub(super) fn separation(a: Point, b: Point, c: Point, d: Point) -> f64 {
    let x = a.sub(c);
    let dx = b.sub(d).sub(x);
    let den = dx.dot(dx);
    let k = (-x.dot(dx) / if den == 0. { 1. } else { den }).clamp(0., 1.);
    x.plus(dx, k).norm()
}
