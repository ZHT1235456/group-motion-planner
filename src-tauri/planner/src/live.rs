use super::*;

/// One atomic physics tick. The previous step remains usable on any failure.
pub struct Simulation {
    cfg: Config,
    ctx: Context,
    curves: Vec<Arc<Curve>>,
    accepted: Motions,
    routes: Vec<Route>,
    meetings: Ledger,
    latest: Vec<Sample>,
    done: bool,
    k: usize,
    closest: f64,
    closest_time: f64,
    checks: Checks,
    waiting: Vec<Waiting>,
    saved: Vec<Option<Stop>>,
    intents: Vec<u32>,
}
impl Simulation {
    pub fn new(cfg: Config) -> Result<Self> {
        let ctx = cfg.context()?;
        if cfg.range < ctx.policy.limit {
            return Err("感知半径不足以覆盖当前步的屏障检查".into());
        }
        let routes = cfg.routes()?;
        let curves: Vec<_> = routes.iter().map(|r| Curve::new(ctx.mode, r)).collect();
        let accepted = curves
            .iter()
            .map(|c| Motion::initial(c, ctx).map(Arc::new))
            .collect::<Result<Vec<_>>>()?;
        let mut run = Self {
            cfg,
            ctx,
            curves,
            accepted,
            routes,
            meetings: vec![],
            latest: vec![],
            done: false,
            k: 0,
            closest: f64::INFINITY,
            closest_time: 0.,
            checks: Checks::default(),
            waiting: vec![],
            saved: vec![None; cfg.count],
            intents: individual(cfg.count),
        };
        run.step()?;
        Ok(run)
    }
    pub fn routes(&self) -> &[Route] {
        &self.routes
    }
    pub fn meetings(&self) -> &[Arc<Meeting>] {
        &self.meetings
    }
    pub fn latest(&self) -> &[Sample] {
        &self.latest
    }
    pub fn done(&self) -> bool {
        self.done
    }
    pub fn time(&self) -> f64 {
        self.tick() as f64 * DT
    }
    pub fn tick(&self) -> usize {
        self.k - 1
    }
    pub fn closest(&self) -> f64 {
        self.closest
    }
    pub fn closest_time(&self) -> f64 {
        self.closest_time
    }
    pub fn checks(&self) -> Checks {
        self.checks
    }
    pub fn step(&mut self) -> Result<()> {
        if self.done {
            return Ok(());
        }
        if self.k >= 3600 {
            return Err("仿真时限内未能全部抵达".into());
        }
        let t = self.k as f64 * DT;
        let n = self.cfg.count;
        let mut frame: Vec<_> = self
            .accepted
            .iter()
            .enumerate()
            .map(|(i, m)| {
                let body = m.at(t);
                Sample {
                    body,
                    phase: m.phase(t, body, &self.meetings),
                    peers: 0,
                    known: self.latest.get(i).map_or(1 << i, |q| q.known),
                    group: 0,
                    depart: m.depart,
                    barrier_peer: -1,
                    barrier_margin: f64::INFINITY,
                }
            })
            .collect();
        let components = link(&mut frame, self.cfg.range, &self.latest);
        let shared: Vec<_> = frame
            .iter()
            .enumerate()
            .map(|(i, q)| q.peers & self.latest.get(i).map_or(0, |x| x.peers))
            .collect();
        let ids: Vec<_> = (0..n).collect();
        let mut heard = spread(&ids, &shared, &self.intents);
        for (h, q) in heard.iter_mut().zip(&frame) {
            *h |= q.peers
        }
        let decision = self.k.is_multiple_of(2);
        let mut stage = Stage {
            run: self,
            t,
            frame,
            heard,
            ledger: self.meetings.clone(),
            motions: self.accepted.clone(),
            waiting: Vec::new(),
            checks: self.checks,
            reserve: if decision { vec![None; n] } else { vec![] },
        };
        stage.advance_groups()?;
        if decision {
            stage.decide(components)?
        }
        let minimum = stage.validate()?;
        let changed = stage.changed();
        stage
            .waiting
            .retain(|w| w.current(&stage.ledger, &stage.motions));
        let Stage {
            frame,
            ledger,
            motions,
            waiting,
            heard,
            checks,
            reserve,
            ..
        } = stage;
        if minimum < self.closest {
            self.closest_time = t
        }
        self.closest = minimum;
        self.intents = heard
            .into_iter()
            .enumerate()
            .map(|(i, bits)| (bits & !changed) | (1 << i))
            .collect();
        self.accepted = motions;
        self.meetings = ledger;
        self.waiting = waiting;
        if decision {
            self.saved = reserve
        }
        self.checks = checks;
        self.done = frame
            .iter()
            .all(|q| matches!(q.phase, Phase::Done | Phase::Blocked));
        self.latest = frame;
        self.k += 1;
        Ok(())
    }
}
struct Stage<'a> {
    run: &'a Simulation,
    t: f64,
    frame: Vec<Sample>,
    heard: Vec<u32>,
    ledger: Ledger,
    motions: Motions,
    waiting: Vec<Waiting>,
    checks: Checks,
    reserve: Vec<Option<Stop>>,
}
fn spatial(groups: &mut [Vec<usize>], frame: &[Sample]) {
    let cmp = |i: usize, j: usize| frame[i].body.p.compare(frame[j].body.p);
    for group in &mut *groups {
        group.sort_by(|&i, &j| cmp(i, j))
    }
    groups.sort_by(|a, b| cmp(a[0], b[0]))
}
impl Stage<'_> {
    fn snap(&self) -> Snapshot<'_> {
        Snapshot {
            motions: &self.motions,
            curves: &self.run.curves,
            ctx: self.run.ctx,
            t: self.t,
            range: self.run.cfg.range,
        }
    }
    fn changed(&self) -> u32 {
        let mut mask = 0;
        for (i, (m, old)) in self.motions.iter().zip(&self.run.accepted).enumerate() {
            if !Arc::ptr_eq(m, old) {
                mask |= 1 << i
            }
        }
        mask
    }
    fn install(&mut self, i: usize, m: Arc<Motion>) {
        let q = &mut self.frame[i];
        q.body = m.at(self.t);
        q.phase = m.phase(self.t, q.body, &self.ledger);
        q.depart = m.depart;
        self.motions[i] = m;
    }
    fn add(&mut self, proposal: Proposal) {
        self.waiting.push(Waiting {
            event: self.ledger.len(),
            ..Default::default()
        });
        self.ledger.push(Arc::new(proposal.event));
        for (i, m) in proposal.ids.into_iter().zip(proposal.programs) {
            self.install(i, Arc::new(m))
        }
    }
    fn advance_groups(&mut self) -> Result<()> {
        for old in &self.run.waiting {
            if !old.current(&self.ledger, &self.motions) {
                continue;
            }
            let mut w = old.clone();
            let id = w.event;
            let event = self.ledger[id].clone();
            if let Some((update, programs)) = w.advance(&event, &self.frame, self.snap())? {
                self.ledger[id] = Arc::new(update);
                for (&i, m) in event.members.iter().zip(programs) {
                    self.install(i, Arc::new(m))
                }
            } else {
                self.waiting.push(w)
            }
        }
        Ok(())
    }
    fn decide(&mut self, mut checks: Vec<Vec<usize>>) -> Result<()> {
        let revised = self.changed();
        if revised != 0 {
            for (i, q) in self.frame.iter().enumerate() {
                let members = self.motions[i]
                    .event
                    .map(|e| &self.ledger[e])
                    .filter(|e| e.acknowledged_at == Some(self.t))
                    .map_or(0, |e| bits(&e.members));
                self.heard[i] = (self.heard[i] & !revised) | q.peers | (1 << i) | members;
            }
        }
        let edges: Vec<_> = self
            .frame
            .iter()
            .enumerate()
            .map(|(i, q)| q.peers | 1 << i)
            .collect();
        for (i, &e) in edges.iter().enumerate() {
            if e == 1 << i {
                checks.push(vec![i])
            }
        }
        spatial(&mut checks, &self.frame);
        for component in &checks {
            self.component(component, &edges)?
        }
        self.checks.decisions += 1;
        Ok(())
    }
    fn park(&mut self, ids: &[usize], component: &[usize]) -> Result<()> {
        let msg = "已抵达成员占用航路，无法安全停车";
        let braking = self
            .snap()
            .choose(ids, &vec![0.; ids.len()], |_| true)
            .map_err(|_| msg)?;
        let base: Vec<_> = braking
            .iter()
            .map(|h| Arc::new(Motion::hold(h.stop.clone(), self.t)))
            .collect();
        for (k, &i) in ids.iter().enumerate() {
            for &j in component {
                if i == j {
                    continue;
                }
                let other = ids
                    .iter()
                    .position(|&id| id == j)
                    .map_or(&self.motions[j], |index| &base[index]);
                if !compatible(&base[k], other, self.t, self.run.ctx) {
                    return Err(msg.into());
                }
            }
        }
        for (&i, m) in ids.iter().zip(base) {
            self.install(i, m)
        }
        Ok(())
    }
    fn prepare(&mut self, component: &[usize], active: &[usize], risk: Risk) -> Result<()> {
        if risk.pair.iter().any(|i| !active.contains(i)) {
            let moving: Vec<_> = risk
                .pair
                .into_iter()
                .filter(|i| active.contains(i))
                .collect();
            return self.park(&moving, component);
        }
        let Some(defaults) = active
            .iter()
            .map(|&i| self.snap().first(i, 0., false))
            .collect::<Option<Vec<_>>>()
        else {
            return Ok(());
        };
        let graph = stable_edges(active, &self.frame, &defaults, self.run.cfg.range);
        let mut groups = components(&graph);
        spatial(&mut groups, &self.frame);
        let mut brakes = self.motions.clone();
        for (&i, h) in active.iter().zip(&defaults) {
            brakes[i] = Arc::new(Motion::hold(h.stop.clone(), self.t))
        }
        for ids in groups {
            let current = self.motions[ids[0]].event;
            if current.is_some() && ids.iter().all(|&i| self.motions[i].event == current) {
                continue;
            }
            let snap = self.snap();
            let local_risk;
            let local = if risk.pair.iter().any(|i| ids.contains(i)) {
                &risk
            } else {
                let Some(local) = snap.predict(component, &self.heard, Some(&ids)) else {
                    continue;
                };
                local_risk = local;
                &local_risk
            };
            if ids.iter().any(|&i| {
                let m = &self.motions[i];
                m.assembling(self.t, &self.ledger)
                    && self.ledger[m.event.unwrap()]
                        .members
                        .iter()
                        .any(|j| !ids.contains(j))
            }) {
                continue;
            }
            let subset = snap.affected(&ids, &graph, local, &brakes, &self.heard, &self.ledger);
            let request = Request {
                frame: &self.frame,
                component,
                risk: local,
                candidates: &ids,
                edges: &graph,
                event: self.ledger.len(),
            };
            let outcome = snap.reserve(&subset, &request, None).or_else(|| {
                if subset.len() < ids.len() {
                    snap.reserve(&ids, &request, None)
                } else {
                    None
                }
            });
            if let Some(p) = outcome {
                self.add(p)
            }
        }
        Ok(())
    }
    fn fallback(
        &mut self,
        component: &[usize],
        active: &[usize],
        edges: &[u32],
        risk: Risk,
    ) -> Result<()> {
        let fail = || {
            format!(
                "当前局部组没有可接续的制动或放行计划 · {:.2} s · {:?}",
                self.t, risk.pair
            )
        };
        let snap = self.snap();
        let fallback = active
            .iter()
            .map(|&i| {
                let h = snap.project(i, 0., 1., Some(self.run.saved[i].as_ref()?))?;
                if h.unseen(&snap.ctx.policy, snap.range) {
                    Some(h)
                } else {
                    None
                }
            })
            .collect::<Option<Vec<_>>>()
            .ok_or_else(fail)?;
        if active.is_empty() {
            return Err(fail());
        }
        let request = Request {
            frame: &self.frame,
            component,
            risk: &risk,
            candidates: active,
            edges,
            event: self.ledger.len(),
        };
        let plan = if active.len() > 1 {
            snap.reserve(active, &request, Some(&fallback))
        } else {
            None
        };
        if let Some(p) = plan {
            self.add(p)
        } else {
            if measure_stops(&fallback, self.run.ctx).1 < TOL {
                return Err(fail());
            }
            for (&i, h) in active.iter().zip(fallback) {
                self.install(i, Arc::new(Motion::hold(h.stop.clone(), self.t)))
            }
        }
        self.checks.used_reserve += 1;
        Ok(())
    }
    fn outgoing(&self, component: &[usize]) -> std::result::Result<Vec<Response>, Vec<usize>> {
        self.snap()
            .choose(component, &vec![STEP; component.len()], |_| true)
    }
    fn component(&mut self, component: &[usize], edges: &[u32]) -> Result<()> {
        let records = self.ledger.len();
        let waiting = self.waiting.len();
        let existing: Vec<_> = component.iter().map(|&i| self.motions[i].clone()).collect();
        let active: Vec<_> = component
            .iter()
            .copied()
            .filter(|&i| self.frame[i].phase != Phase::Done && !self.motions[i].blocked)
            .collect();
        if component.len() > 1 && !active.is_empty() {
            let snap = self.snap();
            if let Some(risk) = snap
                .incoming(component, &self.frame, &self.ledger)
                .or_else(|| snap.predict(component, &self.heard, None))
            {
                self.prepare(component, &active, risk)?
            }
        }
        self.checks.brake_tests += 1;
        let stops = match self.outgoing(component) {
            Ok(stops) => stops,
            Err(bad) => {
                if bad.is_empty() {
                    return Err("没有获得本轮停车判据".into());
                }
                let point = self.frame[bad[0]]
                    .body
                    .p
                    .mix(self.frame[*bad.last().unwrap()].body.p, 0.5);
                let risk = Risk {
                    point,
                    pair: bad,
                    trigger: Trigger::Reserve,
                };
                // Restore this component before applying the pre-authorised tail.
                for (&id, m) in component.iter().zip(existing) {
                    self.install(id, m)
                }
                self.ledger.truncate(records);
                self.waiting.truncate(waiting);
                self.fallback(component, &active, edges, risk)?;
                self.outgoing(component)
                    .map_err(|_| format!("未能保留下一步共同停车能力 · {:.2} s", self.t))?
            }
        };
        for (&i, h) in component.iter().zip(stops) {
            self.reserve[i] = Some(h.tail.clone())
        }
        Ok(())
    }
    fn validate(&mut self) -> Result<f64> {
        let ctx = self.run.ctx;
        let c = ctx.policy;
        let far = self.run.cfg.range - 2. * ctx.bound * DT - 1e-9;
        let mut minimum = self.run.closest;
        let previous = &self.run.latest;
        let frame = &mut self.frame;
        for i in 0..frame.len() {
            let q = frame[i];
            if !q.body.inside(ctx) {
                return Err(format!("{} 号超出运动或控制输入限制", i + 1));
            }
            let old = previous.get(i).copied().unwrap_or(q);
            if !c.travel(old.body.p, q.body.p) {
                return Err(format!("{} 号单步位移超过屏障使用的速率上界", i + 1));
            }
            if !ctx.clears_map(old.body.p, q.body.p) {
                return Err(format!("{} 号超出通行边界", i + 1));
            }
            if let Some(event) = self.motions[i].event {
                if !matches!(q.phase, Phase::Done | Phase::Blocked | Phase::Travel) {
                    frame[i].group = bits(&self.ledger[event].members)
                }
            }
            for j in 0..i {
                let peer = frame[j];
                let prev = previous.get(j).copied().unwrap_or(peer);
                if old.peers & (1 << j) != 0 {
                    let margin = if previous.is_empty() {
                        q.body.p.d2(peer.body.p).sqrt() - c.d
                    } else {
                        c.margin(&old.body, &prev.body, &q.body, &peer.body, false)
                    };
                    if !margin.is_finite() || margin < TOL {
                        return Err(format!(
                            "{}、{} 号未通过体间屏障检查，已保留上次状态",
                            j + 1,
                            i + 1
                        ));
                    }
                    if !previous.is_empty() {
                        if margin < frame[i].barrier_margin {
                            frame[i].barrier_margin = margin;
                            frame[i].barrier_peer = j as i32
                        }
                        if margin < frame[j].barrier_margin {
                            frame[j].barrier_margin = margin;
                            frame[j].barrier_peer = i as i32
                        }
                    }
                }
                if minimum <= far && q.peers & (1 << j) == 0 {
                    continue;
                }
                minimum = minimum.min(separation(old.body.p, q.body.p, prev.body.p, peer.body.p))
            }
        }
        if minimum <= ctx.radius * 2. {
            return Err("检测到间距不足，仿真已停止".into());
        }
        Ok(minimum)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn config() -> Config {
        Config {
            mode: Road,
            scenario: Single,
            count: 20,
            range: 18.,
        }
    }

    #[test]
    fn failed_physics_step_keeps_commands_reserve_and_ledger() {
        let mut sim = Simulation::new(config()).unwrap();
        while sim.meetings.is_empty() {
            sim.step().unwrap()
        }
        let tick = sim.tick();
        let checks = sim.checks;
        let commands = sim.accepted.clone();
        let before = sim.latest.clone();
        let first = sim.meetings[0].clone();
        let saved: Vec<_> = sim
            .saved
            .iter()
            .map(|x| x.as_ref().map(|s| s.parked.s))
            .collect();
        let bound = sim.ctx.policy.max_travel;
        sim.ctx.policy.max_travel = 0.;
        assert!(sim.step().is_err());
        assert_eq!(sim.tick(), tick);
        assert_eq!(sim.checks, checks);
        assert!(Arc::ptr_eq(&sim.meetings[0], &first));
        for (i, cmd) in commands.iter().enumerate() {
            assert!(Arc::ptr_eq(cmd, &sim.accepted[i]));
            assert_eq!(before[i].body.s, sim.latest[i].body.s);
            assert_eq!(before[i].phase, sim.latest[i].phase);
            assert_eq!(before[i].known, sim.latest[i].known);
            assert_eq!(saved[i], sim.saved[i].as_ref().map(|s| s.parked.s));
        }
        sim.ctx.policy.max_travel = bound;
        sim.step().unwrap();
        assert_eq!(sim.tick(), tick + 1);
    }

    #[test]
    fn interruption_never_commits_an_unacknowledged_offer() {
        let mut sim = Simulation::new(config()).unwrap();
        while !sim.done() {
            sim.step().unwrap();
            for m in &sim.meetings {
                if let Some(ack) = m.acknowledged_at {
                    assert!(ack <= sim.time() && m.commit > ack);
                    assert!(m.departures.iter().all(|&s| s >= m.commit));
                } else {
                    assert!(m.departures.is_empty());
                }
            }
        }
        assert!(sim
            .meetings
            .iter()
            .any(|e| matches!(e.trigger, Trigger::Entry)));
        assert!(sim
            .meetings
            .iter()
            .any(|e| e.acknowledged_at.is_none() && !e.stopped_only));
        assert!(sim.meetings.iter().any(|e| e.hops > 1));
        assert!(sim.latest.iter().all(|q| q.phase == Phase::Done));
    }
}
