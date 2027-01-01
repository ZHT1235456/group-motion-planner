use super::*;
const BASIS: [[f64; 6]; 6] = [
    [1., 26., 66., 26., 1., 0.],
    [-5., -50., 0., 50., 5., 0.],
    [10., 20., -60., 20., 10., 0.],
    [-10., 20., 0., -20., 10., 0.],
    [5., -20., 30., -20., 5., 0.],
    [-1., 5., -10., 10., -5., 1.],
];
#[derive(Clone, Copy)]
pub(super) struct Jet {
    pub p: Point,
    pub d: Point,
    pub dd: Point,
    pub ddd: Point,
}

pub(super) struct Curve {
    pub length: f64,
    h: f64,
    first: Point,
    last: Point,
    parts: Vec<[Point; 6]>,
}
impl Curve {
    pub fn new(mode: Mode, route: &Route) -> Arc<Self> {
        let pitch = match mode {
            Road => 0.34,
            Sea => 1.75,
            Forest => 2.32,
        };
        let length = route.length;
        let n = (length / pitch).ceil().max(4.) as usize;
        let h = n as f64 / length;
        let first = route.at(0.);
        let last = route.at(length);
        let controls: Vec<_> = (0..n + 5)
            .map(|i| {
                let j = i as i32 - 2;
                if j < 0 {
                    first.mix(route.at(-j as f64 / h), -1.)
                } else if j > n as i32 {
                    last.mix(route.at((2 * n as i32 - j) as f64 / h), -1.)
                } else {
                    route.at(j as f64 / h)
                }
            })
            .collect();
        let parts = controls
            .windows(6)
            .map(|w| {
                let origin = w[2];
                std::array::from_fn(|power| {
                    let mut d = Point::default();
                    for (p, c) in w.iter().zip(BASIS[power]) {
                        d = d.plus(p.sub(origin), c)
                    }
                    let delta = Point {
                        x: d.x / 120.,
                        y: d.y / 120.,
                        z: d.z / 120.,
                    };
                    if power == 0 {
                        origin.plus(delta, 1.)
                    } else {
                        delta
                    }
                })
            })
            .collect();
        Arc::new(Self {
            length,
            h,
            first,
            last,
            parts,
        })
    }
    fn local(&self, s: f64) -> (&[Point; 6], f64) {
        let n = self.parts.len();
        let u = (s * self.h).clamp(0., n as f64);
        let k = (u as usize).min(n - 1);
        (&self.parts[k], u - k as f64)
    }
    pub fn position(&self, s: f64) -> Point {
        if s <= 0. {
            return self.first;
        }
        if s >= self.length {
            return self.last;
        }
        let (c, q) = self.local(s);
        let mut p = c[5];
        for k in (0..5).rev() {
            p = c[k].plus(p, q)
        }
        p
    }
    pub fn at(&self, s: f64) -> Jet {
        let (c, q) = self.local(s);
        let mut p = c[5];
        let (mut d, mut dd, mut j) = (Point::default(), Point::default(), Point::default());
        for k in (0..5).rev() {
            j = dd.plus(j, q);
            dd = d.plus(dd, q);
            d = p.plus(d, q);
            p = c[k].plus(p, q);
        }
        if s <= 0. {
            p = self.first
        }
        if s >= self.length {
            p = self.last
        }
        let h = self.h;
        Jet {
            p,
            d: d.scale(h),
            dd: dd.scale(2. * h * h),
            ddd: j.scale(6. * h * h * h),
        }
    }
}
