//! V2.2 Phase 3C Verification Gate: isolated 10,000-round accelerated long-stream stress test.
//!
//! Runs in its own dedicated OS process so before/after Windows process handle count, working-set
//! memory, OS thread count, and active subscriber count have zero cross-test noise.

use firefly_core::config::AppConfig;
use firefly_core::logging::{
    prune_crash_dumps, DailyLogWriter, MAX_CRASH_DUMPS, MAX_DAILY_LOG_SEGMENTS,
};
use firefly_core::player::cleanup_audio_cache_dir;
use firefly_core::storage::Storage;
use std::collections::HashMap;
use std::sync::Arc;
use uuid::Uuid;

#[cfg(windows)]
#[derive(Debug, Clone, Copy)]
struct ProcessResourceSnapshot {
    handles: u32,
    working_set_bytes: usize,
    threads: usize,
}

#[cfg(windows)]
fn capture_process_resource_snapshot() -> ProcessResourceSnapshot {
    use std::ffi::c_void;
    const TH32CS_SNAPTHREAD: u32 = 0x0000_0004;

    #[repr(C)]
    struct ProcessMemoryCounters {
        cb: u32,
        page_fault_count: u32,
        peak_working_set_size: usize,
        working_set_size: usize,
        quota_peak_paged_pool_usage: usize,
        quota_paged_pool_usage: usize,
        quota_peak_non_paged_pool_usage: usize,
        quota_non_paged_pool_usage: usize,
        pagefile_usage: usize,
        peak_pagefile_usage: usize,
    }

    #[repr(C)]
    struct ThreadEntry32 {
        dw_size: u32,
        cnt_usage: u32,
        th32_thread_id: u32,
        th32_owner_process_id: u32,
        tp_base_pri: i32,
        tp_delta_pri: i32,
        dw_flags: u32,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentProcess() -> *mut c_void;
        fn GetCurrentProcessId() -> u32;
        fn GetProcessHandleCount(h_process: *mut c_void, pdw_handle_count: *mut u32) -> i32;
        fn K32GetProcessMemoryInfo(
            process: *mut c_void,
            ppsmem_counters: *mut ProcessMemoryCounters,
            cb: u32,
        ) -> i32;
        fn CreateToolhelp32Snapshot(dw_flags: u32, th32_process_id: u32) -> *mut c_void;
        fn Thread32First(h_snapshot: *mut c_void, lpte: *mut ThreadEntry32) -> i32;
        fn Thread32Next(h_snapshot: *mut c_void, lpte: *mut ThreadEntry32) -> i32;
        fn CloseHandle(h_object: *mut c_void) -> i32;
    }

    unsafe {
        let proc = GetCurrentProcess();
        let pid = GetCurrentProcessId();
        let mut handles = 0u32;
        let _ = GetProcessHandleCount(proc, &mut handles);

        let mut pmc = std::mem::zeroed::<ProcessMemoryCounters>();
        pmc.cb = std::mem::size_of::<ProcessMemoryCounters>() as u32;
        let _ = K32GetProcessMemoryInfo(proc, &mut pmc, pmc.cb);

        let mut threads = 0usize;
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0);
        let invalid = (-1isize) as *mut c_void;
        if !snap.is_null() && snap != invalid {
            let mut te = std::mem::zeroed::<ThreadEntry32>();
            te.dw_size = std::mem::size_of::<ThreadEntry32>() as u32;
            if Thread32First(snap, &mut te) != 0 {
                loop {
                    if te.th32_owner_process_id == pid {
                        threads += 1;
                    }
                    if Thread32Next(snap, &mut te) == 0 {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snap);
        }

        ProcessResourceSnapshot {
            handles,
            working_set_bytes: pmc.working_set_size,
            threads,
        }
    }
}

#[test]
fn phase3c_10000_round_accelerated_long_stream_hygiene_and_resource_leak_gate() {
    let dir = std::env::temp_dir().join(format!(
        "canto_10k_stress_gate_{}",
        Uuid::new_v4().simple()
    ));
    let db_path = dir.join("canto.db");
    let cache_dir = dir.join("audio_cache");
    let logs_dir = dir.join("logs");
    std::fs::create_dir_all(&cache_dir).unwrap();
    std::fs::create_dir_all(&logs_dir).unwrap();

    let storage = Storage::open(&db_path).expect("open stress storage");
    let log_writer =
        DailyLogWriter::with_limits(&logs_dir, 7, 16 * 1024, MAX_DAILY_LOG_SEGMENTS, false);
    let hub = Arc::new(firefly_audiocap::SpectrumHub::new());
    let pcm = vec![0.12_f32; 512];
    let mut cooldowns: HashMap<String, i64> = HashMap::new();

    // Warm-up one cycle before taking baseline OS resource snapshot so one-time TLS / SQLite
    // page allocations don't skew the monotonic leak comparison.
    storage.enqueue_save_config(AppConfig::default());
    storage.flush();
    let _ = log_writer.write_bytes(b"warmup line\n");
    let sub_warm = hub.subscribe();
    hub.push_pcm(48_000, 2, &pcm);
    drop(sub_warm);

    #[cfg(windows)]
    let before = capture_process_resource_snapshot();

    let log_line = b"[stress] accelerated config+danmaku+cache+log round ok\n";
    let cache_cap_bytes: u64 = 128 * 1024;
    let dump_cap_bytes: u64 = 64 * 1024;

    for round in 0u32..10_000 {
        if round % 2 == 0 {
            let cfg = AppConfig {
                server_port: 29580 + (round % 10) as u16,
                ..Default::default()
            };
            storage.enqueue_save_config(cfg);
        }

        let now_ts = round as i64;
        cooldowns.insert(format!("uid_{round}"), now_ts);
        if cooldowns.len() > 256 {
            cooldowns.retain(|_, &mut ts| now_ts - ts < 120);
        }

        let _ = log_writer.write_bytes(log_line);

        if round % 100 == 0 {
            let track_file = cache_dir.join(format!("track_{round:05}.mp3"));
            std::fs::write(&track_file, vec![0x55u8; 8 * 1024]).unwrap();
            cleanup_audio_cache_dir(&cache_dir, cache_cap_bytes, 16);
        }

        if round % 250 == 0 {
            let dmp = logs_dir.join(format!("crash-2026-12-21_{round:05}.dmp"));
            std::fs::write(&dmp, vec![b'M'; 8 * 1024]).unwrap();
            prune_crash_dumps(&logs_dir, MAX_CRASH_DUMPS, dump_cap_bytes);
        }

        if round % 200 == 0 {
            let s = hub.subscribe();
            hub.push_pcm(48_000, 2, &pcm);
            drop(s);
        }
    }

    storage.flush_and_checkpoint_truncate().unwrap();
    log_writer.flush_all().unwrap();

    assert_eq!(
        hub.subscriber_count(),
        0,
        "SpectrumHub subscriber count leaked after 10,000-round churn"
    );
    assert!(
        cooldowns.len() <= 256,
        "cooldown map grew unbounded: {}",
        cooldowns.len()
    );

    let cache_files: Vec<_> = std::fs::read_dir(&cache_dir)
        .unwrap()
        .flatten()
        .filter_map(|e| e.metadata().ok().map(|m| m.len()))
        .collect();
    let cache_total: u64 = cache_files.iter().sum();
    assert!(
        cache_total <= cache_cap_bytes && cache_files.len() <= 16,
        "audio cache exceeded LRU cap: {} bytes across {} files",
        cache_total,
        cache_files.len()
    );

    let log_files: Vec<_> = std::fs::read_dir(&logs_dir)
        .unwrap()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with("firefly-"))
        .collect();
    assert!(
        log_files.len() <= MAX_DAILY_LOG_SEGMENTS,
        "daily logs exceeded {} segments: got {}",
        MAX_DAILY_LOG_SEGMENTS,
        log_files.len()
    );

    let dump_files: Vec<_> = std::fs::read_dir(&logs_dir)
        .unwrap()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().ends_with(".dmp"))
        .filter_map(|e| e.metadata().ok().map(|m| m.len()))
        .collect();
    let dump_total: u64 = dump_files.iter().sum();
    assert!(
        dump_files.len() <= MAX_CRASH_DUMPS && dump_total <= dump_cap_bytes,
        "crash dumps exceeded cap: {} files / {} bytes",
        dump_files.len(),
        dump_total
    );

    // Cleanly tear down background worker threads before taking final OS snapshot
    drop(hub);
    drop(storage);

    #[cfg(windows)]
    {
        let after = capture_process_resource_snapshot();
        eprintln!(
            "[10k-stress] handles: {} -> {} | threads: {} -> {} | ws_mib: {:.2} -> {:.2} | cache={}B ({} files) | logs={} segs | dumps={} ({}B)",
            before.handles,
            after.handles,
            before.threads,
            after.threads,
            before.working_set_bytes as f64 / (1024.0 * 1024.0),
            after.working_set_bytes as f64 / (1024.0 * 1024.0),
            cache_total,
            cache_files.len(),
            log_files.len(),
            dump_files.len(),
            dump_total,
        );
        let handle_delta = after.handles.saturating_sub(before.handles);
        let thread_delta = after.threads.saturating_sub(before.threads);
        let mem_delta_mib =
            after.working_set_bytes.saturating_sub(before.working_set_bytes) / (1024 * 1024);
        assert!(
            handle_delta <= 16,
            "OS handle leak across 10,000 rounds: before={} after={} (delta={})",
            before.handles,
            after.handles,
            handle_delta
        );
        assert!(
            thread_delta == 0,
            "OS thread leak across 10,000 rounds: before={} after={} (delta={})",
            before.threads,
            after.threads,
            thread_delta
        );
        assert!(
            mem_delta_mib < 64,
            "working-set leak across 10,000 rounds: before={}MiB after={}MiB (delta={}MiB)",
            before.working_set_bytes / (1024 * 1024),
            after.working_set_bytes / (1024 * 1024),
            mem_delta_mib
        );
    }

    let _ = std::fs::remove_dir_all(&dir);
}
