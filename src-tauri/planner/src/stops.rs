use super::*;
use std::collections::HashSet;
const VARIANTS: [f64; 11] = [
    1., 0.5, 0.75, 0.625, 0.375, 0.25, 0.125, 0.0625, 0.03125, 0.015625, 0.0078125,
];

pub(super) type Response = Arc<Halt>;
pub(super) struct Halt {
    pub stop: Stop,
    pub states: Vec<Body>,
    pub length: f64,
    pub tail: Stop,
}
#[derive(Clone, Copy)]
pub(super) struct Snapshot<'a> {
    pub motions: &'a [Arc<Motion>],
    pub curves: &'a [Arc<Curve>],
    pub t: f64,
    pub ctx: Context,
    pub range: f64,
}
impl Snapshot<'_> {
    pub fn project(
        &self,
        i: usize,
        delay: f64,
        fraction: f64,
        stored: Option<&Stop>,
    ) -> Option<Response> {
        let old = &self.motions[i];
        let ctx = self.ctx;
        let now = old.at(self.t + delay);
        let tail = match stored {
            Some(s) => s.clone(),
            None => old.stopping(now, self.t + delay, &self.curves[i], ctx, fraction)?,
        };
        if now.splice(tail.leg.at(0.)) >= 1e-6 {
            return None;
        }
        let leg = tail.leg.delayed(old, self.t, delay);
        let n = (leg.duration / DT).ceil() as usize;
        let mut length = 0.;
        let mut states = Vec::<Body>::with_capacity(n + 1);
        for k in 0..=n {
            let q = leg.at(k as f64 * DT);
            let prev = states.last().map_or(q.p, |x| x.p);
            if !q.inside(ctx) || !ctx.policy.travel(prev, q.p) || !ctx.clears_map(prev, q.p) {
                return None;
            }
            states.push(q);
            length += prev.d2(q.p).sqrt();
        }
        if tail.parked.speed > 1e-7 || tail.parked.w.abs() > 1e-7 {
            return None;
        }
        let stop = Stop {
            leg,
            parked: tail.parked,
            fraction: tail.fraction,
        };
        Some(Arc::new(Halt {
            stop,
            states,
            length,
            tail,
        }))
    }
    fn count(&self, i: usize, delay: f64) -> usize {
        if self.ctx.mode == Sea && self.motions[i].at(self.t + delay).speed < 0.5 {
            VARIANTS.len()
        } else {
            5
        }
    }
    pub fn first(&self, i: usize, delay: f64, unseen: bool) -> Option<Response> {
        VARIANTS[..self.count(i, delay)]
            .iter()
            .filter_map(|&f| self.project(i, delay, f, None))
            .find(|h| !unseen || h.unseen(&self.ctx.policy, self.range))
    }
    pub fn choose(
        &self,
        ids: &[usize],
        delays: &[f64],
        accept: impl Fn(&[Response]) -> bool,
    ) -> std::result::Result<Vec<Response>, Vec<usize>> {
        let n = ids.len();
        let mut s = Search {
            snapshot: *self,
            ids,
            delays,
            accept,
            counts: ids
                .iter()
                .zip(delays)
                .map(|(&i, &d)| self.count(i, d))
                .collect(),
            choices: vec![0; n],
            lists: vec![vec![]; n],
            index: vec![0; n],
            conflict: vec![],
            seen: HashSet::new(),
        };
        for (i, &id) in ids.iter().enumerate() {
            if !s.has(i, 0) {
                return Err(vec![id]);
            }
        }
        s.visit().ok_or(s.conflict)
    }
}
impl Halt {
    pub fn unseen(&self, c: &Barrier, range: f64) -> bool {
        if range > c.limit + 2. * self.length {
            return true;
        }
        let gap = (range - c.d) / 2.;
        let (a, j, l) = (c.accel / 2., c.jerk / 2., GAIN);
        let mut path = 0.;
        for (k, x) in self.states.iter().enumerate() {
            let y = held(&self.states, k as i32 + 1);
            let start = gap - path;
            path += x.p.d2(y.p).sqrt();
            let end = gap - path;
            let bound = end - c.arc_error / 2.;
            let first = start - x.speed / l;
            let lower = if c.order == 3 {
                let (Drive::Forest { thrust: ax, .. }, Drive::Forest { thrust: ay, .. }) =
                    (x.drive, y.drive)
                else {
                    return false;
                };
                let combined = |v: Point, d: Point| {
                    let p = v.x + (ax.x + d.x) / (2. * l);
                    let q = v.y + (ax.y + d.y - 2. * GRAVITY) / (2. * l);
                    let r = v.z + (ax.z + d.z) / (2. * l);
                    p.hypot(q).hypot(r)
                };
                let third = bound
                    - 3. * (combined(x.velocity, ay).max(combined(y.velocity, ay))
                        + j * sq(DT) / 8.)
                        / l
                    - 3. * j * DT / (2. * sq(l))
                    - j / l.powi(3);
                let entry = start
                    - 2. * combined(
                        x.velocity,
                        Point {
                            y: GRAVITY,
                            ..Point::default()
                        },
                    ) / l;
                third.min(entry)
            } else {
                bound - (x.speed + y.speed + a * DT) / l - a / sq(l)
            };
            if start
                .min(first)
                .min(lower)
                .min((end - c.decay * start) / (1. - c.decay))
                < TOL / 2. + 1e-8
            {
                return false;
            }
        }
        true
    }
    pub fn compatible(&self, y: &Halt, c: &Barrier) -> bool {
        if self.states[0].p.d2(y.states[0].p) > sq(c.limit + self.length + y.length) {
            return true;
        }
        let a = &self.states;
        let b = &y.states;
        for k in 0..a.len().max(b.len()) as i32 {
            if c.margin(
                held(a, k),
                held(b, k),
                held(a, k + 1),
                held(b, k + 1),
                false,
            ) < TOL
            {
                return false;
            }
        }
        true
    }
}
pub(super) fn measure_stops(stops: &[Response], ctx: Context) -> (f64, f64) {
    let (mut gap, mut minimum) = (f64::INFINITY, f64::INFINITY);
    for (i, x) in stops.iter().enumerate() {
        for y in &stops[..i] {
            let a = &x.states;
            let b = &y.states;
            for k in 0..a.len().max(b.len()) as i32 {
                let (u, w, r, s) = (held(a, k), held(b, k), held(a, k + 1), held(b, k + 1));
                minimum = minimum.min(ctx.policy.margin(u, w, r, s, false));
                gap = gap.min(separation(u.p, r.p, w.p, s.p) - 2. * ctx.radius);
            }
        }
    }
    (gap, minimum)
}

// One brake per member, shared across all pairs. The search order and cap
// are part of the reference algorithm and must not depend on hash iteration.
struct Search<'a, F> {
    snapshot: Snapshot<'a>,
    ids: &'a [usize],
    delays: &'a [f64],
    accept: F,
    counts: Vec<usize>,
    choices: Vec<usize>,
    lists: Vec<Vec<Response>>,
    index: Vec<usize>,
    conflict: Vec<usize>,
    seen: HashSet<Vec<usize>>,
}
impl<F: Fn(&[Response]) -> bool> Search<'_, F> {
    fn has(&mut self, i: usize, k: usize) -> bool {
        let list = &mut self.lists[i];
        let snapshot = self.snapshot;
        while list.len() <= k && self.index[i] < self.counts[i] {
            let f = VARIANTS[self.index[i]];
            self.index[i] += 1;
            let Some(h) = snapshot.project(self.ids[i], self.delays[i], f, None) else {
                continue;
            };
            if h.stop.parked.s < h.states[0].s - 1e-7
                || !h.unseen(&snapshot.ctx.policy, snapshot.range)
                || list.iter().any(|v| v.stop.fraction == h.stop.fraction)
            {
                continue;
            }
            if h.tail.leg.duration < 1e-10 {
                self.index[i] = self.counts[i]
            }
            list.push(h);
        }
        list.len() > k
    }
    fn visit(&mut self) -> Option<Vec<Response>> {
        if self.seen.len() >= 192 || !self.seen.insert(self.choices.clone()) {
            return None;
        }
        let stops: Vec<_> = self
            .choices
            .iter()
            .enumerate()
            .map(|(i, &k)| self.lists[i][k].clone())
            .collect();
        let mut implicated = None;
        'test: for i in 1..self.ids.len() {
            for j in 0..i {
                if !stops[i].compatible(&stops[j], &self.snapshot.ctx.policy) {
                    implicated = Some([j, i]);
                    if self.conflict.is_empty() {
                        self.conflict = vec![self.ids[j], self.ids[i]]
                    }
                    break 'test;
                }
            }
        }
        if implicated.is_none() && (self.accept)(&stops) {
            return Some(stops);
        }
        for i in 0..self.ids.len() {
            if implicated.is_some_and(|pair| !pair.contains(&i)) || self.choices[i] != 0 {
                continue;
            }
            let mut j = 1;
            while self.has(i, j) {
                self.choices[i] = j;
                let result = self.visit();
                self.choices[i] = 0;
                if result.is_some() {
                    return result;
                }
                j += 1;
            }
        }
        None
    }
}
