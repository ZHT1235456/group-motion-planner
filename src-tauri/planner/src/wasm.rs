//! Small, synchronous ABI used exclusively inside the dedicated worker.
//! Each reply is owned by Rust until the next call. Copy it once into a
//! transferable ArrayBuffer before asking for another packet. A negative
//! length denotes a UTF-8 error, never a valid frame.
use super::*;
use std::cell::RefCell;
thread_local! {
    static RUN:RefCell<Option<Simulation>>=const{RefCell::new(None)};
    static PACKET:RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};
}
fn reply(data: Result<Vec<u8>>) -> i32 {
    let (buf, sign) = match data {
        Ok(buf) => (buf, 1),
        Err(e) => (e.into_bytes(), -1),
    };
    let len = buf.len() as i32;
    PACKET.with(|cell| *cell.borrow_mut() = buf);
    len * sign
}
#[no_mangle]
pub extern "C" fn data() -> *const u8 {
    PACKET.with(|cell| cell.borrow().as_ptr())
}
#[no_mangle]
pub extern "C" fn start(
    mode: usize,
    scenario: usize,
    count: usize,
    range: f64,
    reuse: usize,
) -> i32 {
    let mode = match mode {
        0 => Road,
        1 => Sea,
        2 => Forest,
        _ => return reply(Err("场景无效".into())),
    };
    let scenario = match scenario {
        0 => Chain,
        1 => Single,
        _ => return reply(Err("交会方式无效".into())),
    };
    reply(
        Simulation::new(Config {
            mode,
            scenario,
            count,
            range,
        })
        .and_then(|run| {
            let buf = run.start_packet(reuse)?;
            RUN.with(|cell| *cell.borrow_mut() = Some(run));
            Ok(buf)
        }),
    )
}
#[no_mangle]
pub extern "C" fn advance(tick: usize, n: usize) -> i32 {
    reply(RUN.with(|cell| {
        let mut session = cell.borrow_mut();
        let run = session.as_mut().ok_or("请先初始化仿真")?;
        if tick != run.tick() {
            return Err("仿真步序不匹配".into());
        }
        run.next_packet(n)
    }))
}
