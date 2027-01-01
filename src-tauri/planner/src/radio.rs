use super::*;
pub(super) fn bits(ids: &[usize]) -> u32 {
    ids.iter().fold(0, |mask, &id| mask | 1 << id)
}
pub(super) fn individual(n: usize) -> Vec<u32> {
    (0..n).map(|i| 1 << i).collect()
}
pub(super) fn components(edges: &[u32]) -> Vec<Vec<usize>> {
    let mut result = Vec::new();
    let mut visited = 0u32;
    for (i, &edge) in edges.iter().enumerate() {
        let start = 1u32 << i;
        if visited & start != 0 || edge == start {
            continue;
        }
        let (mut pending, mut group) = (start, 0u32);
        while pending != 0 {
            let id = pending.trailing_zeros() as usize;
            group |= 1 << id;
            pending = (pending | edges[id]) & !group
        }
        visited |= group;
        let mut ids = Vec::new();
        while group != 0 {
            ids.push(group.trailing_zeros() as usize);
            group &= group - 1
        }
        result.push(ids)
    }
    result
}
pub(super) fn link(frame: &mut [Sample], range: f64, previous: &[Sample]) -> Vec<Vec<usize>> {
    let mut edges = individual(frame.len());
    for i in 0..frame.len() {
        for j in 0..i {
            if frame[i].body.p.d2(frame[j].body.p) > sq(range) {
                continue;
            }
            frame[i].peers |= 1 << j;
            frame[j].peers |= 1 << i;
            edges[i] |= 1 << j;
            edges[j] |= 1 << i;
            frame[i].known |= 1 << j;
            frame[j].known |= 1 << i;
            if !previous.is_empty() && previous[i].peers & (1 << j) != 0 {
                frame[i].known |= previous[j].known;
                frame[j].known |= previous[i].known;
            }
        }
    }
    components(&edges)
}
pub(super) fn hops(ids: &[usize], edges: &[u32], seeds: &[usize]) -> Option<Vec<usize>> {
    let mask = bits(ids);
    let mut frontier = mask & bits(seeds);
    let mut seen = frontier;
    let mut depth = [0; MAX];
    let mut d = 0;
    while frontier != 0 {
        let mut next = 0u32;
        while frontier != 0 {
            let i = frontier.trailing_zeros() as usize;
            depth[i] = d;
            next |= edges[i];
            frontier &= frontier - 1;
        }
        frontier = next & mask & !seen;
        seen |= frontier;
        d += 1;
    }
    (seen == mask).then(|| ids.iter().map(|&id| depth[id]).collect())
}
pub(super) fn spread(ids: &[usize], edges: &[u32], packets: &[u32]) -> Vec<u32> {
    let mut next = packets.to_vec();
    for &i in ids {
        for &j in ids {
            if edges[i] & (1 << j) != 0 {
                next[i] |= packets[j]
            }
        }
    }
    next
}
pub(super) fn stable_edges(
    ids: &[usize],
    frame: &[Sample],
    stops: &[Response],
    range: f64,
) -> Vec<u32> {
    let mut edges = individual(frame.len());
    for (i, &a) in ids.iter().enumerate() {
        for (j, &b) in ids[..i].iter().enumerate() {
            if frame[a].peers & (1 << b) == 0 {
                continue;
            }
            let (x, y) = (&stops[i].states, &stops[j].states);
            if (1..x.len().max(y.len()) as i32).all(|k| held(x, k).p.d2(held(y, k).p) <= sq(range))
            {
                edges[a] |= 1 << b;
                edges[b] |= 1 << a;
            }
        }
    }
    edges
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn radio_packets_advance_one_edge_per_tick() {
        let ids = [0, 1, 2, 3];
        let edges = [3, 7, 14, 12];
        assert_eq!(hops(&ids, &edges, &[0]).unwrap(), [0, 1, 2, 3]);
        let p = spread(&ids, &edges, &individual(4));
        assert_eq!(p, edges);
        let q = spread(&ids, &edges, &p);
        assert_eq!(q[3], 14);
        assert_eq!(spread(&ids, &edges, &q)[3], 15);
        assert!(hops(&ids, &[3, 3, 12, 12], &[0]).is_none());
    }
}
