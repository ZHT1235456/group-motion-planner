use super::*;
pub(super) fn compatible(a: &Motion, b: &Motion, t: f64, ctx: Context) -> bool {
    let occupied = b.blocked || b.finish <= t;
    let until = if occupied {
        b.stop.max(if a.blocked || !a.finish.is_finite() {
            a.stop
        } else {
            a.finish
        })
    } else {
        t + STEP
    };
    let collides = ctx.radius * 2. + 0.025;
    let (mut x, mut y) = (a.at(t), b.at(t));
    let count = if occupied {
        ((until - t) / DT).ceil() as i32 + 1
    } else {
        2
    };
    for k in 1..=count {
        let (r, s) = (a.at(t + k as f64 * DT), b.at(t + k as f64 * DT));
        if ctx.policy.margin(&x, &y, &r, &s, false) < TOL
            || separation(x.p, r.p, y.p, s.p) <= collides
        {
            return false;
        }
        x = r;
        y = s
    }
    true
}
impl Snapshot<'_> {
    pub fn predict(
        &self,
        members: &[usize],
        heard: &[u32],
        affected: Option<&[usize]>,
    ) -> Option<Risk> {
        let m = self.motions;
        let event = m[members[0]].event;
        if event.is_some() && members.iter().all(|&i| m[i].event == event) {
            return None;
        }
        let ctx = self.ctx;
        let t = self.t;
        let limit = ctx.radius * 2. + 0.29;
        let mut first = (ctx.horizon / STEP).ceil() as i32 + 1;
        let mut tracks = vec![Vec::<Option<Point>>::new(); members.len()];
        let mut at = |i: usize, k: i32| {
            let track = &mut tracks[i];
            let j = k as usize;
            if track.len() <= j {
                track.resize(j + 1, None)
            }
            *track[j].get_or_insert_with(|| m[members[i]].position(t + k as f64 * STEP))
        };
        let eligible = |u: usize, v: usize| {
            if heard[u] & (1 << v) == 0 || heard[v] & (1 << u) == 0 {
                return false;
            }
            if affected.is_some_and(|ids| !ids.contains(&u) && !ids.contains(&v)) {
                return false;
            }
            let (a, b) = (&m[u], &m[v]);
            if (a.blocked || a.finish <= t) && (b.blocked || b.finish <= t) {
                return false;
            }
            a.event.is_none() || a.event != b.event
        };
        let mut risk = None;
        for (i, &u) in members.iter().enumerate() {
            for (j, &v) in members[..i].iter().enumerate() {
                if !eligible(u, v) {
                    continue;
                }
                let mut k = 0;
                while k < first {
                    let (x, y) = (at(i, k), at(j, k));
                    let d2 = x.d2(y);
                    if d2 < sq(limit) {
                        first = k;
                        risk = Some(Risk {
                            point: x.mix(y, 0.5),
                            pair: vec![u, v],
                            trigger: Trigger::Clearance,
                        });
                        break;
                    }
                    k += next_check(d2, limit, 2. * ctx.bound * STEP)
                }
            }
        }
        if risk.is_some() {
            return risk;
        }
        let c = ctx.policy;
        let preview = ctx.speed / ctx.accel
            + if ctx.mode == Forest {
                2. * ctx.accel / JERK
            } else {
                0.
            }
            + STEP;
        let mut last = (preview / DT).ceil() as i32;
        for (i, &u) in members.iter().enumerate() {
            for (j, &v) in members[..i].iter().enumerate() {
                if !eligible(u, v) {
                    continue;
                }
                let (a, b) = (&m[u], &m[v]);
                let mut k = 0;
                while k < last {
                    let now = t + k as f64 * DT;
                    let (x, y) = if k % 2 == 0 {
                        (at(i, k / 2), at(j, k / 2))
                    } else {
                        (a.position(now), b.position(now))
                    };
                    let d2 = x.d2(y);
                    if d2 > sq(c.limit) {
                        k += next_check(d2, c.limit, 2. * c.max_travel);
                        continue;
                    }
                    if c.margin(
                        &a.at(now),
                        &b.at(now),
                        &a.at(now + DT),
                        &b.at(now + DT),
                        false,
                    ) < TOL
                    {
                        last = k;
                        risk = Some(Risk {
                            point: x.mix(y, 0.5),
                            pair: vec![u, v],
                            trigger: Trigger::Barrier,
                        });
                        break;
                    }
                    k += 1
                }
            }
        }
        risk
    }
    fn approaches(&self, m: &Motion, point: Point, extra: f64) -> bool {
        let ctx = self.ctx;
        let threshold = ctx.radius * 2. + ctx.bound * STEP + 0.29 + extra;
        let horizon = self.range / ctx.bound + ctx.speed / ctx.accel;
        let mut j = 0;
        while j <= (horizon / STEP).ceil() as i32 {
            let d = m.position(self.t + j as f64 * STEP).d2(point);
            if d <= sq(threshold) {
                return true;
            }
            j += next_check(d, threshold, ctx.bound * STEP);
        }
        false
    }
    pub fn incoming(&self, component: &[usize], frame: &[Sample], ledger: &Ledger) -> Option<Risk> {
        for &q in component {
            let moving = &self.motions[q];
            if frame[q].phase != Phase::Travel || frame[q].body.speed < 1e-7 {
                continue;
            }
            let now = frame[q].body.p;
            let after = moving.position(self.t + STEP);
            let mut seen = Vec::new();
            for &i in component {
                let peer = &self.motions[i];
                let Some(e) = peer.event else { continue };
                let old = &ledger[e];
                if frame[q].peers & (1 << i) == 0
                    || !peer.assembling(self.t, ledger)
                    || (old.acknowledged_at.is_some() && self.t >= old.commit)
                    || moving.event == Some(e)
                    || seen.contains(&e)
                {
                    continue;
                }
                if after.d2(frame[i].body.p) >= now.d2(frame[i].body.p) {
                    continue;
                }
                seen.push(e);
                if self.approaches(moving, old.conflict, 0.) {
                    return Some(Risk {
                        point: old.conflict,
                        pair: vec![i, q],
                        trigger: Trigger::Entry,
                    });
                }
            }
        }
        None
    }
    pub fn affected(
        &self,
        ids: &[usize],
        graph: &[u32],
        risk: &Risk,
        brakes: &Motions,
        heard: &[u32],
        ledger: &Ledger,
    ) -> Vec<usize> {
        if ids.len() <= 2 || risk.pair.iter().any(|i| !ids.contains(i)) {
            return ids.to_vec();
        }
        let Some(depths) = hops(ids, graph, &risk.pair[..1]) else {
            return ids.to_vec();
        };
        let mut parents = [None; MAX];
        for (j, &id) in ids.iter().enumerate() {
            parents[id] = ids.iter().enumerate().find_map(|(k, &i)| {
                (graph[id] & (1 << i) != 0 && depths[k] + 1 == depths[j]).then_some(i)
            })
        }
        let mut needed = Vec::new();
        fn retain(
            id: usize,
            needed: &mut Vec<usize>,
            parents: &[Option<usize>],
            snap: &Snapshot,
            ledger: &Ledger,
        ) {
            if needed.contains(&id) {
                return;
            }
            needed.push(id);
            if let Some(parent) = parents[id] {
                retain(parent, needed, parents, snap, ledger)
            }
            let m = &snap.motions[id];
            if m.assembling(snap.t, ledger) {
                for &i in &ledger[m.event.unwrap()].members {
                    retain(i, needed, parents, snap, ledger)
                }
            }
        }
        for &i in &risk.pair {
            retain(i, &mut needed, &parents, self, ledger)
        }
        let buffer = sq(self.ctx.speed) / (2. * self.ctx.accel);
        for &j in ids {
            let m = &self.motions[j];
            if m.assembling(self.t, ledger)
                || m.depart > self.t
                || self.approaches(m, risk.point, buffer)
            {
                retain(j, &mut needed, &parents, self, ledger)
            }
        }
        let mut mixed = self.motions.to_vec();
        let mut k = 0;
        while k < needed.len() {
            let i = needed[k];
            mixed[i] = brakes[i].clone();
            for &j in ids {
                if needed.contains(&j) || heard[i] & (1 << j) == 0 || heard[j] & (1 << i) == 0 {
                    continue;
                }
                let pair = [i, j];
                let replaced = Snapshot {
                    motions: &mixed,
                    ..*self
                };
                if self.predict(&pair, heard, None).is_some()
                    || replaced.predict(&pair, heard, None).is_some()
                {
                    retain(j, &mut needed, &parents, self, ledger)
                }
            }
            k += 1;
        }
        ids.iter().copied().filter(|i| needed.contains(i)).collect()
    }
}
