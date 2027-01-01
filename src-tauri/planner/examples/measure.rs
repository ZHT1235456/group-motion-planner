//! Scoped, single-threaded timings. No JSON, WebView or transmission in the timed loop.
use motion_planner::*;
use serde_json::{json, Value};
use std::time::Instant;

fn measure(cfg: Config) -> Value {
    let mut elapsed = Vec::with_capacity(3600);
    let start = Instant::now();
    let mut run = Simulation::new(cfg).unwrap();
    let setup = start.elapsed().as_secs_f64() * 1000.;
    while !run.done() {
        let before = Instant::now();
        run.step().unwrap();
        elapsed.push(before.elapsed().as_secs_f64() * 1000.);
    }
    let total = start.elapsed().as_secs_f64() * 1000.;
    assert!(run.latest().iter().all(|x| x.phase == Phase::Done));
    let mut ordinary = Vec::new();
    let mut warning = Vec::new();
    let mut planning = Vec::new();
    for (k, ms) in elapsed.into_iter().enumerate() {
        let t = (k + 1) as f64 * DT;
        let warn = run.meetings().iter().any(|m| m.time == t);
        let planned = run.meetings().iter().any(|m| m.planned_at == Some(t));
        if warn {
            warning.push(ms)
        }
        if planned {
            planning.push(ms)
        }
        if !warn && !planned {
            ordinary.push(ms)
        }
    }
    json!({"setup":setup,"total":total,"ordinary":ordinary,"warning":warning,"planning":planning,
        "ticks":run.tick(),"groups":run.meetings().len(),"checks":run.checks()})
}
fn main() {
    let cases: Vec<Config> = serde_json::from_str(&std::env::args().nth(1).unwrap()).unwrap();
    let result: Vec<_> = cases.into_iter().map(measure).collect();
    println!("{}", serde_json::to_string(&result).unwrap());
}
