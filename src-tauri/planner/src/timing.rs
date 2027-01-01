use super::*;

pub(super) const LAST: i32 = 320;
pub(super) const WIDTH: i32 = LAST * 2 + 1;
pub(super) const TICKS: i32 = 4;
pub(super) const SLOT: f64 = STEP * STRIDE as f64;
fn extend(track: &[Point], k: i32, witness: Point, limit: f64, room: i32) -> i32 {
    if k <= 0 {
        return room;
    }
    let on_end = ((k - track.len() as i32 + 1) / STRIDE).max(0);
    for q in on_end + 1..=room {
        let at = k - q * STRIDE;
        if track[at.max(0) as usize].d2(witness) >= limit {
            return q - 1;
        }
        if at <= 0 {
            return room;
        }
    }
    room
}
// Only geometric distance failures imply a contiguous interval of invalid
// shifts. A failed barrier test rejects exactly one relative start time.
pub(super) struct Timing {
    tracks: Vec<Vec<Point>>,
    tables: Vec<Vec<i16>>,
    clearance: f64,
    closure: f64,
}
impl Timing {
    pub fn new(legs: &[Leg], ctx: Context) -> Option<Self> {
        let mut tracks = Vec::new();
        for leg in legs {
            let mut track = Vec::new();
            let mut prev = None;
            for k in 0..=2 * (leg.duration / STEP).ceil() as usize {
                let q = leg.at(k as f64 * STEP / 2.);
                if !q.inside(ctx) || !ctx.clears_map(prev.unwrap_or(q.p), q.p) {
                    return None;
                }
                prev = Some(q.p);
                if k % 2 == 0 {
                    track.push(q.p)
                }
            }
            tracks.push(track);
        }
        Some(Self {
            tracks,
            tables: vec![vec![]; legs.len() * legs.len()],
            clearance: ctx.radius * 2. + ctx.bound * STEP + RELEASE_GAP,
            closure: 2. * ctx.bound * STEP,
        })
    }
    pub fn skip(&mut self, candidate: usize, other: usize, delta: i32) -> i32 {
        let forward = candidate < other;
        let (i, j, diff) = if forward {
            (candidate, other, delta)
        } else {
            (other, candidate, -delta)
        };
        let idx = diff + LAST;
        let table = &mut self.tables[i * self.tracks.len() + j];
        if table.is_empty() {
            table.resize(2 * WIDTH as usize, 0)
        }
        let cell = if forward { idx } else { idx + WIDTH } as usize;
        if table[cell] != 0 {
            return table[cell].max(0) as i32;
        }
        let (a, b) = (&self.tracks[i], &self.tracks[j]);
        let shift = diff * STRIDE;
        let end = (b.len() as i32 - 1).max(a.len() as i32 - 1 + shift);
        let mut k = shift.min(0);
        let threshold = sq(self.clearance);
        while k <= end {
            let pa = *held(a, k - shift);
            let pb = *held(b, k);
            let d2 = pa.d2(pb);
            if d2 < threshold {
                let hi = idx + extend(a, k - shift, pb, threshold, WIDTH - 1 - idx);
                let lo = idx - extend(b, k, pa, threshold, idx);
                for z in lo..=hi {
                    let p = z as usize;
                    let q = (WIDTH + z) as usize;
                    table[p] = table[p].max((hi - z + 1) as i16);
                    table[q] = table[q].max((z - lo + 1) as i16);
                }
                return table[cell] as i32;
            }
            k += next_check(d2, self.clearance, self.closure)
        }
        table[idx as usize] = -1;
        table[(idx + WIDTH) as usize] = -1;
        0
    }
}
