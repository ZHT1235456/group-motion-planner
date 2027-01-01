//! Emit the exact packets read by the desktop decoder, with size prefixes
//! for the test stream. The production executable contains no trace buffer.
use motion_planner::*;
use std::io::{self, Write};
fn main() -> Result<(), String> {
    let cfg: Config = serde_json::from_str(
        &std::env::args()
            .nth(1)
            .ok_or("missing JSON configuration")?,
    )
    .map_err(|e| e.to_string())?;
    let mut run = Simulation::new(cfg)?;
    let mut out = io::BufWriter::new(io::stdout().lock());
    let mut write = |buf: Vec<u8>| -> Result<(), String> {
        out.write_all(&(buf.len() as u64).to_le_bytes())
            .and_then(|_| out.write_all(&buf))
            .map_err(|e| e.to_string())
    };
    write(run.start_packet(0)?)?;
    while !run.done() {
        write(run.next_packet(8)?)?
    }
    out.flush().map_err(|e| e.to_string())
}
