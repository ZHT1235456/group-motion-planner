use super::*;
fn boundary(tick: usize) -> f64 {
    ((tick / 2 + 1) * 2) as f64 * DT
}
pub(super) struct Proposal {
    pub event: Meeting,
    pub ids: Vec<usize>,
    pub programs: Vec<Motion>,
}
pub(super) struct Request<'a> {
    pub frame: &'a [Sample],
    pub component: &'a [usize],
    pub risk: &'a Risk,
    pub candidates: &'a [usize],
    pub edges: &'a [u32],
    pub event: usize,
}
impl Snapshot<'_> {
    pub fn reserve(
        &self,
        ids: &[usize],
        request: &Request,
        fallback: Option<&[Response]>,
    ) -> Option<Proposal> {
        let Request {
            frame,
            component,
            risk,
            candidates,
            edges,
            event,
        } = *request;
        let t = self.t;
        let participants = bits(ids);
        let outside: Vec<_> = component
            .iter()
            .copied()
            .filter(|i| participants & (1 << i) == 0)
            .collect();
        let starts: Vec<_> = risk
            .pair
            .iter()
            .copied()
            .filter(|i| ids.contains(i))
            .collect();
        if starts.is_empty() {
            return None;
        }
        let layers = hops(ids, edges, &starts)?;
        let delays: Vec<_> = layers
            .iter()
            .map(|&h| {
                if fallback.is_some() {
                    0.
                } else {
                    h as f64 * DT
                }
            })
            .collect();
        let stable = |stops: &[Response]| {
            let graph = stable_edges(ids, frame, stops, self.range);
            let Some(actual) = hops(ids, &graph, &starts) else {
                return false;
            };
            if starts.len() > 1 && hops(ids, &graph, &ids[..1]).is_none() {
                return false;
            }
            if fallback.is_none() && actual.iter().zip(&layers).any(|(a, b)| a > b) {
                return false;
            }
            stops.iter().all(|s| {
                outside.iter().all(|&i| {
                    compatible(
                        &Motion::hold(s.stop.clone(), t),
                        &self.motions[i],
                        t,
                        self.ctx,
                    )
                })
            })
        };
        let stops = if let Some(old) = fallback {
            if !stable(old) {
                return None;
            }
            old.to_vec()
        } else {
            self.choose(ids, &delays, stable).ok()?
        };
        let times: Vec<_> = stops.iter().map(|h| t + h.stop.leg.duration).collect();
        let stop = times.iter().copied().fold(0., f64::max);
        let commit = boundary((stop / DT).ceil() as usize + 2 * (ids.len() - 1));
        let (gap, minimum) = measure_stops(&stops, self.ctx);
        if minimum < TOL {
            return None;
        }
        let mut order: Vec<_> = (0..ids.len()).collect();
        order.sort_by_key(|&i| ids[i]);
        let members: Vec<_> = order.iter().map(|&j| ids[j]).collect();
        let mut candidates = candidates.to_vec();
        candidates.sort_unstable();
        let formation = members
            .iter()
            .map(|&i| Formation {
                x: frame[i].body.p.x,
                z: frame[i].body.p.z,
                peers: frame[i].peers & participants,
            })
            .collect();
        let previous = members
            .iter()
            .map(|&i| self.motions[i].event.map_or(0, |id| id + 1))
            .collect();
        let meeting = Meeting {
            members,
            candidates,
            warning: risk.pair.clone(),
            time: t,
            stop,
            commit,
            conflict: risk.point,
            trigger: risk.trigger,
            formation,
            departures: vec![],
            previous,
            braking: order.iter().map(|&i| stops[i].stop.fraction).collect(),
            stops: order.iter().map(|&i| stops[i].stop.parked).collect(),
            stop_times: order.iter().map(|&i| times[i]).collect(),
            notice: order.iter().map(|&i| delays[i] + t).collect(),
            hops: 0,
            received_at: None,
            planned_at: None,
            acknowledged_at: None,
            stopped_only: false,
            brake_gap: gap,
            barrier: Certificate {
                order: self.ctx.policy.order,
                brake: minimum,
                release: f64::NAN,
                pair: vec![],
                time: f64::NAN,
                stop_rejected: 0,
                rejected: 0,
                tested: 0,
                refined: false,
            },
        };
        let programs = stops
            .iter()
            .zip(delays)
            .map(|(s, d)| Motion {
                blocked: false,
                event: Some(event),
                notice_until: t + d,
                ..Motion::hold(s.stop.clone(), t)
            })
            .collect();
        Some(Proposal {
            event: meeting,
            ids: ids.to_vec(),
            programs,
        })
    }
}
impl Waiting {
    pub fn current(&self, ledger: &Ledger, motions: &Motions) -> bool {
        ledger[self.event]
            .members
            .iter()
            .all(|&i| motions[i].event == Some(self.event))
    }
    // Stage both floods separately. A new warning can supersede the whole
    // pending exchange and no unacknowledged release becomes executable.
    pub fn advance(
        &mut self,
        m: &Meeting,
        frame: &[Sample],
        snap: Snapshot,
    ) -> Result<Option<(Meeting, Vec<Motion>)>> {
        let t = snap.t;
        if t < m.stop {
            return Ok(None);
        }
        let ids = &m.members;
        if ids
            .iter()
            .any(|&id| frame[id].body.speed >= 1e-7 || frame[id].body.w.abs() >= 1e-7)
        {
            return Err("组员尚未停稳".into());
        }
        if self.snap.is_empty() {
            self.snap = ids.iter().map(|&i| frame[i].body).collect();
            self.gathered = t;
        }
        if ids
            .iter()
            .zip(&self.snap)
            .any(|(&i, &q)| frame[i].body.splice(q) >= 1e-7)
        {
            return Err("协商状态与当前状态不一致".into());
        }
        let edges: Vec<_> = frame.iter().map(|q| q.peers).collect();
        self.messages = if self.messages.is_empty() {
            individual(frame.len())
        } else {
            spread(ids, &edges, &self.messages)
        };
        let mask = bits(ids);
        if ids.iter().any(|&i| self.messages[i] & mask != mask) {
            return Ok(None);
        }
        if let Some(offer) = self.offer.take() {
            if t >= offer.commit {
                return Err("放行确认未赶上共同执行时刻".into());
            }
            let update = Meeting {
                commit: offer.commit,
                departures: offer.departures,
                barrier: offer.barrier,
                planned_at: Some(offer.time),
                received_at: Some(offer.time),
                acknowledged_at: Some(t),
                hops: ((offer.time - self.gathered) / DT).round() as usize,
                stops: self.snap.clone(),
                ..m.clone()
            };
            let mut base = Vec::new();
            for (j, leg) in offer.legs.into_iter().enumerate() {
                let parked = self.snap[j];
                let brake = Stop {
                    leg: Leg::fixed(parked),
                    parked,
                    fraction: m.braking[j],
                };
                base.push(Motion::resume(
                    brake,
                    t,
                    update.departures[j],
                    leg,
                    Some(self.event),
                )?);
            }
            return Ok(Some((update, base)));
        }
        let hops = ((t - self.gathered) / DT).round() as usize;
        let commit = boundary((t / DT).round() as usize + hops);
        let curves: Vec<_> = ids.iter().map(|&i| snap.curves[i].clone()).collect();
        let legs = curves
            .iter()
            .zip(&self.snap)
            .map(|(c, &b)| Leg::release(c, snap.ctx, Some(b)))
            .collect::<Option<Vec<_>>>();
        if let Some(legs) = legs {
            if let Some(plan) = schedule::solve(&legs, snap.ctx, &curves, commit, snap.range) {
                let departures = plan.shifts.iter().map(|&v| commit + v).collect();
                let lim = plan.limiting;
                let barrier = Certificate {
                    release: lim.value,
                    pair: vec![ids[lim.first], ids[lim.second]],
                    time: lim.time,
                    stop_rejected: plan.stop_rejected,
                    rejected: plan.rejected,
                    tested: plan.tested,
                    refined: plan.refined,
                    ..m.barrier.clone()
                };
                self.offer = Some(Offer {
                    time: t,
                    commit,
                    departures,
                    legs,
                    barrier,
                });
                self.messages = individual(frame.len());
                return Ok(None);
            }
        }
        let update = Meeting {
            commit: t,
            stopped_only: true,
            received_at: Some(t),
            hops,
            ..m.clone()
        };
        let base = self
            .snap
            .iter()
            .map(|&q| {
                Motion::hold(
                    Stop {
                        leg: Leg::fixed(q),
                        parked: q,
                        fraction: 1.,
                    },
                    t,
                )
            })
            .collect();
        Ok(Some((update, base)))
    }
}
