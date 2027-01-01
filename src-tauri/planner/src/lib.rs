//! Fixed-step planner used by the desktop worker and independent test binaries.
//! SI units throughout. XZ is horizontal, Y is up. IDs start at zero.
use serde::{Deserialize, Serialize};
use std::{cmp::Ordering, f64::consts::PI, sync::Arc};

mod barrier;
mod curve;
mod live;
mod maps;
mod marine;
mod meeting;
mod model;
mod motion;
mod profile;
mod radio;
mod risk;
mod routes;
mod schedule;
mod stops;
mod timing;
#[cfg(target_arch = "wasm32")]
mod wasm;
mod wire;

use barrier::*;
use curve::*;
pub use live::Simulation;
use marine::*;
use meeting::*;
use model::*;
pub use model::{Certificate, Checks, Formation, Meeting, Phase, Sample, Trigger};
use motion::*;
pub use motion::{Body, Drive};
use profile::*;
use radio::*;
use risk::*;
pub use routes::Route;
use routes::*;
use stops::*;
use timing::*;

pub const DT: f64 = 0.05;
const STEP: f64 = 0.1;
const STRIDE: i32 = 2;
const MAX: usize = 20;
type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Copy, Serialize, Deserialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Road,
    Sea,
    Forest,
}
use Mode::*;

#[derive(Clone, Copy, Serialize, Deserialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Scenario {
    Chain,
    Single,
}
use Scenario::*;

#[derive(Clone, Copy, Serialize, Deserialize, Debug, PartialEq)]
pub struct Config {
    pub mode: Mode,
    pub scenario: Scenario,
    pub count: usize,
    pub range: f64,
}

#[derive(Clone, Copy)]
struct Context {
    mode: Mode,
    chain: bool,
    radius: f64,
    speed: f64,
    accel: f64,
    horizon: f64,
    bound: f64,
    map: &'static [Disc],
    policy: Barrier,
}
impl Config {
    fn context(&self) -> Result<Context> {
        if !(1..=MAX).contains(&self.count) || !matches!(self.range, 14.0 | 18.0 | 22.0) {
            return Err("智能体数量或通信半径无效".into());
        }
        let mode = self.mode;
        let chain = self.scenario == Chain;
        let (radius, speed, accel, horizon) = match mode {
            Road => {
                let approach = (sq(self.range) / 2.0 - sq(2.55)).max(0.0).sqrt();
                let cap = (2.0 * 2.25 * (approach - 7.5).max(0.5)).sqrt();
                (2.12, cap.min(3.7), 2.25, 4.25)
            }
            Sea => (2.14, 3.6, 1.85, 4.5),
            Forest => (1.12, 3.1, 2.1, 3.8),
        };
        let map: &[Disc] = match (mode, chain) {
            (Road, _) => &[],
            (Sea, true) => maps::SEA_CHAIN,
            (Sea, false) => maps::SEA_SINGLE,
            (Forest, true) => maps::FOREST_CHAIN,
            (Forest, false) => maps::FOREST_SINGLE,
        };
        Ok(Context {
            mode,
            chain,
            radius,
            speed,
            accel,
            horizon,
            bound: if mode == Sea { 4.0 } else { speed },
            map,
            policy: Barrier::new(mode, radius),
        })
    }
}

#[derive(Clone, Copy, Debug, Default, Serialize)]
pub struct Point {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}
fn v(x: f64, z: f64) -> Point {
    Point { x, y: 0.0, z }
}
fn sq(x: f64) -> f64 {
    x * x
}
// The built-in scenes and admissible SI states are bounded far below
// sqrt(f64::MAX). Use the same sum of squares as the 3D norm. Avoid the
// software FMA and exponent rescaling in wasm's general-purpose hypot.
#[inline]
fn norm2(x: f64, z: f64) -> f64 {
    (sq(x) + sq(z)).sqrt()
}
fn wrap(x: f64) -> f64 {
    x.sin().atan2(x.cos())
}
fn order(a: f64, b: f64) -> Ordering {
    a.partial_cmp(&b).unwrap_or(Ordering::Equal)
}
impl Point {
    fn plus(self, b: Self, s: f64) -> Self {
        Self {
            x: self.x + b.x * s,
            y: self.y + b.y * s,
            z: self.z + b.z * s,
        }
    }
    fn scale(self, s: f64) -> Self {
        Self {
            x: self.x * s,
            y: self.y * s,
            z: self.z * s,
        }
    }
    fn sub(self, b: Self) -> Self {
        Self {
            x: self.x - b.x,
            y: self.y - b.y,
            z: self.z - b.z,
        }
    }
    fn mix(self, b: Self, t: f64) -> Self {
        self.plus(b.sub(self), t)
    }
    fn dot(self, b: Self) -> f64 {
        self.x * b.x + self.y * b.y + self.z * b.z
    }
    fn norm(self) -> f64 {
        self.dot(self).sqrt()
    }
    fn d2(self, b: Self) -> f64 {
        let d = self.sub(b);
        d.dot(d)
    }
    fn compare(self, b: Self) -> Ordering {
        order(self.x, b.x)
            .then(order(self.z, b.z))
            .then(order(self.y, b.y))
    }
}

#[derive(Clone, Copy)]
struct Disc(f64, f64, f64);

impl Config {
    pub fn routes(&self) -> Result<Vec<Route>> {
        make_routes(self.context()?, self.count)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn all_initial_legs_follow_the_map_and_reach_rest() {
        for mode in [Road, Sea, Forest] {
            for scenario in [Chain, Single] {
                let cfg = Config {
                    mode,
                    scenario,
                    count: 20,
                    range: 18.,
                };
                let ctx = cfg.context().unwrap();
                for (id, path) in cfg.routes().unwrap().iter().enumerate() {
                    let curve = Curve::new(mode, path);
                    let m = Motion::initial(&curve, ctx).unwrap();
                    let mut prev = m.at(0.).p;
                    for k in 0..=(m.finish / DT).ceil() as usize {
                        let q = m.at(k as f64 * DT);
                        assert!(
                            q.inside(ctx)
                                && ctx.policy.travel(prev, q.p)
                                && ctx.clears_map(prev, q.p),
                            "{mode:?} {scenario:?} {id} {k} {q:?}"
                        );
                        prev = q.p;
                    }
                    assert!(m.at(m.finish).speed < 1e-7);
                    assert!(prev.d2(path.at(path.length)) < 1e-10);
                }
            }
        }
    }
    #[test]
    fn rejects_swapping_endpoints() {
        let ctx = Config {
            mode: Road,
            scenario: Single,
            count: 2,
            range: 18.,
        }
        .context()
        .unwrap();
        let route = make_routes(ctx, 1).unwrap();
        let x = Motion::initial(&Curve::new(Road, &route[0]), ctx)
            .unwrap()
            .at(0.);
        let y = Body {
            p: x.p.plus(v(1., 0.), 6.),
            ..x
        };
        assert!(ctx.policy.margin(&x, &y, &x, &y, false) > 0.);
        assert!(ctx.policy.margin(&x, &y, &y, &x, false) < 0.);
        assert!(separation(x.p, y.p, y.p, x.p) < 1e-8);
    }
}
