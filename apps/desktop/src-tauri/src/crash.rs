//! Crash Blackbox Recorder:
//! 1. Global Rust `std::panic::set_hook` capturing thread, payload, location, full `Backtrace`,
//!    and recent playback/audio/SMTC breadcrumbs -> synchronously flushed to `logs/crash-*-panic.log`.
//! 2. Windows SEH `SetUnhandledExceptionFilter` capturing native crashes (`0xC0000005` AV,
//!    `0xC00000FD` stack overflow, `0xC0000374` heap corruption, audio driver / WASAPI / WinRT / COM
//!    crashes) via a **pre-loaded `dbghelp.dll` + dedicated 1 MiB standby dump thread** so the
//!    crashed thread performs zero heap allocations and zero `LoadLibrary` calls.

use chrono::Local;
use firefly_core::logging::{append_crash_banner, snapshot_breadcrumbs};
use std::backtrace::Backtrace;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::OnceLock;

struct CrashConfig {
    logs_dir: PathBuf,
    role: &'static str,
}

static CRASH_CFG: OnceLock<CrashConfig> = OnceLock::new();
static IN_PANIC_HOOK: AtomicBool = AtomicBool::new(false);
static IN_SEH_HANDLER: AtomicBool = AtomicBool::new(false);
static PANIC_SEQ: AtomicU32 = AtomicU32::new(0);

pub fn install(logs_dir: PathBuf, role: &'static str) {
    let _ = fs::create_dir_all(&logs_dir);
    firefly_core::logging::prune_crash_dumps(
        &logs_dir,
        firefly_core::logging::MAX_CRASH_DUMPS,
        firefly_core::logging::MAX_CRASH_DUMP_TOTAL_BYTES,
    );
    let _ = CRASH_CFG.set(CrashConfig { logs_dir, role });

    install_panic_hook();

    #[cfg(target_os = "windows")]
    win_seh::install_unhandled_exception_filter();
}

fn install_panic_hook() {
    let prev_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if !IN_PANIC_HOOK.swap(true, Ordering::SeqCst) {
            if let Some(cfg) = CRASH_CFG.get() {
                write_panic_report(cfg, info);
            }
            IN_PANIC_HOOK.store(false, Ordering::SeqCst);
        }
        prev_hook(info);
    }));
}

fn extract_panic_payload(info: &std::panic::PanicHookInfo<'_>) -> String {
    if let Some(s) = info.payload().downcast_ref::<&str>() {
        (*s).to_string()
    } else if let Some(s) = info.payload().downcast_ref::<String>() {
        s.clone()
    } else {
        "<non-string panic payload>".to_string()
    }
}

fn write_panic_report(cfg: &CrashConfig, info: &std::panic::PanicHookInfo<'_>) {
    let now = Local::now();
    let seq = PANIC_SEQ.fetch_add(1, Ordering::Relaxed) + 1;
    let stamp = now.format("%Y-%m-%d_%H%M%S_%3f").to_string();
    let iso = now.format("%Y-%m-%d %H:%M:%S%.3f %:z").to_string();
    let thread = std::thread::current();
    let thread_name = thread.name().unwrap_or("<unnamed>");
    let thread_id = format!("{:?}", thread.id());
    let location = info
        .location()
        .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
        .unwrap_or_else(|| "<unknown location>".to_string());
    let payload = extract_panic_payload(info);
    let backtrace = Backtrace::force_capture();
    let breadcrumbs = snapshot_breadcrumbs();

    let report = format!(
        "=== CANTO CRASH BLACKBOX (RUST PANIC) ===\n\
         Time:        {iso}\n\
         App Version: {ver} ({role})\n\
         OS / Arch:   {os} / {arch}\n\
         PID:         {pid}\n\
         Thread:      {thread_name} ({thread_id})\n\
         Location:    {location}\n\
         Message:     {payload}\n\
         \n\
         --- Recent Breadcrumbs ---\n\
         {breadcrumbs}\n\
         \n\
         --- Backtrace ---\n\
         {backtrace}\n",
        ver = env!("CARGO_PKG_VERSION"),
        role = cfg.role,
        os = std::env::consts::OS,
        arch = std::env::consts::ARCH,
        pid = std::process::id(),
    );

    let crash_path = cfg.logs_dir.join(format!("crash-{stamp}-p{seq}-panic.log"));
    write_synced_file(&crash_path, &report);

    let summary = format!(
        "RUST PANIC in thread '{thread_name}' at {location}: {payload}\nFull crash report: {}",
        crash_path.display()
    );
    append_crash_banner(&cfg.logs_dir, &summary);
}

fn write_synced_file(path: &Path, content: &str) {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(mut f) = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(path)
    {
        let _ = f.write_all(content.as_bytes());
        let _ = f.flush();
        let _ = f.sync_all();
    }
}

#[cfg(target_os = "windows")]
mod win_seh {
    use super::*;
    use std::ffi::{c_char, c_void, OsString};
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    use std::sync::atomic::AtomicUsize;

    type Hmodule = *mut c_void;
    type Handle = *mut c_void;
    type Dword = u32;
    type Word = u16;
    type Bool = i32;
    type Long = i32;

    const EXCEPTION_CONTINUE_SEARCH: Long = 0;
    const GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT: Dword = 0x0000_0002;
    const GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS: Dword = 0x0000_0004;
    const GENERIC_WRITE: Dword = 0x4000_0000;
    const CREATE_ALWAYS: Dword = 2;
    const FILE_ATTRIBUTE_NORMAL: Dword = 0x0000_0080;
    const INVALID_HANDLE_VALUE: Handle = -1isize as Handle;
    const INFINITE: Dword = 0xFFFF_FFFF;
    const SEH_DUMP_WAIT_TIMEOUT_MS: Dword = 15_000;
    const MAX_WIDE_PATH: usize = 520;

    // MiniDumpNormal (0x0) | MiniDumpWithUnloadedModules (0x20) | MiniDumpWithThreadInfo (0x1000)
    const MINIDUMP_FLAGS: Dword = 0x0000_1020;

    #[repr(C)]
    struct SystemTime {
        year: Word,
        month: Word,
        day_of_week: Word,
        day: Word,
        hour: Word,
        minute: Word,
        second: Word,
        milliseconds: Word,
    }

    #[repr(C)]
    struct ExceptionRecord {
        exception_code: Dword,
        exception_flags: Dword,
        exception_record: *mut ExceptionRecord,
        exception_address: *mut c_void,
        number_parameters: Dword,
        exception_information: [usize; 15],
    }

    #[repr(C)]
    struct ExceptionPointers {
        exception_record: *mut ExceptionRecord,
        context_record: *mut c_void,
    }

    #[repr(C, packed(4))]
    struct MinidumpExceptionInformation {
        thread_id: Dword,
        exception_pointers: *mut ExceptionPointers,
        client_pointers: Bool,
    }

    type UnhandledExceptionFilterFn = unsafe extern "system" fn(*mut ExceptionPointers) -> Long;
    type MiniDumpWriteDumpFn = unsafe extern "system" fn(
        h_process: Handle,
        process_id: Dword,
        h_file: Handle,
        dump_type: Dword,
        exception_param: *const MinidumpExceptionInformation,
        user_stream_param: *const c_void,
        callback_param: *const c_void,
    ) -> Bool;

    #[link(name = "kernel32")]
    extern "system" {
        fn SetUnhandledExceptionFilter(
            lp_top_level_exception_filter: Option<UnhandledExceptionFilterFn>,
        ) -> Option<UnhandledExceptionFilterFn>;
        fn GetCurrentProcess() -> Handle;
        fn GetCurrentProcessId() -> Dword;
        fn GetCurrentThreadId() -> Dword;
        fn GetLocalTime(lp_system_time: *mut SystemTime);
        fn GetModuleHandleExW(
            dw_flags: Dword,
            lp_module_name: *const c_void,
            ph_module: *mut Hmodule,
        ) -> Bool;
        fn GetModuleFileNameW(h_module: Hmodule, lp_filename: *mut u16, n_size: Dword) -> Dword;
        fn LoadLibraryA(lp_lib_file_name: *const c_char) -> Hmodule;
        fn GetProcAddress(h_module: Hmodule, lp_proc_name: *const c_char) -> *const c_void;
        fn CreateEventW(
            lp_event_attributes: *const c_void,
            b_manual_reset: Bool,
            b_initial_state: Bool,
            lp_name: *const u16,
        ) -> Handle;
        fn SetEvent(h_event: Handle) -> Bool;
        fn WaitForSingleObject(h_handle: Handle, dw_milliseconds: Dword) -> Dword;
        fn CreateFileW(
            lp_file_name: *const u16,
            dw_desired_access: Dword,
            dw_share_mode: Dword,
            lp_security_attributes: *const c_void,
            dw_creation_disposition: Dword,
            dw_flags_and_attributes: Dword,
            h_template_file: Handle,
        ) -> Handle;
        fn CloseHandle(h_object: Handle) -> Bool;
    }

    /// Pre-initialized standby SEH dumper state (all DLL loading, Win32 Events, and UTF-16
    /// directory prefix buffer prepared at startup while the process is healthy).
    struct StandbySehState {
        trigger_event: usize,
        done_event: usize,
        dump_fn: Option<MiniDumpWriteDumpFn>,
        /// Pre-encoded UTF-16 `logs_dir` prefix (guaranteed trailing `\`, no NUL).
        logs_dir_wide: Vec<u16>,
        fault_tid: AtomicU32,
        exc_ptrs: AtomicUsize,
        dump_ok: AtomicBool,
    }

    static STANDBY_SEH: OnceLock<StandbySehState> = OnceLock::new();

    fn preload_minidump_fn() -> Option<MiniDumpWriteDumpFn> {
        unsafe {
            // Intentionally keep `dbghelp.dll` loaded for the process lifetime so the SEH
            // handler never calls `LoadLibraryA` / `FreeLibrary` under a potentially held
            // Windows loader lock during a crash.
            let dbghelp = LoadLibraryA(c"dbghelp.dll".as_ptr());
            if dbghelp.is_null() {
                return None;
            }
            let proc = GetProcAddress(dbghelp, c"MiniDumpWriteDump".as_ptr());
            if proc.is_null() {
                return None;
            }
            Some(std::mem::transmute::<*const c_void, MiniDumpWriteDumpFn>(
                proc,
            ))
        }
    }

    fn encode_logs_dir_prefix(logs_dir: &Path) -> Vec<u16> {
        let mut wide: Vec<u16> = logs_dir.as_os_str().encode_wide().collect();
        if wide.last().copied() != Some(b'\\' as u16) && wide.last().copied() != Some(b'/' as u16) {
            wide.push(b'\\' as u16);
        }
        wide
    }

    /// Stack-only, zero-heap UTF-16 timestamped path builder
    /// (`<logs_dir>\crash-YYYY-MM-DD_HHMMSS_mmm-seh.<ext>\0`).
    fn format_stack_wide_path(
        prefix: &[u16],
        st: &SystemTime,
        ext_ascii: &[u8],
        out: &mut [u16; MAX_WIDE_PATH],
    ) -> Option<usize> {
        struct WideWriter<'a> {
            out: &'a mut [u16; MAX_WIDE_PATH],
            pos: usize,
        }
        impl WideWriter<'_> {
            fn push(&mut self, ch: u16) -> bool {
                if self.pos + 1 >= MAX_WIDE_PATH {
                    return false;
                }
                self.out[self.pos] = ch;
                self.pos += 1;
                true
            }
            fn push_ascii(&mut self, bytes: &[u8]) -> bool {
                bytes.iter().all(|&b| self.push(b as u16))
            }
            fn push_digits(&mut self, val: u16, width: usize) -> bool {
                let mut tmp = [0u16; 8];
                let mut n = val as usize;
                for i in (0..width).rev() {
                    tmp[i] = (b'0' + (n % 10) as u8) as u16;
                    n /= 10;
                }
                tmp[..width].iter().all(|&ch| self.push(ch))
            }
        }

        let mut w = WideWriter { out, pos: 0 };
        if !prefix.iter().all(|&ch| w.push(ch))
            || !w.push_ascii(b"crash-")
            || !w.push_digits(st.year, 4)
            || !w.push(b'-' as u16)
            || !w.push_digits(st.month, 2)
            || !w.push(b'-' as u16)
            || !w.push_digits(st.day, 2)
            || !w.push(b'_' as u16)
            || !w.push_digits(st.hour, 2)
            || !w.push_digits(st.minute, 2)
            || !w.push_digits(st.second, 2)
            || !w.push(b'_' as u16)
            || !w.push_digits(st.milliseconds, 3)
            || !w.push_ascii(b"-seh.")
            || !w.push_ascii(ext_ascii)
        {
            return None;
        }
        w.out[w.pos] = 0;
        Some(w.pos)
    }

    /// Write a MiniDump using ONLY pre-loaded `dbghelp.dll` + stack UTF-16 buffer (zero heap
    /// allocation, zero `LoadLibrary`, safe even during heap corruption or stack overflow).
    unsafe fn write_minidump_preloaded(
        dump_fn: MiniDumpWriteDumpFn,
        wide_path_nul: *const u16,
        exc_ptrs: *mut ExceptionPointers,
        tid: Dword,
    ) -> bool {
        let hfile = CreateFileW(
            wide_path_nul,
            GENERIC_WRITE,
            0,
            std::ptr::null(),
            CREATE_ALWAYS,
            FILE_ATTRIBUTE_NORMAL,
            std::ptr::null_mut(),
        );
        if hfile.is_null() || hfile == INVALID_HANDLE_VALUE {
            return false;
        }

        let exc_info = MinidumpExceptionInformation {
            thread_id: tid,
            exception_pointers: exc_ptrs,
            client_pointers: 0,
        };
        let exc_param = if exc_ptrs.is_null() {
            std::ptr::null()
        } else {
            &exc_info as *const MinidumpExceptionInformation
        };
        let ok = dump_fn(
            GetCurrentProcess(),
            GetCurrentProcessId(),
            hfile,
            MINIDUMP_FLAGS,
            exc_param,
            std::ptr::null(),
            std::ptr::null(),
        );
        CloseHandle(hfile);
        ok != 0
    }

    pub fn install_unhandled_exception_filter() {
        let Some(cfg) = CRASH_CFG.get() else {
            return;
        };
        let trigger_event = unsafe { CreateEventW(std::ptr::null(), 0, 0, std::ptr::null()) };
        let done_event = unsafe { CreateEventW(std::ptr::null(), 0, 0, std::ptr::null()) };
        if trigger_event.is_null() || done_event.is_null() {
            if !trigger_event.is_null() {
                unsafe {
                    CloseHandle(trigger_event);
                }
            }
            if !done_event.is_null() {
                unsafe {
                    CloseHandle(done_event);
                }
            }
            return;
        }

        let dump_fn = preload_minidump_fn();
        let logs_dir_wide = encode_logs_dir_prefix(&cfg.logs_dir);

        if STANDBY_SEH
            .set(StandbySehState {
                trigger_event: trigger_event as usize,
                done_event: done_event as usize,
                dump_fn,
                logs_dir_wide,
                fault_tid: AtomicU32::new(0),
                exc_ptrs: AtomicUsize::new(0),
                dump_ok: AtomicBool::new(false),
            })
            .is_err()
        {
            unsafe {
                CloseHandle(trigger_event);
                CloseHandle(done_event);
            }
            return;
        }

        // Spawn dedicated standby dump thread with its own clean 1 MiB stack; parks at 0% CPU
        // on `WaitForSingleObject` until signaled by `unhandled_exception_filter`.
        let _ = std::thread::Builder::new()
            .name("canto-seh-dumper".into())
            .stack_size(1024 * 1024)
            .spawn(standby_dumper_main);

        unsafe {
            SetUnhandledExceptionFilter(Some(unhandled_exception_filter));
        }
    }

    fn standby_dumper_main() {
        let Some(seh) = STANDBY_SEH.get() else {
            return;
        };
        let trigger = seh.trigger_event as Handle;
        let done = seh.done_event as Handle;

        loop {
            unsafe {
                WaitForSingleObject(trigger, INFINITE);
            }
            let tid = seh.fault_tid.load(Ordering::Relaxed);
            let exc_ptrs = seh.exc_ptrs.load(Ordering::Acquire) as *mut ExceptionPointers;

            // Step 1: Write MiniDump FIRST using strictly zero-heap stack buffers + pre-loaded
            // `MiniDumpWriteDump` so even `STATUS_HEAP_CORRUPTION` / `EXCEPTION_STACK_OVERFLOW`
            // reliably captures a complete `.dmp`!
            let mut st = SystemTime {
                year: 0,
                month: 0,
                day_of_week: 0,
                day: 0,
                hour: 0,
                minute: 0,
                second: 0,
                milliseconds: 0,
            };
            unsafe {
                GetLocalTime(&mut st);
            }
            let mut dmp_wide_buf = [0u16; MAX_WIDE_PATH];
            let dmp_wide_len =
                format_stack_wide_path(&seh.logs_dir_wide, &st, b"dmp", &mut dmp_wide_buf);
            let dmp_ok = match (seh.dump_fn, dmp_wide_len) {
                (Some(func), Some(_)) => unsafe {
                    write_minidump_preloaded(func, dmp_wide_buf.as_ptr(), exc_ptrs, tid)
                },
                _ => false,
            };
            seh.dump_ok.store(dmp_ok, Ordering::Release);

            // Step 2: Best-effort human-readable SEH report & crash banner on this clean 1 MiB stack.
            if let Some(cfg) = CRASH_CFG.get() {
                unsafe {
                    write_seh_text_report(
                        cfg,
                        exc_ptrs,
                        tid,
                        dmp_ok,
                        dmp_wide_len.map(|n| &dmp_wide_buf[..n]),
                    );
                }
            }

            unsafe {
                SetEvent(done);
            }
        }
    }

    fn exception_code_name(code: u32) -> &'static str {
        match code {
            0xC000_0005 => "EXCEPTION_ACCESS_VIOLATION",
            0xC000_0006 => "EXCEPTION_IN_PAGE_ERROR",
            0xC000_001D => "EXCEPTION_ILLEGAL_INSTRUCTION",
            0xC000_0025 => "EXCEPTION_NONCONTINUABLE_EXCEPTION",
            0xC000_008C => "EXCEPTION_ARRAY_BOUNDS_EXCEEDED",
            0xC000_008D => "EXCEPTION_FLT_DENORMAL_OPERAND",
            0xC000_008E => "EXCEPTION_FLT_DIVIDE_BY_ZERO",
            0xC000_0094 => "EXCEPTION_INT_DIVIDE_BY_ZERO",
            0xC000_00FD => "EXCEPTION_STACK_OVERFLOW",
            0xC000_0374 => "STATUS_HEAP_CORRUPTION",
            0xC000_0409 => "STATUS_STACK_BUFFER_OVERRUN (FAST_FAIL)",
            0xC000_0417 => "STATUS_INVALID_CRUNTIME_PARAMETER",
            0xE06D_7363 => "MSVC_CPP_EXCEPTION",
            0x8000_0003 => "EXCEPTION_BREAKPOINT",
            _ => "UNKNOWN_SEH_EXCEPTION",
        }
    }

    unsafe fn resolve_module_and_offset(addr: *mut c_void) -> (String, usize) {
        if addr.is_null() {
            return ("<null>".to_string(), 0);
        }
        let mut hmod: Hmodule = std::ptr::null_mut();
        let ok = GetModuleHandleExW(
            GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
            addr,
            &mut hmod,
        );
        if ok == 0 || hmod.is_null() {
            return ("<unknown module>".to_string(), 0);
        }
        let mut buf = [0u16; MAX_WIDE_PATH];
        let len = GetModuleFileNameW(hmod, buf.as_mut_ptr(), buf.len() as Dword) as usize;
        let path = if len > 0 && len < buf.len() {
            OsString::from_wide(&buf[..len])
                .to_string_lossy()
                .into_owned()
        } else {
            "<module name unavailable>".to_string()
        };
        let rva = (addr as usize).saturating_sub(hmod as usize);
        (path, rva)
    }

    unsafe fn write_seh_text_report(
        cfg: &CrashConfig,
        exc_ptrs: *mut ExceptionPointers,
        tid: Dword,
        dmp_ok: bool,
        dmp_wide_slice: Option<&[u16]>,
    ) {
        let now = Local::now();
        let stamp = now.format("%Y-%m-%d_%H%M%S_%3f").to_string();
        let iso = now.format("%Y-%m-%d %H:%M:%S%.3f %:z").to_string();
        let pid = GetCurrentProcessId();

        let (code, flags, addr, av_detail) =
            if !exc_ptrs.is_null() && !(*exc_ptrs).exception_record.is_null() {
                let rec = &*(*exc_ptrs).exception_record;
                let av = if rec.exception_code == 0xC000_0005 && rec.number_parameters >= 2 {
                    let op = match rec.exception_information[0] {
                        0 => "READ",
                        1 => "WRITE",
                        8 => "DEP_EXEC",
                        other => return_op(other),
                    };
                    format!("{op} at 0x{:016X}", rec.exception_information[1])
                } else {
                    String::new()
                };
                (
                    rec.exception_code,
                    rec.exception_flags,
                    rec.exception_address,
                    av,
                )
            } else {
                (0, 0, std::ptr::null_mut(), String::new())
            };

        let code_name = exception_code_name(code);
        let (module_path, rva) = resolve_module_and_offset(addr);
        let dmp_display = dmp_wide_slice
            .map(|w| OsString::from_wide(w).to_string_lossy().into_owned())
            .unwrap_or_else(|| {
                cfg.logs_dir
                    .join(format!("crash-{stamp}-seh.dmp"))
                    .display()
                    .to_string()
            });
        let breadcrumbs = snapshot_breadcrumbs();

        let mut report = format!(
            "=== CANTO CRASH BLACKBOX (WINDOWS SEH EXCEPTION) ===\n\
             Time:           {iso}\n\
             App Version:    {ver} ({role})\n\
             OS / Arch:      windows / {arch}\n\
             PID / TID:      {pid} / {tid}\n\
             Exception Code: 0x{code:08X} ({code_name})\n\
             Flags:          0x{flags:08X}\n\
             Fault Address:  0x{addr_u:016X}\n\
             Fault Module:   {module_path} + 0x{rva:X}\n",
            ver = env!("CARGO_PKG_VERSION"),
            role = cfg.role,
            arch = std::env::consts::ARCH,
            addr_u = addr as usize,
        );
        if !av_detail.is_empty() {
            report.push_str(&format!("Access Detail:  {av_detail}\n"));
        }
        report.push_str(&format!(
            "MiniDump:       {}\n\
             \n\
             --- Recent Breadcrumbs ---\n\
             {breadcrumbs}\n",
            if dmp_ok {
                dmp_display.as_str()
            } else {
                "<MiniDumpWriteDump failed>"
            }
        ));

        let crash_log = cfg.logs_dir.join(format!("crash-{stamp}-seh.log"));
        write_synced_file(&crash_log, &report);

        let summary = format!(
            "WINDOWS SEH 0x{code:08X} ({code_name}) in {module_path} + 0x{rva:X} (TID={tid})\n\
             Crash report: {}\n\
             MiniDump:     {}",
            crash_log.display(),
            if dmp_ok { dmp_display.as_str() } else { "none" },
        );
        append_crash_banner(&cfg.logs_dir, &summary);
    }

    /// Minimal, heap-free, loader-lock-free SEH filter: stores faulting TID + exception pointer
    /// and signals the dedicated standby dump thread via Win32 Event, then waits up to 15s.
    unsafe extern "system" fn unhandled_exception_filter(exc_ptrs: *mut ExceptionPointers) -> Long {
        if IN_SEH_HANDLER.swap(true, Ordering::SeqCst) {
            return EXCEPTION_CONTINUE_SEARCH;
        }
        let Some(seh) = STANDBY_SEH.get() else {
            return EXCEPTION_CONTINUE_SEARCH;
        };

        seh.fault_tid.store(GetCurrentThreadId(), Ordering::Relaxed);
        seh.exc_ptrs.store(exc_ptrs as usize, Ordering::Release);
        SetEvent(seh.trigger_event as Handle);
        WaitForSingleObject(seh.done_event as Handle, SEH_DUMP_WAIT_TIMEOUT_MS);

        EXCEPTION_CONTINUE_SEARCH
    }

    fn return_op(op: usize) -> &'static str {
        match op {
            0 => "READ",
            1 => "WRITE",
            8 => "DEP_EXEC",
            _ => "OTHER",
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn preloaded_dbghelp_and_zero_heap_wide_path_write_valid_minidump_on_worker_thread() {
            let dump_fn = preload_minidump_fn().expect("dbghelp.dll MiniDumpWriteDump must load");
            let temp_dir = std::env::temp_dir().join(format!(
                "canto_seh_dump_test_{}",
                std::process::id()
            ));
            let _ = fs::create_dir_all(&temp_dir);
            let prefix = encode_logs_dir_prefix(&temp_dir);

            let mut st = SystemTime {
                year: 0,
                month: 0,
                day_of_week: 0,
                day: 0,
                hour: 0,
                minute: 0,
                second: 0,
                milliseconds: 0,
            };
            unsafe {
                GetLocalTime(&mut st);
            }
            let mut buf = [0u16; MAX_WIDE_PATH];
            let len = format_stack_wide_path(&prefix, &st, b"dmp", &mut buf)
                .expect("stack UTF-16 path formatting must succeed");
            let expected_path = PathBuf::from(OsString::from_wide(&buf[..len]));

            let tid = unsafe { GetCurrentThreadId() };
            let ok = std::thread::Builder::new()
                .name("canto-seh-dumper-test".into())
                .stack_size(1024 * 1024)
                .spawn(move || unsafe {
                    write_minidump_preloaded(dump_fn, buf.as_ptr(), std::ptr::null_mut(), tid)
                })
                .expect("spawn standby dumper test thread")
                .join()
                .expect("join standby dumper test thread");

            assert!(ok, "MiniDumpWriteDump should succeed from standby thread");
            let bytes = fs::read(&expected_path).expect("dump file should exist on disk");
            assert!(
                bytes.len() >= 32 && &bytes[..4] == b"MDMP",
                "MiniDump must start with standard MDMP signature (len={})",
                bytes.len()
            );

            let _ = fs::remove_dir_all(&temp_dir);
        }
    }
}
