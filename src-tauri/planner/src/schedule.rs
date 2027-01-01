use super::*;
use std::collections::HashSet;

pub(super) struct Plan {
    pub shifts: Vec<f64>,
    pub limiting: Minimum,
    pub stop_rejected: usize,
    pub tested: usize,
    pub rejected: usize,
    pub refined: bool,
}
pub(super) struct Minimum {
    pub value: f64,
    pub first: usize,
    pub second: usize,
    pub time: f64,
}
fn minimum(
    paths: &[Vec<Body>],
    slots: &[i32],
    c: Barrier,
    commit: f64,
    refined: bool,
) -> Option<Minimum> {
    let mut result = Minimum {
        value: f64::INFINITY,
        first: 0,
        second: 0,
        time: 0.,
    };
    for j in 1..paths.len() {
        for i in 0..j {
            let (a, b) = (&paths[i], &paths[j]);
            let (u, v) = (slots[i] * TICKS, slots[j] * TICKS);
            let end = (u + a.len() as i32 - 1).max(v + b.len() as i32 - 1);
            let (mut x, mut y) = (held(a, -u), held(b, -v));
            for k in 0..=end {
                let (r, s) = (held(a, k + 1 - u), held(b, k + 1 - v));
                let m = c.margin(x, y, r, s, refined);
                if m < TOL {
                    return None;
                }
                if m < result.value {
                    result = Minimum {
                        value: m,
                        first: i,
                        second: j,
                        time: ((commit / DT).floor() + k as f64) * DT,
                    }
                }
                x = r;
                y = s;
            }
        }
    }
    Some(result)
}
fn timed_path(leg: &Leg, ctx: Context, commit: f64) -> Option<Vec<Body>> {
    let phase = (commit / DT).floor() * DT - commit;
    let n = ((leg.duration - phase) / DT).ceil() as usize;
    let mut path = Vec::<Body>::with_capacity(n + 1);
    for k in 0..=n {
        let q = leg.at((k as f64 * DT + phase).max(0.));
        let prev = path.last().map_or(q.p, |x| x.p);
        if !q.inside(ctx) || !ctx.policy.travel(prev, q.p) || !ctx.clears_map(prev, q.p) {
            return None;
        }
        path.push(q)
    }
    Some(path)
}
// Test a possible joint stop at every future decision along a proposed
// release. Successful pairs are reusable only for identical local phases.
struct Guard<'a> {
    base: i32,
    ctx: Context,
    range: f64,
    paths: &'a [Vec<Body>],
    curves: &'a [Arc<Curve>],
    motions: Vec<Arc<Motion>>,
    cached: Vec<Option<Response>>,
    recent: Vec<i32>,
    verified: Vec<Vec<HashSet<i32>>>,
}
impl<'a> Guard<'a> {
    fn new(
        legs: &[Leg],
        ctx: Context,
        range: f64,
        commit: f64,
        paths: &'a [Vec<Body>],
        curves: &'a [Arc<Curve>],
    ) -> Option<Self> {
        let mut motions = Vec::new();
        let n = legs.len();
        for (leg, path) in legs.iter().zip(paths) {
            let parked = path[0];
            let brake = Stop {
                leg: Leg::fixed(parked),
                parked,
                fraction: 1.,
            };
            motions.push(Arc::new(
                Motion::resume(brake, 0., commit, leg.clone(), None).ok()?,
            ));
        }
        Some(Self {
            base: (commit / DT).floor() as i32,
            ctx,
            range,
            paths,
            curves,
            motions,
            cached: vec![None; n],
            recent: vec![i32::MIN; n],
            verified: (0..n).map(|i| vec![HashSet::new(); i]).collect(),
        })
    }
    fn prepare(&mut self, i: usize, k: i32) {
        let phase = k.clamp(-2, self.paths[i].len() as i32);
        if self.recent[i] == phase {
            return;
        }
        self.recent[i] = phase;
        let view = Snapshot {
            ctx: self.ctx,
            range: self.range,
            t: (self.base + phase) as f64 * DT,
            motions: &self.motions,
            curves: self.curves,
        };
        self.cached[i] = view.first(i, STEP, true)
    }
    fn check(&mut self, slots: &[i32]) -> Option<Vec<usize>> {
        let offsets: Vec<_> = slots.iter().map(|&s| s * TICKS).collect();
        let total = self
            .paths
            .iter()
            .zip(&offsets)
            .map(|(p, &u)| p.len() as i32 + u)
            .max()?;
        let active: Vec<_> = self
            .motions
            .iter()
            .zip(&offsets)
            .map(|(m, &d)| {
                let mut a = (**m).clone();
                a.depart += d as f64 * DT;
                a.finish += d as f64 * DT;
                Arc::new(a)
            })
            .collect();
        for k in (-(self.base % 2)..total).step_by(2) {
            let mut close = 0u32;
            let mut failed = false;
            for i in 1..self.paths.len() {
                for j in 0..i {
                    let (u, v) = (k - offsets[i], k - offsets[j]);
                    if u <= -2 && v <= -2 {
                        continue;
                    }
                    if held(&self.paths[i], u).p.d2(held(&self.paths[j], v).p) > sq(self.range) {
                        continue;
                    }
                    close |= 1 << i | 1 << j;
                    let sample = u * WIDTH + slots[i] - slots[j];
                    if self.verified[i][j].contains(&sample) {
                        continue;
                    }
                    self.prepare(i, u);
                    self.prepare(j, v);
                    if let (Some(a), Some(b)) = (&self.cached[i], &self.cached[j]) {
                        if a.compatible(b, &self.ctx.policy) {
                            self.verified[i][j].insert(sample);
                            continue;
                        }
                    }
                    failed = true;
                }
            }
            if failed {
                let ids: Vec<_> = (0..slots.len()).filter(|i| close & (1 << i) != 0).collect();
                let snap = Snapshot {
                    ctx: self.ctx,
                    range: self.range,
                    t: (self.base + k) as f64 * DT,
                    motions: &active,
                    curves: self.curves,
                };
                if let Err(bad) = snap.choose(&ids, &vec![STEP; ids.len()], |_| true) {
                    return Some(bad);
                }
            }
        }
        None
    }
}
fn orders(legs: &[Leg]) -> (Vec<Vec<usize>>, Vec<usize>) {
    let order: Vec<_> = (0..legs.len()).collect();
    let mut longest = order.clone();
    longest.sort_by(|&a, &b| order_f64(legs[b].duration, legs[a].duration));
    let mut orders = Vec::new();
    for mut list in [
        order.clone(),
        order.into_iter().rev().collect(),
        longest.clone(),
        longest.iter().rev().copied().collect(),
    ] {
        for _ in 0..legs.len() {
            if !orders.contains(&list) {
                orders.push(list.clone())
            }
            list.rotate_left(1);
        }
    }
    (orders, longest)
}
use super::order as order_f64;
fn key(n: usize, i: usize, j: usize, d: i32) -> usize {
    let (a, b, offset) = if i < j { (i, j, d) } else { (j, i, -d) };
    (a * n + b) * WIDTH as usize + (offset + LAST) as usize
}
#[derive(Default)]
struct Selection {
    score: f64,
    slots: Option<Vec<i32>>,
    priority: Vec<usize>,
}
fn score(duration: f64, cost: i32) -> f64 {
    duration + 0.03 * cost as f64 * SLOT
}
struct SlotSearch<'a> {
    paths: &'a [Vec<Body>],
    legs: &'a [Leg],
    c: Barrier,
    timing: &'a mut Timing,
    longest: &'a [usize],
    excluded: &'a mut HashSet<usize>,
    refined: bool,
    cache: Vec<i8>,
    tested: usize,
    rejected: usize,
}
impl SlotSearch<'_> {
    fn earliest(
        &mut self,
        i: usize,
        slots: &[i32],
        placed: &[usize],
        mut wait: i32,
    ) -> Option<i32> {
        'retry: while wait <= LAST {
            for &j in placed {
                let d = wait - slots[j];
                if !self.refined {
                    let skip = self.timing.skip(i, j, d);
                    if skip > 0 {
                        wait += skip;
                        continue 'retry;
                    }
                }
                let cell = key(self.paths.len(), i, j, d);
                if !self.excluded.is_empty() && self.excluded.contains(&cell) {
                    wait += 1;
                    continue 'retry;
                }
                if self.cache[cell] == 0 {
                    let (a, b, shift) = if i < j { (i, j, d) } else { (j, i, -d) };
                    let ok =
                        self.c
                            .allowed(&self.paths[a], &self.paths[b], shift * TICKS, self.refined);
                    self.tested += 1;
                    if !ok {
                        self.rejected += 1
                    }
                    self.cache[cell] = if ok { 1 } else { -1 };
                }
                if self.cache[cell] < 0 {
                    wait += 1;
                    continue 'retry;
                }
            }
            return Some(wait);
        }
        None
    }
    fn evaluate(&mut self, trial: &[usize], best: &mut Selection) {
        let mut offsets = [0; MAX];
        let (mut cost, mut duration) = (0, 0f64);
        for (k, &i) in trial.iter().enumerate() {
            let Some(delay) = self.earliest(i, &offsets, &trial[..k], 0) else {
                return;
            };
            offsets[i] = delay;
            cost += delay;
            duration = duration.max(self.legs[i].duration + delay as f64 * SLOT);
            if score(duration, cost) >= best.score {
                return;
            }
        }
        best.score = score(duration, cost);
        best.slots = Some(offsets[..trial.len()].to_vec());
        best.priority = trial.to_vec();
    }
    fn improve(
        &mut self,
        p: &mut Prefix,
        best: &mut Selection,
        cost: i32,
        duration: f64,
        parent: &[i32; MAX],
    ) {
        if p.visited.len() >= p.budget || !p.visited.insert(p.partial) {
            return;
        }
        let (mut lower_cost, mut lower_time) = (cost, duration);
        let mut floor = [0; MAX];
        for &i in self.longest {
            if p.partial[i] >= 0 {
                continue;
            }
            let Some(delay) = self.earliest(i, &p.partial, &p.placed, parent[i]) else {
                return;
            };
            floor[i] = delay;
            lower_cost += delay;
            lower_time = lower_time.max(self.legs[i].duration + delay as f64 * SLOT);
            if score(lower_time, lower_cost) >= best.score {
                return;
            }
        }
        if p.placed.len() == self.legs.len() {
            if score(duration, cost) < best.score {
                best.score = score(duration, cost);
                best.slots = Some(p.partial[..self.legs.len()].to_vec())
            }
            return;
        }
        for &i in self.longest {
            if p.partial[i] >= 0 {
                continue;
            }
            let delay = floor[i];
            p.partial[i] = delay;
            p.placed.push(i);
            self.improve(
                p,
                best,
                cost + delay,
                duration.max(self.legs[i].duration + delay as f64 * SLOT),
                &floor,
            );
            p.placed.pop();
            p.partial[i] = -1;
            if p.visited.len() >= p.budget || score(lower_time, lower_cost) >= best.score {
                break;
            }
        }
    }
    fn find(&mut self, orders: &[Vec<usize>], guard: &mut Guard, commit: f64) -> Option<Plan> {
        let n = self.legs.len();
        for _ in 0..=96 {
            let mut best = Selection {
                score: f64::INFINITY,
                ..Default::default()
            };
            for trial in orders {
                self.evaluate(trial, &mut best)
            }
            for _ in 0..2 {
                if n <= 3 || best.priority.is_empty() {
                    break;
                }
                let seed = best.priority.clone();
                for i in 0..n {
                    for j in 0..n {
                        if i == j {
                            continue;
                        }
                        let mut candidate = seed.clone();
                        let id = candidate.remove(i);
                        candidate.insert(j, id);
                        self.evaluate(&candidate, &mut best);
                    }
                }
                if seed == best.priority {
                    break;
                }
            }
            if n > 3 || best.slots.is_none() {
                let mut prefix = Prefix {
                    partial: [-1; MAX],
                    placed: Vec::new(),
                    visited: HashSet::new(),
                    budget: if n <= 8 || best.slots.is_none() {
                        4096
                    } else {
                        768
                    },
                };
                self.improve(&mut prefix, &mut best, 0, 0., &[0; MAX]);
            }
            let slots = best.slots?;
            if let Some(blocked) = guard.check(&slots) {
                if blocked.len() != 2 {
                    return None;
                }
                let (i, j) = (blocked[0], blocked[1]);
                self.excluded.insert(key(n, i, j, slots[i] - slots[j]));
                continue;
            }
            let limiting = minimum(self.paths, &slots, self.c, commit, self.refined)?;
            return Some(Plan {
                shifts: slots.into_iter().map(|s| s as f64 * SLOT).collect(),
                limiting,
                stop_rejected: self.excluded.len(),
                tested: self.tested,
                rejected: self.rejected,
                refined: self.refined,
            });
        }
        None
    }
}
struct Prefix {
    partial: [i32; MAX],
    placed: Vec<usize>,
    visited: HashSet<[i32; MAX]>,
    budget: usize,
}
pub(super) fn solve(
    legs: &[Leg],
    ctx: Context,
    curves: &[Arc<Curve>],
    commit: f64,
    range: f64,
) -> Option<Plan> {
    let n = legs.len();
    let starts: Vec<_> = legs.iter().map(|l| l.at(0.).p).collect();
    let mut ids: Vec<_> = (0..n).collect();
    ids.sort_by(|&i, &j| starts[i].compare(starts[j]));
    let legs: Vec<_> = ids.iter().map(|&i| legs[i].clone()).collect();
    let curves: Vec<_> = ids.iter().map(|&i| curves[i].clone()).collect();
    let mut timing = Timing::new(&legs, ctx)?;
    let paths = legs
        .iter()
        .map(|l| timed_path(l, ctx, commit))
        .collect::<Option<Vec<_>>>()?;
    let (trials, longest) = orders(&legs);
    let mut guard = Guard::new(&legs, ctx, range, commit, &paths, &curves)?;
    let mut excluded = HashSet::new();
    for refined in [false, true] {
        let mut search = SlotSearch {
            paths: &paths,
            legs: &legs,
            c: ctx.policy,
            timing: &mut timing,
            longest: &longest,
            excluded: &mut excluded,
            refined,
            cache: vec![0; n * n * WIDTH as usize],
            tested: 0,
            rejected: 0,
        };
        if let Some(mut plan) = search.find(&trials, &mut guard, commit) {
            let shifts = plan.shifts.clone();
            for (i, &id) in ids.iter().enumerate() {
                plan.shifts[id] = shifts[i]
            }
            plan.limiting.first = ids[plan.limiting.first];
            plan.limiting.second = ids[plan.limiting.second];
            return Some(plan);
        }
    }
    None
}
