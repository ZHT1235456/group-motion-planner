use super::*;
pub(super) const GRAVITY: f64 = 9.81;

#[derive(Clone, Copy, Serialize, Debug)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum Drive {
    Road {
        acceleration: f64,
        yaw_rate: f64,
    },
    Sea {
        surge: f64,
        sway: f64,
        yaw_rate: f64,
        force: f64,
        moment: f64,
    },
    Forest {
        thrust: Point,
        jerk: Point,
        tilt: f64,
        axis_rate: f64,
    },
}
#[derive(Clone, Copy, Serialize, Debug)]
pub struct Body {
    pub s: f64,
    pub w: f64,
    pub a: f64,
    pub p: Point,
    pub velocity: Point,
    pub speed: f64,
    pub yaw: f64,
    pub drive: Drive,
}
fn cross(d: Point, e: Point) -> f64 {
    d.x * e.z - d.z * e.x
}
impl Body {
    fn path(curve: &Curve, q: Progress, flight: bool) -> Self {
        let Progress { s, w, a, j } = q;
        let Jet { p, d, dd, ddd } = curve.at(s);
        let h = d.norm();
        let velocity = d.scale(w);
        let yaw = d.z.atan2(d.x);
        let drive = if !flight {
            Drive::Road {
                acceleration: a * h + w * w * d.dot(dd) / h,
                yaw_rate: w * cross(d, dd) / (h * h),
            }
        } else {
            let thrust = d.scale(a).plus(dd, w * w).plus(
                Point {
                    x: 0.,
                    z: 0.,
                    y: 1.,
                },
                GRAVITY,
            );
            let jerk = d.scale(j).plus(dd, 3. * a * w).plus(ddd, w * w * w);
            let b2 = thrust.dot(thrust);
            let tilt = norm2(thrust.x, thrust.z).atan2(thrust.y);
            let axis_rate = (jerk.dot(jerk) * b2 - sq(jerk.dot(thrust))).max(0.).sqrt() / b2;
            Drive::Forest {
                thrust,
                jerk,
                tilt,
                axis_rate,
            }
        };
        // A singular tangent cannot yield an admissible state.
        let speed = if h < 1e-7 { f64::NAN } else { w * h };
        Self {
            s,
            w,
            a,
            p,
            velocity,
            speed,
            yaw,
            drive,
        }
    }
    pub(super) fn inside(&self, ctx: Context) -> bool {
        if !(self.speed >= -1e-8
            && self.speed <= ctx.bound + 1e-7
            && self.w >= -1e-8
            && self.w <= ctx.speed + 1e-7
            && self.a.abs() <= ctx.accel + 1e-7
            && (self.p.x + self.p.y + self.p.z + self.s + self.yaw + self.velocity.norm())
                .is_finite())
        {
            return false;
        }
        match self.drive {
            Drive::Road {
                acceleration,
                yaw_rate,
            } => ctx.mode == Road && acceleration.abs() <= 2.3 && yaw_rate.abs() <= 1.2,
            Drive::Sea {
                surge,
                sway,
                yaw_rate,
                force,
                moment,
            } => {
                ctx.mode == Sea
                    && surge >= -1e-8
                    && sway.abs() <= 1.6
                    && yaw_rate.abs() <= 1.5
                    && force.abs() <= 3.5
                    && moment.abs() <= 7.
            }
            Drive::Forest {
                thrust,
                jerk,
                tilt,
                axis_rate,
            } => {
                ctx.mode == Forest
                    && thrust.y > 0.
                    && thrust.norm() <= 12.3
                    && tilt <= 16. * PI / 180.
                    && jerk.norm() <= 5.
                    && axis_rate <= 0.65
            }
        }
    }
    pub fn splice(&self, b: Body) -> f64 {
        let d = self
            .p
            .sub(b.p)
            .norm()
            .max(self.velocity.sub(b.velocity).norm())
            .max(wrap(self.yaw - b.yaw).abs());
        match (self.drive, b.drive) {
            (Drive::Road { .. }, Drive::Road { .. }) => d,
            (
                Drive::Sea {
                    surge,
                    sway,
                    yaw_rate,
                    ..
                },
                Drive::Sea {
                    surge: u,
                    sway: v,
                    yaw_rate: r,
                    ..
                },
            ) => d
                .max((surge - u).abs())
                .max((sway - v).abs())
                .max((yaw_rate - r).abs()),
            (Drive::Forest { thrust, .. }, Drive::Forest { thrust: y, .. }) => {
                d.max(thrust.sub(y).norm())
            }
            _ => f64::INFINITY,
        }
    }
}
#[derive(Clone)]
pub(super) struct Leg {
    pub duration: f64,
    kind: Arc<Track>,
}
enum Track {
    Fixed(Body),
    Path(Arc<Curve>, Profile, bool),
    Sailing(Sailing),
    Coasting(Coasting),
    Tail(Leg, f64),
    Delayed(Arc<Motion>, f64, f64, Leg),
}
impl Leg {
    fn new(duration: f64, kind: Track) -> Self {
        Self {
            duration,
            kind: Arc::new(kind),
        }
    }
    pub fn fixed(q: Body) -> Self {
        Self::new(0., Track::Fixed(q))
    }
    pub fn delayed(&self, old: &Arc<Motion>, t: f64, delay: f64) -> Self {
        if delay <= 0. {
            return self.clone();
        }
        Self::new(
            delay + self.duration,
            Track::Delayed(old.clone(), t, delay, self.clone()),
        )
    }
    fn path(curve: &Arc<Curve>, p: Profile, ctx: Context) -> Self {
        Self::new(
            p.duration,
            Track::Path(curve.clone(), p, ctx.mode == Forest),
        )
    }
    pub fn sail(duration: f64, m: Sailing) -> Self {
        Self::new(duration, Track::Sailing(m))
    }
    pub fn coast(duration: f64, m: Coasting) -> Self {
        Self::new(duration, Track::Coasting(m))
    }
    pub fn release(curve: &Arc<Curve>, ctx: Context, q: Option<Body>) -> Option<Self> {
        let s = q.map_or(0., |b| b.s);
        if ctx.mode == Sea {
            return Sailing::plan(curve.clone(), ctx, s, q);
        }
        Some(Self::path(
            curve,
            Profile::outbound(s, curve.length, ctx),
            ctx,
        ))
    }
    fn remaining(&self, elapsed: f64) -> Self {
        Self::new(
            (self.duration - elapsed).max(0.),
            Track::Tail(self.clone(), elapsed),
        )
    }
    pub fn at(&self, t: f64) -> Body {
        match &*self.kind {
            Track::Fixed(q) => *q,
            Track::Path(c, p, f) => Body::path(c, p.at(t), *f),
            Track::Sailing(m) => m.at(t),
            Track::Coasting(m) => m.at(t),
            Track::Tail(leg, x) => leg.at(x + t),
            Track::Delayed(old, start, delay, leg) => {
                if t + 1e-10 < *delay {
                    old.at(start + t)
                } else {
                    leg.at((t - delay).max(0.))
                }
            }
        }
    }
    pub fn position(&self, t: f64) -> Point {
        match &*self.kind {
            Track::Fixed(q) => q.p,
            Track::Path(c, p, _) => c.position(p.at(t).s),
            Track::Sailing(m) => m.position(t),
            Track::Coasting(m) => m.position(t, None),
            Track::Tail(leg, x) => leg.position(x + t),
            Track::Delayed(old, start, delay, leg) => {
                if t + 1e-10 < *delay {
                    old.at(start + t).p
                } else {
                    leg.position((t - delay).max(0.))
                }
            }
        }
    }
}

#[derive(Clone)]
pub(super) struct Stop {
    pub leg: Leg,
    pub parked: Body,
    pub fraction: f64,
}
#[derive(Clone)]
pub(super) struct Motion {
    pub begin: f64,
    pub brake: Stop,
    pub stop: f64,
    pub depart: f64,
    pub go: Leg,
    pub finish: f64,
    pub event: Option<usize>,
    pub blocked: bool,
    pub notice_until: f64,
}
impl Motion {
    pub fn initial(curve: &Arc<Curve>, ctx: Context) -> Result<Self> {
        let go = Leg::release(curve, ctx, None).ok_or("无法构造初始轨迹")?;
        let parked = go.at(0.);
        let brake = Stop {
            leg: Leg::fixed(parked),
            parked,
            fraction: 1.,
        };
        Ok(Self {
            begin: 0.,
            brake,
            stop: 0.,
            depart: 0.,
            finish: go.duration,
            go,
            event: None,
            blocked: false,
            notice_until: 0.,
        })
    }
    pub fn stopping(
        &self,
        q: Body,
        t: f64,
        curve: &Arc<Curve>,
        ctx: Context,
        mut fraction: f64,
    ) -> Option<Stop> {
        let leg = if t < self.stop && fraction == 1. {
            fraction = self.brake.fraction;
            self.brake.leg.remaining(t - self.begin)
        } else if t >= self.depart
            && fraction == 1.
            && (q.a < 0.
                || (ctx.mode == Sea
                    && q.a == 0.
                    && q.w > 0.
                    && self.finish - t <= q.w / ctx.accel + STRIDE as f64 * STEP))
        {
            self.go.remaining(t - self.depart)
        } else if ctx.mode == Sea {
            Coasting::plan(q, ctx, fraction)?
        } else {
            Leg::path(curve, Profile::braking(q, ctx, fraction), ctx)
        };
        let parked = leg.at(leg.duration);
        // Snapshot::project checks the splice for both new and stored stops.
        if parked.s > curve.length + 1e-7 {
            return None;
        }
        Some(Stop {
            leg,
            parked,
            fraction,
        })
    }
    pub fn resume(brake: Stop, t: f64, depart: f64, go: Leg, event: Option<usize>) -> Result<Self> {
        if brake.parked.splice(go.at(0.)) >= 1e-6 {
            return Err("新计划与停车状态不相容".into());
        }
        Ok(Self {
            begin: t,
            stop: t + brake.leg.duration,
            brake,
            depart,
            finish: depart + go.duration,
            go,
            event,
            blocked: false,
            notice_until: 0.,
        })
    }
    pub fn hold(brake: Stop, t: f64) -> Self {
        let go = Leg::fixed(brake.parked);
        Self {
            begin: t,
            stop: t + brake.leg.duration,
            brake,
            depart: f64::INFINITY,
            finish: f64::INFINITY,
            go,
            event: None,
            blocked: true,
            notice_until: 0.,
        }
    }
    pub fn at(&self, t: f64) -> Body {
        if t < self.stop {
            self.brake.leg.at(t - self.begin)
        } else if t < self.depart {
            self.brake.parked
        } else {
            self.go.at(t - self.depart)
        }
    }
    pub fn position(&self, t: f64) -> Point {
        if t < self.stop {
            self.brake.leg.position(t - self.begin)
        } else if t < self.depart {
            self.brake.parked.p
        } else {
            self.go.position(t - self.depart)
        }
    }
}
