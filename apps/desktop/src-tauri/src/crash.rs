//! Crash Blackbox Recorder:
//! 1. Global Rust `std::panic::set_hook` capturing thread, payload, location, full `Backtrace`,
//!    and recent playback/audio/SMTC breadcrumbs -> synchronously flushed to `logs/crash-*-panic.log`.
//! 2. Windows SEH `SetUnhandledExceptionFilter` capturing native crashes (`0xC0000005` AV,
//!    audio driver / WASAPI / WinRT / COM crashes) with exact faulting DLL/EXE module + RVA offset
//!    and a compact Windows MiniDump (`logs/crash-*-seh.dmp`) via `dbghelp.dll`.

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
    if let Ok(mut f) = OpenOptions::new().create(true).write(true).truncate(true).open(path) {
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

    type Hmodule = *mut c_void;
    type Handle = *mut c_void;
    type Dword = u32;
    type Bool = i32;
    type Long = i32;

    const EXCEPTION_CONTINUE_SEARCH: Long = 0;
    const GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT: Dword = 0x0000_0002;
    const GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS: Dword = 0x0000_0004;
    const GENERIC_WRITE: Dword = 0x4000_0000;
    const CREATE_ALWAYS: Dword = 2;
    const FILE_ATTRIBUTE_NORMAL: Dword = 0x0000_0080;
    const INVALID_HANDLE_VALUE: Handle = -1isize as Handle;

    // MiniDumpNormal (0x0) | MiniDumpWithUnloadedModules (0x20) | MiniDumpWithThreadInfo (0x1000)
    const MINIDUMP_FLAGS: Dword = 0x0000_1020;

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
        fn GetModuleHandleExW(
            dw_flags: Dword,
            lp_module_name: *const c_void,
            ph_module: *mut Hmodule,
        ) -> Bool;
        fn GetModuleFileNameW(h_module: Hmodule, lp_filename: *mut u16, n_size: Dword) -> Dword;
        fn LoadLibraryA(lp_lib_file_name: *const c_char) -> Hmodule;
        fn GetProcAddress(h_module: Hmodule, lp_proc_name: *const c_char) -> *const c_void;
        fn FreeLibrary(h_lib_module: Hmodule) -> Bool;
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

    pub fn install_unhandled_exception_filter() {
        unsafe {
            SetUnhandledExceptionFilter(Some(unhandled_exception_filter));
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
        let mut buf = [0u16; 520];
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

    unsafe fn write_minidump(dmp_path: &Path, exc_ptrs: *mut ExceptionPointers, tid: Dword) -> bool {
        let dbghelp = LoadLibraryA(b"dbghelp.dll\0".as_ptr() as *const c_char);
        if dbghelp.is_null() {
            return false;
        }
        let proc = GetProcAddress(dbghelp, b"MiniDumpWriteDump\0".as_ptr() as *const c_char);
        if proc.is_null() {
            FreeLibrary(dbghelp);
            return false;
        }
        let dump_fn: MiniDumpWriteDumpFn = std::mem::transmute(proc);

        let wide: Vec<u16> = dmp_path
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let hfile = CreateFileW(
            wide.as_ptr(),
            GENERIC_WRITE,
            0,
            std::ptr::null(),
            CREATE_ALWAYS,
            FILE_ATTRIBUTE_NORMAL,
            std::ptr::null_mut(),
        );
        if hfile.is_null() || hfile == INVALID_HANDLE_VALUE {
            FreeLibrary(dbghelp);
            return false;
        }

        let exc_info = MinidumpExceptionInformation {
            thread_id: tid,
            exception_pointers: exc_ptrs,
            client_pointers: 0,
        };
        let ok = dump_fn(
            GetCurrentProcess(),
            GetCurrentProcessId(),
            hfile,
            MINIDUMP_FLAGS,
            &exc_info,
            std::ptr::null(),
            std::ptr::null(),
        );
        CloseHandle(hfile);
        FreeLibrary(dbghelp);
        ok != 0
    }

    unsafe extern "system" fn unhandled_exception_filter(exc_ptrs: *mut ExceptionPointers) -> Long {
        if IN_SEH_HANDLER.swap(true, Ordering::SeqCst) {
            return EXCEPTION_CONTINUE_SEARCH;
        }

        let Some(cfg) = CRASH_CFG.get() else {
            return EXCEPTION_CONTINUE_SEARCH;
        };

        let now = Local::now();
        let stamp = now.format("%Y-%m-%d_%H%M%S_%3f").to_string();
        let iso = now.format("%Y-%m-%d %H:%M:%S%.3f %:z").to_string();
        let pid = GetCurrentProcessId();
        let tid = GetCurrentThreadId();

        let (code, flags, addr, av_detail) = if !exc_ptrs.is_null() && !(*exc_ptrs).exception_record.is_null() {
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
            (rec.exception_code, rec.exception_flags, rec.exception_address, av)
        } else {
            (0, 0, std::ptr::null_mut(), String::new())
        };

        let code_name = exception_code_name(code);
        let (module_path, rva) = resolve_module_and_offset(addr);
        let dmp_path = cfg.logs_dir.join(format!("crash-{stamp}-seh.dmp"));
        let dmp_ok = write_minidump(&dmp_path, exc_ptrs, tid);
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
                dmp_path.display().to_string()
            } else {
                "<MiniDumpWriteDump failed>".to_string()
            }
        ));

        let crash_log = cfg.logs_dir.join(format!("crash-{stamp}-seh.log"));
        write_synced_file(&crash_log, &report);

        let summary = format!(
            "WINDOWS SEH 0x{code:08X} ({code_name}) in {module_path} + 0x{rva:X} (TID={tid})\n\
             Crash report: {}\n\
             MiniDump:     {}",
            crash_log.display(),
            if dmp_ok { dmp_path.display().to_string() } else { "none".to_string() },
        );
        append_crash_banner(&cfg.logs_dir, &summary);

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
}
