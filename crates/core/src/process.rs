//! Waits for a command that nikothine started, and ends it when it takes too long.

use std::io::Read;
use std::process::Child;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, Instant};

use anyhow::bail;

pub struct Finished {
    pub ok: bool,
    pub out: String,
    pub err: String,
}

/// The child needs its own process group, so that an end also reaches what it started.
pub fn finish(
    mut child: Child,
    name: &str,
    limit: Duration,
    stop: &AtomicBool,
) -> anyhow::Result<Finished> {
    let out = collect(child.stdout.take());
    let err = collect(child.stderr.take());
    let start = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break status;
        }
        if stop.load(Ordering::Relaxed) {
            end(&mut child);
            bail!("you stopped {name}");
        }
        if start.elapsed() > limit {
            end(&mut child);
            if limit.as_secs() < 60 {
                bail!("{name} gave no answer in {} seconds", limit.as_secs());
            }
            bail!("{name} gave no answer in {} minutes", limit.as_secs() / 60);
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    let text = |from: Receiver<String>| from.recv_timeout(Duration::from_secs(2)).ok();
    Ok(Finished {
        ok: status.success(),
        out: text(out).unwrap_or_default(),
        err: text(err).unwrap_or_default(),
    })
}

fn collect(from: Option<impl Read + Send + 'static>) -> Receiver<String> {
    let (done, result) = mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Some(mut from) = from {
            let _ = from.read_to_end(&mut bytes);
        }
        let _ = done.send(String::from_utf8_lossy(&bytes).into_owned());
    });
    result
}

fn end(child: &mut Child) {
    use rustix::process::{Pid, Signal, kill_process_group};
    let group = Pid::from_child(child);
    let _ = kill_process_group(group, Signal::TERM);
    std::thread::sleep(Duration::from_millis(300));
    let _ = kill_process_group(group, Signal::KILL);
    let _ = child.kill();
    let _ = child.wait();
}
