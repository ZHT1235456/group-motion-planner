//! Versioned, little-endian WebView packets. Keep infinities in the binary
//! state fields. Only changed meeting records are sent as UTF-8 JSON.
use super::*;
fn push(out: &mut Vec<u8>, values: &[f64]) {
    for v in values {
        out.extend_from_slice(&v.to_le_bytes())
    }
}
fn sample(out: &mut Vec<u8>, s: &Sample) {
    let b = &s.body;
    let p = b.p;
    let u = b.velocity;
    push(
        out,
        &[
            b.s,
            b.w,
            b.a,
            p.x,
            p.y,
            p.z,
            u.x,
            u.y,
            u.z,
            b.speed,
            b.yaw,
            s.phase as u8 as f64,
            s.peers as f64,
            s.known as f64,
            s.group as f64,
            s.depart,
            s.barrier_peer as f64,
            s.barrier_margin,
        ],
    );
    match b.drive {
        Drive::Road {
            acceleration,
            yaw_rate,
        } => push(out, &[acceleration, yaw_rate]),
        Drive::Sea {
            surge,
            sway,
            yaw_rate,
            force,
            moment,
        } => push(out, &[surge, sway, yaw_rate, force, moment]),
        Drive::Forest {
            thrust: t,
            jerk: j,
            tilt,
            axis_rate,
        } => push(out, &[t.x, t.y, t.z, j.x, j.y, j.z, tilt, axis_rate]),
    }
}
impl Simulation {
    fn write_frame(&self, out: &mut Vec<u8>, old: &[Arc<Meeting>]) -> Result<()> {
        let mut updates = Vec::new();
        for (i, event) in self.meetings().iter().enumerate() {
            if old.get(i).is_none_or(|v| !Arc::ptr_eq(event, v)) {
                updates.push((i, event))
            }
        }
        let json = if updates.is_empty() {
            Vec::new()
        } else {
            serde_json::to_vec(&updates).map_err(|e| e.to_string())?
        };
        let checks = self.checks();
        push(
            out,
            &[
                self.tick() as f64,
                self.done() as u8 as f64,
                checks.decisions as f64,
                checks.brake_tests as f64,
                checks.used_reserve as f64,
                self.closest(),
                self.closest_time(),
                json.len() as f64,
            ],
        );
        for q in self.latest() {
            sample(out, q)
        }
        out.extend(json);
        out.resize(out.len().next_multiple_of(8), 0);
        Ok(())
    }
    /// Only return new route geometry during initialization. Subsequent
    /// packets contain contiguous accepted physics ticks and ledger deltas.
    pub fn start_packet(&self, reuse: usize) -> Result<Vec<u8>> {
        if self.tick() != 0 || reuse > self.routes().len() {
            return Err("无效初始化请求".into());
        }
        let mut out = Vec::new();
        push(
            &mut out,
            &[
                1.,
                self.latest().len() as f64,
                1.,
                (self.routes().len() - reuse) as f64,
            ],
        );
        for r in &self.routes()[reuse..] {
            push(&mut out, &[r.points.len() as f64]);
            for p in &r.points {
                push(&mut out, &[p.x, p.y, p.z])
            }
        }
        self.write_frame(&mut out, &[])?;
        Ok(out)
    }
    pub fn next_packet(&mut self, n: usize) -> Result<Vec<u8>> {
        if !(1..=8).contains(&n) || self.done() {
            return Err("无效物理步请求".into());
        }
        let mut out = Vec::with_capacity(32 + n * (64 + 208 * self.latest().len()));
        push(&mut out, &[1., self.latest().len() as f64, 0., 0.]);
        let mut written = 0usize;
        for _ in 0..n {
            let old = self.meetings().to_vec();
            // Deliver any earlier validated steps first. On the next request
            // a rejected step is retried from its unchanged, accepted state.
            if let Err(err) = self.step() {
                if written == 0 {
                    return Err(err);
                }
                break;
            }
            self.write_frame(&mut out, &old)?;
            written += 1;
            if self.done() {
                break;
            }
        }
        out[16..24].copy_from_slice(&(written as f64).to_le_bytes());
        Ok(out)
    }
}
