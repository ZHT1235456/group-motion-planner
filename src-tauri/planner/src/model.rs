use super::*;
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
#[repr(u8)]
pub enum Phase {
    Travel,
    Brake,
    Relay,
    Hold,
    Share,
    Queue,
    Joint,
    Done,
    Blocked,
}
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    #[serde(flatten)]
    pub body: Body,
    pub phase: Phase,
    pub peers: u32,
    pub known: u32,
    pub group: u32,
    pub depart: f64,
    pub barrier_peer: i32,
    pub barrier_margin: f64,
}
#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Trigger {
    Clearance,
    Barrier,
    Reserve,
    Entry,
}
#[derive(Clone, Serialize)]
pub struct Formation {
    pub x: f64,
    pub z: f64,
    pub peers: u32,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Certificate {
    pub order: usize,
    pub brake: f64,
    pub release: f64,
    pub pair: Vec<usize>,
    pub time: f64,
    pub stop_rejected: usize,
    pub tested: usize,
    pub rejected: usize,
    pub refined: bool,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Meeting {
    pub conflict: Point,
    pub trigger: Trigger,
    pub notice: Vec<f64>,
    pub received_at: Option<f64>,
    pub planned_at: Option<f64>,
    pub acknowledged_at: Option<f64>,
    pub hops: usize,
    pub stopped_only: bool,
    pub formation: Vec<Formation>,
    pub time: f64,
    pub stop: f64,
    pub commit: f64,
    pub members: Vec<usize>,
    pub candidates: Vec<usize>,
    pub warning: Vec<usize>,
    pub departures: Vec<f64>,
    pub braking: Vec<f64>,
    pub stops: Vec<Body>,
    pub stop_times: Vec<f64>,
    pub previous: Vec<usize>,
    pub brake_gap: f64,
    pub barrier: Certificate,
}
#[derive(Clone, Copy, Serialize, Default, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Checks {
    pub decisions: usize,
    pub brake_tests: usize,
    pub used_reserve: usize,
}
pub(super) struct Risk {
    pub point: Point,
    pub pair: Vec<usize>,
    pub trigger: Trigger,
}
#[derive(Clone)]
pub(super) struct Offer {
    pub time: f64,
    pub commit: f64,
    pub departures: Vec<f64>,
    pub legs: Vec<Leg>,
    pub barrier: Certificate,
}
#[derive(Default, Clone)]
pub(super) struct Waiting {
    pub event: usize,
    pub messages: Vec<u32>,
    pub snap: Vec<Body>,
    pub gathered: f64,
    pub offer: Option<Offer>,
}
pub(super) type Ledger = Vec<Arc<Meeting>>;
pub(super) type Motions = Vec<Arc<Motion>>;
impl Motion {
    pub fn phase(&self, t: f64, b: Body, ledger: &Ledger) -> Phase {
        use Phase::*;
        if t + 1e-9 < self.notice_until {
            return Relay;
        }
        if t < self.stop {
            return Brake;
        }
        if self.blocked {
            return Blocked;
        }
        if t >= self.finish {
            return Done;
        }
        let Some(id) = self.event else { return Travel };
        let m = &ledger[id];
        if t < m.stop {
            return Hold;
        }
        if t < m.commit || m.acknowledged_at.is_none() {
            return Share;
        }
        if t < self.depart {
            return Queue;
        }
        if m.departures.iter().any(|&x| t <= x) || b.a > 1e-7 {
            Joint
        } else {
            Travel
        }
    }
    pub fn assembling(&self, t: f64, ledger: &Ledger) -> bool {
        self.event.is_some_and(|e| {
            !self.blocked && (ledger[e].acknowledged_at.is_none() || t <= ledger[e].commit)
        })
    }
}
