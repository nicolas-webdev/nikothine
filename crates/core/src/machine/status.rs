//! Read the machine running nikothine, including the volume containing its home.
//! No process list, shell or network request is needed for these readings.
use std::path::Path;

use serde::Serialize;
use sysinfo::System;

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Capacity {
    pub used: u64,
    pub total: u64,
}

impl Capacity {
    fn new(used: u64, total: u64) -> Option<Self> {
        (total > 0 && used <= total).then_some(Self { used, total })
    }
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Resources {
    pub hostname: Option<String>,
    pub cpu: Option<f32>,
    pub memory: Option<Capacity>,
    pub disk: Option<Capacity>,
}

pub fn resources(home: &Path) -> Resources {
    let mut system = System::new().ok();
    if let Some(system) = &mut system {
        // The first reading is since boot. Sample twice for current load.
        system.refresh_cpu_usage();
        std::thread::sleep(sysinfo::MINIMUM_CPU_UPDATE_INTERVAL);
        system.refresh_cpu_usage();
        system.refresh_memory();
    }
    let cpu = system.as_ref().and_then(|s| {
        let percent = s.global_cpu_usage();
        (!s.cpus().is_empty() && (0.0..=100.0).contains(&percent)).then_some(percent)
    });
    Resources {
        hostname: System::host_name().ok().filter(|name| !name.is_empty()),
        cpu,
        memory: system.and_then(|s| Capacity::new(s.used_memory(), s.total_memory())),
        disk: volume(home),
    }
}

fn volume(home: &Path) -> Option<Capacity> {
    let fs = rustix::fs::statvfs(home).ok()?;
    let total = fs.f_blocks.checked_mul(fs.f_frsize)?;
    let free = fs.f_bavail.checked_mul(fs.f_frsize)?;
    Capacity::new(total.checked_sub(free)?, total)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_measurement_is_not_zero() {
        assert!(volume(Path::new("/no-such-volume/absent")).is_none());
        assert!(Capacity::new(0, 0).is_none());
        assert!(Capacity::new(21, 20).is_none());
        assert_eq!(Capacity::new(0, 20).unwrap().used, 0);
    }
}
