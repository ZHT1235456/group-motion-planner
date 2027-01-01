use super::*;

#[derive(Clone, Serialize)]
pub struct Route {
    pub points: Vec<Point>,
    pub offsets: Vec<f64>,
    pub length: f64,
}
impl Route {
    fn new(points: Vec<Point>) -> Self {
        let mut offsets = Vec::with_capacity(points.len());
        let mut length = 0.0;
        offsets.push(length);
        for pair in points.windows(2) {
            length += pair[0].d2(pair[1]).sqrt();
            offsets.push(length);
        }
        Self {
            points,
            offsets,
            length,
        }
    }
    pub(super) fn at(&self, s: f64) -> Point {
        if s <= 0.0 {
            return self.points[0];
        }
        if s >= self.length {
            return self.points[self.points.len() - 1];
        }
        let hi = self.offsets.partition_point(|&x| x <= s);
        let lo = hi - 1;
        self.points[lo].mix(
            self.points[hi],
            (s - self.offsets[lo]) / (self.offsets[hi] - self.offsets[lo]),
        )
    }
    fn crossing(&self) -> f64 {
        let (mut center, mut best) = (0.0, f64::INFINITY);
        for (i, p) in self.points.windows(2).enumerate() {
            let a = p[0];
            let delta = p[1].sub(a);
            let den = sq(delta.x) + sq(delta.z);
            let u = (-(a.x * delta.x + a.z * delta.z) / if den == 0.0 { 1.0 } else { den })
                .clamp(0., 1.);
            let d = sq(a.x + u * delta.x) + sq(a.z + u * delta.z);
            if d < best {
                best = d;
                center = self.offsets[i] + u * (self.offsets[i + 1] - self.offsets[i]);
            }
        }
        center
    }
    fn section(&self, center: f64, span: (f64, f64)) -> Result<Self> {
        let (from, to) = (center - span.0, center + span.1);
        if from < 0.0 || to > self.length {
            return Err("任务端点超出通道".into());
        }
        let mut nodes = vec![self.at(from)];
        for (&p, &s) in self.points.iter().zip(&self.offsets) {
            if s > from + 1e-6 && s < to - 1e-6 {
                nodes.push(p)
            }
        }
        nodes.push(self.at(to));
        Ok(Self::new(nodes))
    }
    fn lift(&self, id: usize, chain: bool) -> Self {
        let mut points = Vec::new();
        for pair in self.offsets.windows(2) {
            let length = pair[1] - pair[0];
            let n = (length / 0.2).ceil() as usize;
            for k in 0..n {
                let s = pair[0] + length * k as f64 / n as f64;
                let t = s / self.length;
                let mut p = self.at(s);
                let sign = if id % 2 == 1 { -1.0 } else { 1.0 };
                p.y = 4.6
                    + sign * (t * PI).sin() * if chain { 0.58 } else { 0.9 }
                    + 0.46 * (3.0 * t * PI).sin();
                points.push(p);
            }
        }
        points.push(Point {
            y: 4.6,
            ..self.at(self.length)
        });
        Self::new(points)
    }
}
const LANE: f64 = 2.55;
const OUTER: f64 = 42.;
fn bend(s: f64, vertical: bool) -> f64 {
    let u = (s.abs() - 8.).max(0.);
    s.signum()
        * if vertical {
            -2.65 * (1. - (u * 0.112).cos()) + u * 0.072
        } else {
            2.15 * (1. - (u * 0.13).cos()) + u * 0.058
        }
}
fn road_point(x: f64, z: f64) -> Point {
    if x < -90. && z.abs() < 8. {
        let (u, r) = (-90. - x, 18. + z);
        let t = (u / r).min(PI / 2.);
        return v(
            -90. - r * t.sin(),
            bend(-90., true) - 18. + r * t.cos() - (u - r * PI / 2.).max(0.),
        );
    }
    if z > 82. && x.abs() < 8. {
        let (u, r) = (z - 82., 18. - x);
        let t = (u / r).min(PI / 2.);
        return v(
            bend(82., false) + 18. - r * t.cos() + (u - r * PI / 2.).max(0.),
            82. + r * t.sin(),
        );
    }
    v(x + bend(z, false), z + bend(x, true))
}
fn longitudinal(x: f64) -> f64 {
    x.signum() * 1.56 * (1. - ((x.abs() - 34.).max(0.) * 0.125).cos())
}
fn transverse(z: f64) -> f64 {
    z.signum() * 1.05 * (1. - ((z.abs() - 8.).max(0.) * 0.113).cos())
}
fn avenue(x: f64, z: f64) -> Point {
    v(
        x + transverse(z),
        z + longitudinal(x) * ((22. - z.abs()) / 12.).clamp(0., 1.),
    )
}
fn drive(id: usize) -> Route {
    let start = [
        14, 19, 92, 97, 16, 21, 99, 104, 22, 27, 24, 29, 106, 111, 164, 169, 171, 176, 178, 183,
    ][id] as f64;
    let end = [
        85, 86, 67, 68, 85, 86, 53, 54, 76, 77, 76, 77, 42, 43, 32, 33, 22, 23, 12, 13,
    ][id] as f64;
    let sign = if matches!(id, 4 | 5 | 10 | 11) {
        -1.
    } else {
        1.
    };
    let n = ((start + end) / 0.2).ceil() as usize;
    Route::new(
        (0..=n)
            .map(|k| {
                let d = sign * (-start + (start + end) * k as f64 / n as f64);
                if id.is_multiple_of(2) {
                    road_point(d, LANE * sign)
                } else {
                    road_point(LANE * sign, -d)
                }
            })
            .collect(),
    )
}
fn corridor(id: usize) -> Route {
    let mut nodes = Vec::new();
    let step = if matches!(id, 0 | 1 | 4 | 7) {
        0.18
    } else {
        0.16
    };
    let mut part = |length: f64, point: &dyn Fn(f64) -> Point| {
        let n = (length / step).ceil().max(1.) as usize;
        for j in 0..n {
            nodes.push(point(j as f64 / n as f64))
        }
    };
    let quarter = PI / 2.;
    let left = 7.8 + LANE;
    if id >= 8 {
        let r = maps::OUTER_ROUTES[id - 8];
        let ((x, z), (u, w)) = (r[0], r[1]);
        part((x - u).hypot(z - w), &|t| {
            avenue(x + t * (u - x), z + t * (w - z))
        });
        nodes.push(avenue(u, w));
    } else if id == 0 || id == 7 {
        let (start, end, z): (f64, f64, f64) = if id == 0 {
            (-49.8, 47.5, LANE)
        } else {
            (41., -46., -LANE)
        };
        part((end - start).abs(), &|t| {
            avenue(start + t * (end - start), z)
        });
        nodes.push(avenue(end, z));
    } else if id == 1 || id == 4 {
        let (sign, start, end) = if id == 1 {
            (1., -18.7, -4.)
        } else {
            (-1., 23.9, -49.)
        };
        let (cx, cz) = (-26. + sign * 7.8, sign * (OUTER - 7.8));
        part((cz - start).abs(), &|t| {
            avenue(-26. - sign * LANE, start + t * (cz - start))
        });
        part(left * quarter, &|t| {
            avenue(
                cx - sign * left * (t * quarter).cos(),
                cz + sign * left * (t * quarter).sin(),
            )
        });
        part((end - cx).abs(), &|t| {
            avenue(cx + (end - cx) * t, sign * (OUTER + LANE))
        });
        nodes.push(avenue(end, sign * (OUTER + LANE)));
    } else {
        let (start, end, junction): (f64, f64, f64) = match id {
            2 => (-14., -26., 0.),
            3 => (-23., 20.7, 26.),
            5 => (-16., 26., 0.),
            _ => (-24., -15.6, 26.),
        };
        let sign = end.signum();
        let approach = -sign * OUTER;
        let (shift, radius) = if sign > 0. {
            (1.46, 3.45)
        } else {
            (LANE, left)
        };
        let cx = junction - sign * shift - radius;
        let cz = approach + shift + sign * radius;
        let offset = |d: f64| {
            let t = (d / 9.).clamp(0., 1.);
            LANE + (shift - LANE) * (1. - t * t * (3. - 2. * t))
        };
        part(cx - start, &|t| {
            let x = start + (cx - start) * t;
            avenue(x, approach + offset(cx - x))
        });
        part(radius * quarter, &|t| {
            avenue(
                cx + radius * (t * quarter).sin(),
                cz - sign * radius * (t * quarter).cos(),
            )
        });
        part((end - cz).abs(), &|t| {
            let z = cz + (end - cz) * t;
            avenue(junction - sign * offset((z - cz).abs()), z)
        });
        nodes.push(avenue(junction - sign * LANE, end));
    }
    Route::new(nodes)
}

fn segment_distance(a: Point, b: Point, o: Disc) -> f64 {
    let (x, z) = (b.x - a.x, b.z - a.z);
    let den = x * x + z * z;
    let t =
        (((o.0 - a.x) * x + (o.1 - a.z) * z) / if den == 0.0 { 1.0 } else { den }).clamp(0., 1.);
    (sq(a.x + x * t - o.0) + sq(a.z + z * t - o.1)).sqrt()
}
fn clear(a: Point, b: Point, map: &[Disc], radius: f64) -> bool {
    map.iter()
        .all(|&o| segment_distance(a, b, o) > o.2 + radius)
}
fn corners(map: &[Disc], radius: f64) -> Vec<Point> {
    let mut pts = Vec::new();
    for o in map {
        let d = (o.2 + radius + 0.025) / (PI / 16.).cos();
        for k in 0..16 {
            let t = 2. * PI * k as f64 / 16.;
            let p = v(o.0 + t.cos() * d, o.1 + t.sin() * d);
            if clear(p, p, map, radius) {
                pts.push(p)
            }
        }
    }
    pts
}
struct Navigator {
    ctx: Context,
    vertices: Option<Vec<Point>>,
}
impl Navigator {
    fn section(&mut self, a: Point, b: Point) -> Result<Vec<Point>> {
        let map = self.ctx.map;
        let radius = self.ctx.radius + 0.5;
        if clear(a, b, map, radius) {
            return Ok(vec![a, b]);
        }
        let mut pts = vec![a, b];
        pts.extend_from_slice(self.vertices.get_or_insert_with(|| corners(map, radius)));
        let n = pts.len();
        let mut costs = vec![f64::INFINITY; n];
        costs[0] = 0.;
        let mut prev = vec![usize::MAX; n];
        let mut done = vec![false; n];
        loop {
            let (mut best, mut min) = (usize::MAX, f64::INFINITY);
            for i in 0..n {
                if done[i] {
                    continue;
                }
                let estimate = costs[i] + pts[i].d2(b).sqrt();
                if estimate < min {
                    min = estimate;
                    best = i
                }
            }
            if best == 1 {
                break;
            }
            if best == usize::MAX {
                return Err("静态障碍未留出可行通道".into());
            }
            done[best] = true;
            for j in 0..n {
                if done[j] {
                    continue;
                }
                let value = costs[best] + pts[best].d2(pts[j]).sqrt();
                if value < costs[j] && clear(pts[best], pts[j], map, radius) {
                    prev[j] = best;
                    costs[j] = value;
                }
            }
        }
        let mut path = Vec::new();
        let mut i = 1;
        while i != usize::MAX {
            path.push(pts[i]);
            i = prev[i]
        }
        path.reverse();
        Ok(path)
    }
    fn course(&mut self, gates: &[(f64, f64)]) -> Result<Route> {
        let mut nodes = Vec::new();
        for (i, g) in gates.windows(2).enumerate() {
            let section = self.section(v(g[0].0, g[0].1), v(g[1].0, g[1].1))?;
            nodes.extend_from_slice(&section[usize::from(i != 0)..]);
        }
        for _ in 0..4 {
            let mut result = vec![nodes[0]];
            for t in nodes.windows(3) {
                let a = t[1].mix(t[0], 0.24);
                let b = t[1].mix(t[2], 0.24);
                if clear(a, b, self.ctx.map, self.ctx.radius + 0.22) {
                    result.extend([a, b])
                } else {
                    result.push(t[1])
                }
            }
            result.push(nodes[nodes.len() - 1]);
            nodes = result;
        }
        Ok(Route::new(nodes))
    }
}
pub(super) fn make_routes(ctx: Context, count: usize) -> Result<Vec<Route>> {
    if ctx.mode == Road {
        return Ok((0..count)
            .map(if ctx.chain { corridor } else { drive })
            .collect());
    }
    let mut nav = Navigator {
        ctx,
        vertices: None,
    };
    let mut lanes = [None, None];
    let mut routes = Vec::with_capacity(count);
    let sea = ctx.mode == Sea;
    for id in 0..count {
        let path = if ctx.chain {
            nav.course(if sea {
                maps::SEA_CHAIN_GATES[id]
            } else {
                maps::FOREST_CHAIN_GATES[id]
            })?
        } else {
            let ch = id % 2;
            if lanes[ch].is_none() {
                let path = nav.course(if sea {
                    maps::SEA_SINGLE_GATES[ch]
                } else {
                    maps::FOREST_SINGLE_GATES[ch]
                })?;
                lanes[ch] = Some((path.crossing(), path));
            }
            let (s, path) = lanes[ch].as_ref().unwrap();
            path.section(
                *s,
                if sea {
                    maps::SEA_SPANS[id]
                } else {
                    maps::FOREST_SPANS[id]
                },
            )?
        };
        routes.push(if sea { path } else { path.lift(id, ctx.chain) });
    }
    Ok(routes)
}

fn road_offset(p: Point, chain: bool) -> f64 {
    let Point { x, z, .. } = p;
    if chain {
        let mut d = (z - longitudinal(x)).abs().min((z.abs() - OUTER).abs());
        let col = x - transverse(z);
        for c in [-68., -26., 0., 26., 68.] {
            d = d.min((col - c).abs())
        }
        return d;
    }
    let west_z = bend(-90., true) - 18.;
    let south_x = bend(82., false) + 18.;
    let horizontal = if x >= -90. {
        (z - bend(x, true)).abs()
    } else if z >= west_z {
        (norm2(x + 90., z - west_z) - 18.).abs()
    } else {
        (x + 90. + 18.).abs()
    };
    let vertical = if z <= 82. {
        (x - bend(z, false)).abs()
    } else if x <= south_x {
        (norm2(z - 82., x - south_x) - 18.).abs()
    } else {
        (z - 82. - 18.).abs()
    };
    horizontal.min(vertical)
}
fn covered(
    gap: &impl Fn(Point) -> f64,
    x: Point,
    y: Point,
    gx: f64,
    gy: f64,
    len: f64,
    depth: usize,
) -> bool {
    if !(gx > 0. && gy > 0.) {
        return false;
    }
    if gx + gy > len {
        return true;
    }
    if depth == 0 {
        return false;
    }
    let m = x.mix(y, 0.5);
    let gm = gap(m);
    covered(gap, x, m, gx, gm, len / 2., depth - 1)
        && covered(gap, m, y, gm, gy, len / 2., depth - 1)
}
impl Context {
    pub(super) fn clears_map(&self, a: Point, b: Point) -> bool {
        if self.mode == Road {
            let scale = norm2(
                1.,
                if self.chain {
                    1.56 * 0.125
                } else {
                    2.65 * 0.112 + 0.072
                },
            );
            let gap = |p| (4.82 - road_offset(p, self.chain)) / scale - self.radius;
            return covered(&gap, a, b, gap(a), gap(b), norm2(a.x - b.x, a.z - b.z), 12);
        }
        if self.mode == Forest && (a.y.min(b.y) < 2.2 || a.y.max(b.y) > 7.) {
            return false;
        }
        for &o in self.map {
            let r = o.2 + self.radius;
            if o.0 < a.x.min(b.x) - r
                || o.0 > a.x.max(b.x) + r
                || o.1 < a.z.min(b.z) - r
                || o.1 > a.z.max(b.z) + r
            {
                continue;
            }
            if segment_distance(a, b, o) <= r {
                return false;
            }
        }
        true
    }
}
