//! Pure-Rust implementation of the official Spout2.007.018 DX11 wire protocol.
//!
//! Verified line-by-line against upstream `leadedge/Spout2` v2.007.018:
//! - `SpoutSenderNames.h/.cpp` (`SharedTextureInfo` 280B, `SpoutSenderNames`, `ActiveSenderName`)
//! - `SpoutSharedMemory.cpp` (`<name>` + `<name>_mutex`, 67ms lock timeout)
//! - `SpoutFrameCount.cpp` (`<name>_SpoutAccessMutex`, registry-gated `<name>_Count_Semaphore` with `Wait(0) + Release(2)`)
//! - `SpoutDirectX.cpp` & `SpoutDX.cpp` (`DXGI_FORMAT_B8G8R8A8_UNORM`, `D3D11_RESOURCE_MISC_SHARED`, `partner_id = 0`)

use std::collections::BTreeSet;
use std::ffi::{c_void, CString};
use std::mem::{offset_of, size_of};
use std::ptr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use anyhow::{bail, Context, Result};
use windows::core::{Interface, PCSTR, PCWSTR};
use windows::Win32::Foundation::{
    CloseHandle, GetLastError, LocalFree, ERROR_ALREADY_EXISTS, HANDLE, HLOCAL, S_OK,
    WAIT_ABANDONED, WAIT_OBJECT_0, WAIT_TIMEOUT,
};
use windows::Win32::Graphics::Direct3D11::{
    ID3D11Device, ID3D11DeviceContext, ID3D11Query, ID3D11RenderTargetView, ID3D11Texture2D,
    D3D11_ASYNC_GETDATA_DONOTFLUSH, D3D11_BIND_RENDER_TARGET, D3D11_BIND_SHADER_RESOURCE,
    D3D11_BOX, D3D11_CPU_ACCESS_READ, D3D11_MAPPED_SUBRESOURCE, D3D11_MAP_READ, D3D11_QUERY_DESC,
    D3D11_QUERY_EVENT, D3D11_RESOURCE_MISC_SHARED, D3D11_TEXTURE2D_DESC, D3D11_USAGE_DEFAULT,
    D3D11_USAGE_STAGING,
};
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT, DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
use windows::Win32::Graphics::Dxgi::IDXGIResource;
use windows::Win32::Security::Authorization::{
    ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
};
use windows::Win32::Security::{PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES};
use windows::Win32::System::Memory::{
    CreateFileMappingA, MapViewOfFile, OpenFileMappingA, UnmapViewOfFile, VirtualQuery,
    FILE_MAP_ALL_ACCESS, FILE_MAP_READ, MEMORY_BASIC_INFORMATION, MEMORY_MAPPED_VIEW_ADDRESS,
    MEM_COMMIT, MEM_MAPPED, PAGE_EXECUTE_READ, PAGE_EXECUTE_READWRITE, PAGE_EXECUTE_WRITECOPY,
    PAGE_GUARD, PAGE_READONLY, PAGE_READWRITE, PAGE_WRITECOPY,
};
use windows::Win32::System::Registry::{
    RegCloseKey, RegOpenKeyExA, RegQueryValueExA, HKEY, HKEY_CURRENT_USER, KEY_READ, REG_DWORD,
    REG_VALUE_TYPE,
};
use windows::Win32::System::Threading::{
    CreateMutexA, CreateSemaphoreA, OpenMutexW, OpenSemaphoreW, ReleaseMutex, ReleaseSemaphore,
    WaitForSingleObject, MUTEX_ALL_ACCESS, SEMAPHORE_ALL_ACCESS, SYNCHRONIZATION_ACCESS_RIGHTS,
};

const WIN32_SYNCHRONIZE: SYNCHRONIZATION_ACCESS_RIGHTS = SYNCHRONIZATION_ACCESS_RIGHTS(0x0010_0000);

fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

use crate::types::{sanitize_dimensions, sanitize_sender_name, FrameCountPolicy};

/// Official Spout2 sender name buffer length (bytes).
pub const SPOUT_MAX_SENDER_NAME_LEN: usize = 256;
/// Default maximum sender slots when `HKCU\Software\Leading Edge\Spout\MaxSenders` is absent.
pub const DEFAULT_MAX_SENDERS: usize = 64;
/// Official Spout2 mutex wait timeout (4 frames at 60fps = 67ms).
pub const SPOUT_MUTEX_WAIT_MS: u32 = 67;
/// Short cross-process mutex timeout for live multi-channel frames (ms).
/// Prevents one stalled external receiver from stalling sibling Spout channels.
pub const SPOUT_BATCH_MUTEX_WAIT_MS: u32 = 8;
/// Official Spout2 default DX11 texture format (`DXGI_FORMAT_B8G8R8A8_UNORM = 87`).
pub const SPOUT_DEFAULT_DXGI_FORMAT: DXGI_FORMAT = DXGI_FORMAT_B8G8R8A8_UNORM;

const SPOUT_SENDER_NAMES_MAP: &str = "SpoutSenderNames";
const SPOUT_ACTIVE_SENDER_MAP: &str = "ActiveSenderName";
const SPOUT_REGISTRY_SUBKEY: &str = "Software\\Leading Edge\\Spout";

/// Exact 280-byte Spout2.007 `SharedTextureInfo` shared-memory layout.
///
/// Matches `struct SharedTextureInfo` in `SPOUTSDK/SpoutGL/SpoutSenderNames.h`.
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct SharedTextureInfo {
    /// Lower 32-bit DX11 legacy shared handle (`IDXGIResource::GetSharedHandle`).
    pub share_handle: u32,
    pub width: u32,
    pub height: u32,
    /// `DXGI_FORMAT` enum value (`DXGI_FORMAT_B8G8R8A8_UNORM = 87`).
    pub format: u32,
    /// Unused by DX11 senders (`0`).
    pub usage: u32,
    /// Host executable path (null-terminated ASCII/UTF-8 bytes, zero-padded).
    pub description: [u8; 256],
    /// Pure DX11 sender leaves `partner_id = 0` (matching official `spoutDX::CheckSender`).
    pub partner_id: u32,
}

const _: () = {
    assert!(size_of::<SharedTextureInfo>() == 280);
    assert!(offset_of!(SharedTextureInfo, share_handle) == 0);
    assert!(offset_of!(SharedTextureInfo, width) == 4);
    assert!(offset_of!(SharedTextureInfo, height) == 8);
    assert!(offset_of!(SharedTextureInfo, format) == 12);
    assert!(offset_of!(SharedTextureInfo, usage) == 16);
    assert!(offset_of!(SharedTextureInfo, description) == 20);
    assert!(offset_of!(SharedTextureInfo, partner_id) == 276);
};

impl Default for SharedTextureInfo {
    fn default() -> Self {
        Self {
            share_handle: 0,
            width: 0,
            height: 0,
            format: SPOUT_DEFAULT_DXGI_FORMAT.0 as u32,
            usage: 0,
            description: [0u8; 256],
            partner_id: 0,
        }
    }
}

impl SharedTextureInfo {
    pub fn description_str(&self) -> String {
        let nul = self
            .description
            .iter()
            .position(|&b| b == 0)
            .unwrap_or(self.description.len());
        String::from_utf8_lossy(&self.description[..nul]).to_string()
    }

    pub fn set_description(&mut self, text: &str) {
        self.description.fill(0);
        let bytes = text.as_bytes();
        let n = bytes.len().min(self.description.len().saturating_sub(1));
        self.description[..n].copy_from_slice(&bytes[..n]);
    }
}

/// Owned Win32 `SECURITY_ATTRIBUTES` allowing cross-UAC (elevated <-> standard)
/// access to Spout2 named shared memory, mutexes, and semaphores.
struct CrossUacSecurity {
    sd: PSECURITY_DESCRIPTOR,
    attrs: SECURITY_ATTRIBUTES,
}

impl CrossUacSecurity {
    /// Try SDDL with both permissive DACL and Low Mandatory Label (`ML;;NW;;;LW`).
    fn permissive_with_low_il() -> Option<Self> {
        Self::from_sddl("D:(A;;GA;;;WD)(A;;GA;;;AU)S:(ML;;NW;;;LW)")
    }

    /// Fallback DACL-only SDDL (`Everyone` + `Authenticated Users` Generic All).
    fn permissive_dacl_only() -> Option<Self> {
        Self::from_sddl("D:(A;;GA;;;WD)(A;;GA;;;AU)")
    }

    fn from_sddl(sddl: &str) -> Option<Self> {
        let wide: Vec<u16> = sddl.encode_utf16().chain(std::iter::once(0)).collect();
        let mut sd = PSECURITY_DESCRIPTOR::default();
        let ok = unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                PCWSTR::from_raw(wide.as_ptr()),
                SDDL_REVISION_1,
                &mut sd,
                None,
            )
        };
        if ok.is_err() || sd.0.is_null() {
            return None;
        }
        let attrs = SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: sd.0,
            bInheritHandle: false.into(),
        };
        Some(Self { sd, attrs })
    }

    fn as_ptr(&self) -> *const SECURITY_ATTRIBUTES {
        &self.attrs as *const SECURITY_ATTRIBUTES
    }
}

impl Drop for CrossUacSecurity {
    fn drop(&mut self) {
        if !self.sd.0.is_null() {
            unsafe {
                let _ = LocalFree(Some(HLOCAL(self.sd.0)));
            }
            self.sd = PSECURITY_DESCRIPTOR::default();
        }
    }
}

/// Helper to execute a Win32 named-object creation closure with graceful Cross-UAC
/// `SECURITY_ATTRIBUTES` fallback: Low-IL+DACL -> DACL-only -> default (None).
fn with_cross_uac_sa<T, F>(mut create_fn: F) -> windows::core::Result<T>
where
    F: FnMut(Option<*const SECURITY_ATTRIBUTES>) -> windows::core::Result<T>,
{
    if let Some(sa) = CrossUacSecurity::permissive_with_low_il() {
        if let Ok(val) = create_fn(Some(sa.as_ptr())) {
            return Ok(val);
        }
    }
    if let Some(sa) = CrossUacSecurity::permissive_dacl_only() {
        if let Ok(val) = create_fn(Some(sa.as_ptr())) {
            return Ok(val);
        }
    }
    create_fn(None)
}

/// Read a `REG_DWORD` value from `HKCU\Software\Leading Edge\Spout\<value_name>`.
pub fn read_spout_registry_dword(value_name: &str) -> Option<u32> {
    let subkey = CString::new(SPOUT_REGISTRY_SUBKEY).ok()?;
    let val_name = CString::new(value_name).ok()?;
    let mut hkey = HKEY::default();
    let status = unsafe {
        RegOpenKeyExA(
            HKEY_CURRENT_USER,
            PCSTR::from_raw(subkey.as_ptr() as *const u8),
            Some(0),
            KEY_READ,
            &mut hkey,
        )
    };
    if status.is_err() {
        return None;
    }

    let mut data: u32 = 0;
    let mut data_len: u32 = size_of::<u32>() as u32;
    let mut value_type = REG_VALUE_TYPE::default();
    let q_status = unsafe {
        RegQueryValueExA(
            hkey,
            PCSTR::from_raw(val_name.as_ptr() as *const u8),
            None,
            Some(&mut value_type),
            Some(&mut data as *mut u32 as *mut u8),
            Some(&mut data_len),
        )
    };
    unsafe {
        let _ = RegCloseKey(hkey);
    }

    if q_status.is_ok() && value_type == REG_DWORD {
        Some(data)
    } else {
        None
    }
}

/// Read `HKCU\Software\Leading Edge\Spout\MaxSenders` (official default = 64).
pub fn read_max_senders() -> usize {
    read_spout_registry_dword("MaxSenders")
        .map(|v| (v as usize).clamp(10, 256))
        .unwrap_or(DEFAULT_MAX_SENDERS)
}

/// Read `HKCU\Software\Leading Edge\Spout\Framecount`.
/// Returns `None` if absent, `Some(false)` if 0, `Some(true)` if 1.
pub fn read_registry_framecount_enabled() -> Option<bool> {
    read_spout_registry_dword("Framecount").map(|v| v == 1)
}

/// Check whether the current process is elevated (running as Administrator).
pub fn is_process_elevated() -> bool {
    use windows::Win32::Security::{
        GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY,
    };
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    unsafe {
        let mut token = HANDLE::default();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).is_err() {
            return false;
        }
        let mut elevation = TOKEN_ELEVATION::default();
        let mut ret_len = 0u32;
        let ok = GetTokenInformation(
            token,
            TokenElevation,
            Some(&mut elevation as *mut _ as *mut c_void),
            size_of::<TOKEN_ELEVATION>() as u32,
            &mut ret_len,
        )
        .is_ok();
        let _ = CloseHandle(token);
        ok && elevation.TokenIsElevated != 0
    }
}

/// Rust mirror of `SpoutSharedMemory` (`SpoutSharedMemory.cpp`).
pub struct SpoutSharedMemory {
    name: String,
    h_map: HANDLE,
    view: MEMORY_MAPPED_VIEW_ADDRESS,
    h_mutex: Option<HANDLE>,
    size: usize,
    read_only: bool,
}

// Win32 file-mapping & mutex handles are safe to move/sync behind external synchronization.
unsafe impl Send for SpoutSharedMemory {}

/// Verify via multi-segment `VirtualQuery` walk that the mapped view backs the entire
/// `[base, base + required_size)` range with committed `MEM_MAPPED` pages belonging to the same
/// allocation and satisfying the required read/write page protection.
fn verify_mapped_view_range(
    view: MEMORY_MAPPED_VIEW_ADDRESS,
    required_size: usize,
    require_writable: bool,
) -> bool {
    if view.Value.is_null() || required_size == 0 {
        return false;
    }
    let base = view.Value as usize;
    let Some(end) = base.checked_add(required_size) else {
        return false;
    };

    let mut cursor = base;
    while cursor < end {
        let mut mbi = MEMORY_BASIC_INFORMATION::default();
        let queried = unsafe {
            VirtualQuery(
                Some(cursor as *const c_void),
                &mut mbi,
                size_of::<MEMORY_BASIC_INFORMATION>(),
            )
        };
        if queried == 0 || mbi.RegionSize == 0 {
            return false;
        }
        if mbi.AllocationBase as usize != base {
            return false;
        }
        if mbi.State != MEM_COMMIT || mbi.Type != MEM_MAPPED {
            return false;
        }
        let prot = mbi.Protect.0;
        if (prot & PAGE_GUARD.0) != 0 {
            return false;
        }
        let base_prot = prot & 0xFF;
        let access_ok = if require_writable {
            base_prot == PAGE_READWRITE.0 || base_prot == PAGE_EXECUTE_READWRITE.0
        } else {
            base_prot == PAGE_READONLY.0
                || base_prot == PAGE_READWRITE.0
                || base_prot == PAGE_WRITECOPY.0
                || base_prot == PAGE_EXECUTE_READ.0
                || base_prot == PAGE_EXECUTE_READWRITE.0
                || base_prot == PAGE_EXECUTE_WRITECOPY.0
        };
        if !access_ok {
            return false;
        }
        let seg_base = mbi.BaseAddress as usize;
        let Some(seg_end) = seg_base.checked_add(mbi.RegionSize) else {
            return false;
        };
        if seg_end <= cursor {
            return false;
        }
        cursor = seg_end;
    }
    true
}

impl SpoutSharedMemory {
    /// Create or attach to a read/write named shared-memory segment and `<name>_mutex`.
    pub fn create(name: &str, size: usize) -> Result<(Self, bool)> {
        if name.is_empty() || size == 0 {
            bail!("SpoutSharedMemory::create requires non-empty name and non-zero size");
        }
        let c_name = CString::new(name).context("shared memory name contains NUL byte")?;
        let mut already_exists = false;
        let h_map = with_cross_uac_sa(|sa| unsafe {
            let handle = CreateFileMappingA(
                windows::Win32::Foundation::INVALID_HANDLE_VALUE,
                sa,
                PAGE_READWRITE,
                0,
                size as u32,
                PCSTR::from_raw(c_name.as_ptr() as *const u8),
            )?;
            already_exists = GetLastError() == ERROR_ALREADY_EXISTS;
            Ok(handle)
        })
        .with_context(|| format!("CreateFileMappingA({name}) failed"))?;

        let view = unsafe { MapViewOfFile(h_map, FILE_MAP_ALL_ACCESS, 0, 0, 0) };
        if view.Value.is_null() {
            unsafe {
                let _ = CloseHandle(h_map);
            }
            bail!("MapViewOfFile({name}) returned null");
        }
        if !verify_mapped_view_range(view, size, true) {
            unsafe {
                let _ = UnmapViewOfFile(view);
                let _ = CloseHandle(h_map);
            }
            bail!(
                "Mapped view for shared memory '{name}' failed range/protection validation for {size} bytes"
            );
        }

        let mutex_name = CString::new(format!("{name}_mutex"))
            .context("mutex name contains NUL byte")?;
        let h_mutex = match with_cross_uac_sa(|sa| unsafe {
            CreateMutexA(
                sa,
                false,
                PCSTR::from_raw(mutex_name.as_ptr() as *const u8),
            )
        }) {
            Ok(m) => Some(m),
            Err(err) => {
                unsafe {
                    let _ = UnmapViewOfFile(view);
                    let _ = CloseHandle(h_map);
                }
                return Err(err).with_context(|| format!("CreateMutexA({name}_mutex) failed"));
            }
        };

        Ok((
            Self {
                name: name.to_string(),
                h_map,
                view,
                h_mutex,
                size,
                read_only: false,
            },
            already_exists,
        ))
    }

    /// Open an existing shared-memory segment for read-only inspection (works even across
    /// UAC boundaries if the remote process created a default-DACL mapping).
    pub fn open_read_only(name: &str, expected_size: usize) -> Option<Self> {
        let c_name = CString::new(name).ok()?;
        let (h_map, access) = unsafe {
            match OpenFileMappingA(
                FILE_MAP_ALL_ACCESS.0,
                false,
                PCSTR::from_raw(c_name.as_ptr() as *const u8),
            ) {
                Ok(h) => (h, FILE_MAP_ALL_ACCESS),
                Err(_) => {
                    let h = OpenFileMappingA(
                        FILE_MAP_READ.0,
                        false,
                        PCSTR::from_raw(c_name.as_ptr() as *const u8),
                    )
                    .ok()?;
                    (h, FILE_MAP_READ)
                }
            }
        };

        let view = unsafe { MapViewOfFile(h_map, access, 0, 0, 0) };
        if view.Value.is_null() {
            unsafe {
                let _ = CloseHandle(h_map);
            }
            return None;
        }
        if !verify_mapped_view_range(view, expected_size, access == FILE_MAP_ALL_ACCESS) {
            unsafe {
                let _ = UnmapViewOfFile(view);
                let _ = CloseHandle(h_map);
            }
            return None;
        }

        let mutex_wide = to_wide_null(&format!("{name}_mutex"));
        let mutex_name = CString::new(format!("{name}_mutex")).ok()?;
        let h_mutex = unsafe {
            OpenMutexW(
                WIN32_SYNCHRONIZE,
                false,
                PCWSTR::from_raw(mutex_wide.as_ptr()),
            )
            .ok()
            .or_else(|| {
                with_cross_uac_sa(|sa| {
                    CreateMutexA(
                        sa,
                        false,
                        PCSTR::from_raw(mutex_name.as_ptr() as *const u8),
                    )
                })
                .ok()
            })
        };

        Some(Self {
            name: name.to_string(),
            h_map,
            view,
            h_mutex,
            size: expected_size,
            read_only: access == FILE_MAP_READ,
        })
    }

    /// Acquire `<name>_mutex` (67ms timeout) and invoke `f` with a read slice.
    pub fn with_read_lock<R>(&self, f: impl FnOnce(&[u8]) -> R) -> Option<R> {
        let _guard = self.lock_mutex()?;
        let slice = unsafe { std::slice::from_raw_parts(self.view.Value as *const u8, self.size) };
        Some(f(slice))
    }

    /// Acquire `<name>_mutex` (67ms timeout) and invoke `f` with a mutable slice.
    pub fn with_write_lock<R>(&mut self, f: impl FnOnce(&mut [u8]) -> R) -> Option<R> {
        if self.read_only {
            return None;
        }
        let _guard = self.lock_mutex()?;
        let slice =
            unsafe { std::slice::from_raw_parts_mut(self.view.Value as *mut u8, self.size) };
        Some(f(slice))
    }

    fn lock_mutex(&self) -> Option<MutexGuard> {
        let Some(h_mutex) = self.h_mutex else {
            return Some(MutexGuard { handle: None });
        };
        let wait = unsafe { WaitForSingleObject(h_mutex, SPOUT_MUTEX_WAIT_MS) };
        if wait == WAIT_OBJECT_0 || wait == WAIT_ABANDONED {
            Some(MutexGuard {
                handle: Some(h_mutex),
            })
        } else {
            tracing::warn!(map = %self.name, wait = wait.0, "SpoutSharedMemory lock timed out");
            None
        }
    }
}

impl Drop for SpoutSharedMemory {
    fn drop(&mut self) {
        unsafe {
            if !self.view.Value.is_null() {
                let _ = UnmapViewOfFile(self.view);
                self.view = MEMORY_MAPPED_VIEW_ADDRESS::default();
            }
            if !self.h_map.is_invalid() && !self.h_map.0.is_null() {
                let _ = CloseHandle(self.h_map);
                self.h_map = HANDLE::default();
            }
            if let Some(m) = self.h_mutex.take() {
                let _ = CloseHandle(m);
            }
        }
    }
}

struct MutexGuard {
    handle: Option<HANDLE>,
}

impl Drop for MutexGuard {
    fn drop(&mut self) {
        if let Some(h) = self.handle {
            unsafe {
                let _ = ReleaseMutex(h);
            }
        }
    }
}

/// Parse the fixed 256-byte slot list from `SpoutSenderNames` shared memory.
pub fn read_sender_set_from_buffer(buf: &[u8], max_senders: usize) -> BTreeSet<String> {
    let mut set = BTreeSet::new();
    let slots = max_senders.min(buf.len() / SPOUT_MAX_SENDER_NAME_LEN);
    for i in 0..slots {
        let start = i * SPOUT_MAX_SENDER_NAME_LEN;
        let slot = &buf[start..start + SPOUT_MAX_SENDER_NAME_LEN];
        if slot[0] == 0 {
            break;
        }
        let end = slot.iter().position(|&b| b == 0).unwrap_or(slot.len());
        let name = String::from_utf8_lossy(&slot[..end]).to_string();
        if !name.is_empty() {
            set.insert(name);
        }
    }
    set
}

/// Write a sorted sender set into the fixed 256-byte slot buffer with trailing NUL sentinel.
pub fn write_sender_set_to_buffer(names: &BTreeSet<String>, buf: &mut [u8], max_senders: usize) {
    let slots = max_senders.min(buf.len() / SPOUT_MAX_SENDER_NAME_LEN);
    let mut idx = 0usize;
    for name in names {
        if idx >= slots {
            break;
        }
        let start = idx * SPOUT_MAX_SENDER_NAME_LEN;
        let slot = &mut buf[start..start + SPOUT_MAX_SENDER_NAME_LEN];
        slot.fill(0);
        let bytes = name.as_bytes();
        let copy_len = bytes.len().min(SPOUT_MAX_SENDER_NAME_LEN - 1);
        slot[..copy_len].copy_from_slice(&bytes[..copy_len]);
        idx += 1;
    }
    if idx < slots {
        buf[idx * SPOUT_MAX_SENDER_NAME_LEN] = 0;
    }
}

/// Check whether `<sender_name>` shared memory map currently exists in the OS.
pub fn has_shared_info(sender_name: &str) -> bool {
    SpoutSharedMemory::open_read_only(sender_name, size_of::<SharedTextureInfo>()).is_some()
}

/// Read `SharedTextureInfo` for an active sender name.
pub fn get_shared_info(sender_name: &str) -> Option<SharedTextureInfo> {
    let mem = SpoutSharedMemory::open_read_only(sender_name, size_of::<SharedTextureInfo>())?;
    mem.with_read_lock(|buf| unsafe {
        let mut info = SharedTextureInfo::default();
        ptr::copy_nonoverlapping(
            buf.as_ptr(),
            &mut info as *mut SharedTextureInfo as *mut u8,
            size_of::<SharedTextureInfo>(),
        );
        info
    })
}

/// Read `ActiveSenderName` from shared memory.
pub fn get_active_sender_name() -> Option<String> {
    let mem = SpoutSharedMemory::open_read_only(SPOUT_ACTIVE_SENDER_MAP, SPOUT_MAX_SENDER_NAME_LEN)?;
    let name = mem.with_read_lock(|buf| {
        let nul = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
        String::from_utf8_lossy(&buf[..nul]).to_string()
    })?;
    if name.is_empty() {
        None
    } else {
        Some(name)
    }
}

/// Set `ActiveSenderName` in shared memory (256-byte map).
pub fn set_active_sender_name(sender_name: &str) -> Result<()> {
    if sender_name.is_empty() || sender_name.len() >= SPOUT_MAX_SENDER_NAME_LEN {
        bail!("Invalid active sender name length: {}", sender_name.len());
    }
    let (mut mem, _) = SpoutSharedMemory::create(SPOUT_ACTIVE_SENDER_MAP, SPOUT_MAX_SENDER_NAME_LEN)?;
    mem.with_write_lock(|buf| {
        buf.fill(0);
        let bytes = sender_name.as_bytes();
        buf[..bytes.len()].copy_from_slice(bytes);
    })
    .context("Failed to lock ActiveSenderName shared memory")?;
    // Keep the ActiveSenderName mapping alive only while owned? Note: SpoutSenderNames keeps
    // `m_activeSender` open on the sender object so the kernel doesn't destroy the section if no
    // receiver has it open yet! Callers that want persistence should hold the returned handle or
    // use `SpoutSenderNamesRegistry`.
    Ok(())
}

/// Global Spout2 sender registry helper holding persistent `SpoutSenderNames` and
/// `ActiveSenderName` mapping handles (matching `spoutSenderNames` in `SpoutSenderNames.cpp`).
pub struct SpoutSenderNamesRegistry {
    max_senders: usize,
    sender_names_map: SpoutSharedMemory,
    active_sender_map: Option<SpoutSharedMemory>,
}

impl SpoutSenderNamesRegistry {
    pub fn open_or_create() -> Result<Self> {
        let max_senders = read_max_senders();
        let byte_size = max_senders * SPOUT_MAX_SENDER_NAME_LEN;
        let (sender_names_map, _) = SpoutSharedMemory::create(SPOUT_SENDER_NAMES_MAP, byte_size)?;
        Ok(Self {
            max_senders,
            sender_names_map,
            active_sender_map: None,
        })
    }

    pub fn max_senders(&self) -> usize {
        self.max_senders
    }

    /// Clean up orphaned sender names whose `<SenderName>` shared memory no longer exists.
    pub fn clean_orphaned_senders(&mut self) -> Vec<String> {
        let max = self.max_senders;
        let mut removed = Vec::new();
        let _ = self.sender_names_map.with_write_lock(|buf| {
            let mut names = read_sender_set_from_buffer(buf, max);
            let before = names.len();
            names.retain(|name| {
                let alive = has_shared_info(name);
                if !alive {
                    removed.push(name.clone());
                }
                alive
            });
            if names.len() != before {
                write_sender_set_to_buffer(&names, buf, max);
            }
        });
        removed
    }

    /// Enumerate currently live Spout2 senders registered in `SpoutSenderNames`.
    pub fn list_senders(&self) -> Vec<String> {
        let max = self.max_senders;
        self.sender_names_map
            .with_read_lock(|buf| {
                read_sender_set_from_buffer(buf, max)
                    .into_iter()
                    .filter(|name| has_shared_info(name))
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Register a sender name (cleaning orphaned duplicates first; if a live duplicate exists
    /// and `increment_on_collision` is true, appends `_1`, `_2`, ... matching Spout2.007).
    pub fn register_sender(
        &mut self,
        desired_name: &str,
        increment_on_collision: bool,
    ) -> Result<String> {
        let base = sanitize_sender_name(desired_name, "Canto - Stage");
        let max = self.max_senders;
        let registered = self
            .sender_names_map
            .with_write_lock(|buf| {
                let mut names = read_sender_set_from_buffer(buf, max);
                // Always prune dead/orphaned names before checking collisions or capacity
                names.retain(|existing| has_shared_info(existing));

                let mut final_name = base.clone();
                if names.contains(&final_name) && increment_on_collision {
                    let mut suffix = 1u32;
                    loop {
                        let candidate = format!("{base}_{suffix}");
                        if !names.contains(&candidate) {
                            final_name = candidate;
                            break;
                        }
                        suffix += 1;
                    }
                }

                if names.len() < max {
                    names.insert(final_name.clone());
                    write_sender_set_to_buffer(&names, buf, max);
                } else {
                    tracing::warn!(
                        max_senders = max,
                        sender = %final_name,
                        "SpoutSenderNames reached max_senders capacity"
                    );
                }
                final_name
            })
            .context("Failed to acquire SpoutSenderNames lock during register_sender")?;

        self.set_active_sender(&registered)?;
        Ok(registered)
    }

    /// Unregister a sender name and update `ActiveSenderName` if needed.
    pub fn release_sender(&mut self, sender_name: &str) {
        let max = self.max_senders;
        let mut next_active: Option<String> = None;
        let _ = self.sender_names_map.with_write_lock(|buf| {
            let mut names = read_sender_set_from_buffer(buf, max);
            if names.remove(sender_name) {
                write_sender_set_to_buffer(&names, buf, max);
                if !names.is_empty() {
                    let cur_active = get_active_sender_name();
                    if cur_active.as_deref() == Some(sender_name) || names.len() == 1 {
                        next_active = names.iter().next().cloned();
                    }
                }
            }
        });
        if let Some(next) = next_active {
            let _ = self.set_active_sender(&next);
        }
    }

    fn set_active_sender(&mut self, sender_name: &str) -> Result<()> {
        if self.active_sender_map.is_none() {
            let (mem, _) =
                SpoutSharedMemory::create(SPOUT_ACTIVE_SENDER_MAP, SPOUT_MAX_SENDER_NAME_LEN)?;
            self.active_sender_map = Some(mem);
        }
        if let Some(mem) = self.active_sender_map.as_mut() {
            mem.with_write_lock(|buf| {
                buf.fill(0);
                let bytes = sender_name.as_bytes();
                let copy_len = bytes.len().min(SPOUT_MAX_SENDER_NAME_LEN - 1);
                buf[..copy_len].copy_from_slice(&bytes[..copy_len]);
            })
            .context("Failed to lock ActiveSenderName")?;
        }
        Ok(())
    }
}

/// Registry-aware Spout2.007 frame counter & named texture access mutex (`SpoutFrameCount.cpp`).
pub struct SpoutFrameSync {
    access_mutex: Option<HANDLE>,
    count_semaphore: Option<HANDLE>,
    frame_count_enabled: bool,
    sender_frame_count: i32,
    receiver_last_frame_count: i32,
}

unsafe impl Send for SpoutFrameSync {}

impl SpoutFrameSync {
    /// Initialize `<SenderName>_SpoutAccessMutex` and (only if enabled by `policy`)
    /// `<SenderName>_Count_Semaphore` with `initial = 1, max = i32::MAX`.
    pub fn new(sender_name: &str, policy: FrameCountPolicy) -> Result<Self> {
        let mutex_name = CString::new(format!("{sender_name}_SpoutAccessMutex"))
            .context("access mutex name contains NUL")?;
        let access_mutex = with_cross_uac_sa(|sa| unsafe {
            CreateMutexA(
                sa,
                false,
                PCSTR::from_raw(mutex_name.as_ptr() as *const u8),
            )
        })
        .with_context(|| format!("CreateMutexA({sender_name}_SpoutAccessMutex) failed"))?;

        let frame_count_enabled = match policy {
            FrameCountPolicy::FromRegistry => read_registry_framecount_enabled() == Some(true),
            FrameCountPolicy::ForceEnabled => true,
            FrameCountPolicy::ForceDisabled => false,
        };

        // IMPORTANT (matching SpoutFrameCount.cpp):
        // Never create a dormant `_Count_Semaphore` with initial=1 when frame counting is disabled!
        // Otherwise a receiver with frame counting enabled would read `1` twice and freeze on frame 1.
        let count_semaphore = if frame_count_enabled {
            let sem_name = CString::new(format!("{sender_name}_Count_Semaphore"))
                .context("semaphore name contains NUL")?;
            let sem = with_cross_uac_sa(|sa| unsafe {
                CreateSemaphoreA(
                    sa,
                    1,
                    i32::MAX,
                    PCSTR::from_raw(sem_name.as_ptr() as *const u8),
                )
            })
            .with_context(|| format!("CreateSemaphoreA({sender_name}_Count_Semaphore) failed"))?;
            Some(sem)
        } else {
            None
        };

        Ok(Self {
            access_mutex: Some(access_mutex),
            count_semaphore,
            frame_count_enabled,
            sender_frame_count: 0,
            receiver_last_frame_count: 0,
        })
    }

    /// Open sync objects on the receiver side (non-blocking if missing).
    pub fn open_for_receiver(sender_name: &str, policy: FrameCountPolicy) -> Self {
        let mutex_wide = to_wide_null(&format!("{sender_name}_SpoutAccessMutex"));
        let access_mutex = unsafe {
            OpenMutexW(
                MUTEX_ALL_ACCESS,
                false,
                PCWSTR::from_raw(mutex_wide.as_ptr()),
            )
            .ok()
            .or_else(|| {
                OpenMutexW(
                    WIN32_SYNCHRONIZE,
                    false,
                    PCWSTR::from_raw(mutex_wide.as_ptr()),
                )
                .ok()
            })
        };

        let frame_count_enabled = match policy {
            FrameCountPolicy::FromRegistry => read_registry_framecount_enabled() == Some(true),
            FrameCountPolicy::ForceEnabled => true,
            FrameCountPolicy::ForceDisabled => false,
        };

        let count_semaphore = if frame_count_enabled {
            let sem_wide = to_wide_null(&format!("{sender_name}_Count_Semaphore"));
            unsafe {
                OpenSemaphoreW(
                    SEMAPHORE_ALL_ACCESS,
                    false,
                    PCWSTR::from_raw(sem_wide.as_ptr()),
                )
                .ok()
            }
        } else {
            None
        };

        Self {
            access_mutex,
            count_semaphore,
            frame_count_enabled,
            sender_frame_count: 0,
            receiver_last_frame_count: 0,
        }
    }

    pub fn is_frame_count_enabled(&self) -> bool {
        self.frame_count_enabled && self.count_semaphore.is_some()
    }

    pub fn sender_frame_count(&self) -> i32 {
        self.sender_frame_count
    }

    /// Acquire `<SenderName>_SpoutAccessMutex` with an explicit timeout in milliseconds.
    pub fn lock_texture_timeout(&self, timeout_ms: u32) -> bool {
        let Some(h) = self.access_mutex else {
            return true;
        };
        let wait = unsafe { WaitForSingleObject(h, timeout_ms) };
        wait == WAIT_OBJECT_0 || wait == WAIT_ABANDONED
    }

    /// Acquire `<SenderName>_SpoutAccessMutex` (67ms default Spout2 timeout).
    pub fn lock_texture(&self) -> bool {
        self.lock_texture_timeout(SPOUT_MUTEX_WAIT_MS)
    }

    /// Release `<SenderName>_SpoutAccessMutex`.
    pub fn unlock_texture(&self) {
        if let Some(h) = self.access_mutex {
            unsafe {
                let _ = ReleaseMutex(h);
            }
        }
    }

    /// Sender-side: increment `<SenderName>_Count_Semaphore` by net +1 using the exact
    /// official Spout2 `WaitForSingleObject(0) -> ReleaseSemaphore(2)` sequence.
    ///
    /// MUST be called while holding `lock_texture()`.
    pub fn signal_new_frame(&mut self) {
        if !self.frame_count_enabled {
            return;
        }
        let Some(h_sem) = self.count_semaphore else {
            return;
        };
        let wait = unsafe { WaitForSingleObject(h_sem, 0) };
        if wait == WAIT_OBJECT_0 {
            let release_delta = if self.sender_frame_count < i32::MAX - 1024 {
                2
            } else {
                1
            };
            let ok = unsafe { ReleaseSemaphore(h_sem, release_delta, None) };
            if ok.is_ok() {
                self.sender_frame_count = self.sender_frame_count.saturating_add(1);
            }
        } else if wait != WAIT_TIMEOUT {
            tracing::warn!(wait = wait.0, "SpoutFrameSync::signal_new_frame wait error");
        }
    }

    /// Receiver-side: check if the sender produced a new frame (`SpoutFrameCount::GetNewFrame`).
    ///
    /// MUST be called while holding `lock_texture()`.
    pub fn check_new_frame(&mut self) -> bool {
        if !self.frame_count_enabled {
            return true;
        }
        let Some(h_sem) = self.count_semaphore else {
            return true;
        };
        let mut prev_count: i32 = 0;
        let wait = unsafe { WaitForSingleObject(h_sem, 0) };
        if wait == WAIT_OBJECT_0 {
            let ok = unsafe { ReleaseSemaphore(h_sem, 1, Some(&mut prev_count)) };
            if ok.is_err() {
                return true;
            }
        } else {
            return true;
        }

        if prev_count == 0 {
            return true;
        }
        if prev_count == self.receiver_last_frame_count {
            return false;
        }
        self.receiver_last_frame_count = prev_count;
        true
    }
}

impl Drop for SpoutFrameSync {
    fn drop(&mut self) {
        unsafe {
            if let Some(h) = self.count_semaphore.take() {
                let _ = CloseHandle(h);
            }
            if let Some(h) = self.access_mutex.take() {
                let _ = CloseHandle(h);
            }
        }
    }
}

/// Outcome of polling a flushed `D3D11_QUERY_EVENT` via `D3D11_ASYNC_GETDATA_DONOTFLUSH`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GpuFenceWaitResult {
    /// GPU hardware confirmed the flushed command batch completed (`hr == S_OK && done != 0`).
    Completed,
    /// Soft deadline elapsed without completion (e.g. severe transient GPU queue stall).
    TimedOut,
    /// D3D11 returned an error (`DXGI_ERROR_DEVICE_REMOVED` / `DXGI_ERROR_DEVICE_RESET` / fatal HR).
    DeviceLost,
}

const GPU_FENCE_SOFT_TIMEOUT_MS: u64 = 200;
const DXGI_ERROR_DEVICE_REMOVED_U32: u32 = 0x887A_0005;
const DXGI_ERROR_DEVICE_RESET_U32: u32 = 0x887A_0007;

fn monotonic_process_ms() -> u64 {
    static EPOCH: OnceLock<Instant> = OnceLock::new();
    EPOCH.get_or_init(Instant::now).elapsed().as_millis() as u64
}

/// Wait for a previously `End()` + `Flush()`ed `D3D11_QUERY_EVENT` using `D3D11_ASYNC_GETDATA_DONOTFLUSH`
/// so polling never triggers redundant kernel driver flushes. Safe to call outside `SharedGpuPipeline::lock`
/// because `ID3D10Multithread::SetMultithreadProtected(true)` is enabled and `GetData` touches no pipeline state.
///
/// Uses 3-tier adaptive backoff (`spin_loop` -> `yield_now` -> `sleep(1ms)`) to stay sub-microsecond
/// on lightly loaded GPUs while avoiding CPU burn when a 3D game queues multiple milliseconds of GPU work.
/// Distinguishes normal completion, soft timeout (`200ms`), and fatal `DeviceLost` / TDR errors.
pub fn wait_gpu_event_query_status(
    context: &ID3D11DeviceContext,
    query: &ID3D11Query,
) -> GpuFenceWaitResult {
    static LAST_WARN_MS: AtomicU64 = AtomicU64::new(0);

    let start = Instant::now();
    let deadline = start + Duration::from_millis(GPU_FENCE_SOFT_TIMEOUT_MS);
    let mut done: u32 = 0;
    let mut spins: u32 = 0;
    loop {
        let hr = unsafe {
            (Interface::vtable(context).GetData)(
                context.as_raw(),
                query.as_raw(),
                &mut done as *mut u32 as *mut c_void,
                size_of::<u32>() as u32,
                D3D11_ASYNC_GETDATA_DONOTFLUSH.0 as u32,
            )
        };
        if hr == S_OK && done != 0 {
            return GpuFenceWaitResult::Completed;
        }
        if hr.is_err() {
            let hr_u32 = hr.0 as u32;
            let now_ms = monotonic_process_ms();
            let prev = LAST_WARN_MS.load(Ordering::Relaxed);
            if now_ms.saturating_sub(prev) >= 2000
                && LAST_WARN_MS
                    .compare_exchange(prev, now_ms, Ordering::Relaxed, Ordering::Relaxed)
                    .is_ok()
            {
                let is_tdr = hr_u32 == DXGI_ERROR_DEVICE_REMOVED_U32
                    || hr_u32 == DXGI_ERROR_DEVICE_RESET_U32;
                tracing::error!(
                    hr = format!("0x{hr_u32:08X}"),
                    is_tdr,
                    waited_ms = start.elapsed().as_millis() as u64,
                    "Spout2 D3D11 GPU event query returned device/fatal error; skipping frame signal"
                );
            }
            return GpuFenceWaitResult::DeviceLost;
        }
        if Instant::now() >= deadline {
            let now_ms = monotonic_process_ms();
            let prev = LAST_WARN_MS.load(Ordering::Relaxed);
            if now_ms.saturating_sub(prev) >= 2000
                && LAST_WARN_MS
                    .compare_exchange(prev, now_ms, Ordering::Relaxed, Ordering::Relaxed)
                    .is_ok()
            {
                tracing::warn!(
                    waited_ms = start.elapsed().as_millis() as u64,
                    timeout_ms = GPU_FENCE_SOFT_TIMEOUT_MS,
                    "Spout2 GPU event query reached soft timeout; skipping frame signal"
                );
            }
            return GpuFenceWaitResult::TimedOut;
        }
        spins = spins.saturating_add(1);
        if spins < 16 {
            std::hint::spin_loop();
        } else if spins < 64 {
            std::thread::yield_now();
        } else {
            std::thread::sleep(Duration::from_millis(1));
        }
    }
}

/// Convenience boolean wrapper around [`wait_gpu_event_query_status`].
/// Returns `true` strictly when the GPU confirmed event completion (`GpuFenceWaitResult::Completed`).
pub fn wait_gpu_event_query(context: &ID3D11DeviceContext, query: &ID3D11Query) -> bool {
    wait_gpu_event_query_status(context, query) == GpuFenceWaitResult::Completed
}

/// Create a reusable `D3D11_QUERY_EVENT` fence (zero per-frame allocations).
pub fn create_gpu_event_query(device: &ID3D11Device) -> Option<ID3D11Query> {
    let mut q: Option<ID3D11Query> = None;
    let qdesc = D3D11_QUERY_DESC {
        Query: D3D11_QUERY_EVENT,
        MiscFlags: 0,
    };
    let _ = unsafe { device.CreateQuery(&qdesc, Some(&mut q)) };
    q
}

/// RAII token representing a GPU write submitted to a `SpoutSender`'s shared texture whose
/// `D3D11_QUERY_EVENT` completion wait happens **outside** `SharedGpuPipeline::lock`.
pub struct PendingSpoutCommit<'a> {
    sender: &'a mut SpoutSender,
    signal_on_finish: bool,
    finished: bool,
}

impl PendingSpoutCommit<'_> {
    /// Wait for GPU completion (using `DONOTFLUSH`), returning the full `GpuFenceWaitResult`
    /// so callers can distinguish `TimedOut` from fatal `DeviceLost` (TDR) while always
    /// unlocking `SpoutAccessMutex`.
    pub fn finish_status(mut self) -> GpuFenceWaitResult {
        let status = self.sender.wait_flush_query_status_donotflush();
        if status == GpuFenceWaitResult::Completed && self.signal_on_finish {
            self.sender.frame_sync.signal_new_frame();
        }
        self.sender.frame_sync.unlock_texture();
        self.finished = true;
        status
    }

    /// Wait for GPU completion (using `DONOTFLUSH`), conditionally signal Spout2 FrameCount ONLY
    /// when the GPU fence confirmed completion, and unlock `SpoutAccessMutex`.
    pub fn finish(self) -> bool {
        self.finish_status() == GpuFenceWaitResult::Completed
    }
}

impl Drop for PendingSpoutCommit<'_> {
    fn drop(&mut self) {
        if !self.finished {
            self.sender.frame_sync.unlock_texture();
        }
    }
}

/// Active Spout2.007.018 DX11 Sender owning a shared `ID3D11Texture2D`, cached RTV for
/// direct-to-shared GPU shader output (zero intermediate `output_tex` copy), cached
/// `D3D11_QUERY_EVENT` for tear-free cross-device handoff, shared-memory metadata map,
/// registry entry, named access mutex, and optional frame-count semaphore.
pub struct SpoutSender {
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    registry: SpoutSenderNamesRegistry,
    sender_name: String,
    width: u32,
    height: u32,
    format: DXGI_FORMAT,
    shared_texture: ID3D11Texture2D,
    shared_rtv: ID3D11RenderTargetView,
    share_handle: HANDLE,
    flush_query: Option<ID3D11Query>,
    sender_info_map: SpoutSharedMemory,
    frame_sync: SpoutFrameSync,
    mutex_stall_skips: AtomicU64,
    last_stall_warn_ms: AtomicU64,
}

unsafe impl Send for SpoutSender {}

impl SpoutSender {
    pub fn create(
        device: ID3D11Device,
        context: ID3D11DeviceContext,
        desired_name: &str,
        width: u32,
        height: u32,
        framecount_policy: FrameCountPolicy,
    ) -> Result<Self> {
        let (width, height) = sanitize_dimensions(width, height);
        let format = SPOUT_DEFAULT_DXGI_FORMAT;

        let mut registry = SpoutSenderNamesRegistry::open_or_create()?;
        let _ = registry.clean_orphaned_senders();

        // Create DX11 shared texture + cached RTV first so share handle is valid before publishing.
        let (shared_texture, shared_rtv, share_handle) =
            create_shared_dx11_texture(&device, &context, width, height, format)?;

        // Atomically claim a globally unique sender name at the OS kernel file-mapping level,
        // populate its 280B SharedTextureInfo map, and initialize SpoutFrameSync BEFORE
        // registering the name in `SpoutSenderNames`. This ensures:
        // 1. Receivers polling `SpoutSenderNames` never observe a half-initialized sender.
        // 2. Any setup error drops `sender_info_map` & `frame_sync` cleanly with zero registry leak.
        let base = sanitize_sender_name(desired_name, "Canto - Stage");
        let (sender_name, mut sender_info_map) = {
            let mut claimed: Option<(String, SpoutSharedMemory)> = None;
            for suffix in 0u32..=64 {
                let candidate = if suffix == 0 {
                    base.clone()
                } else {
                    format!("{base}_{suffix}")
                };
                let (mem, already_exists) =
                    SpoutSharedMemory::create(&candidate, size_of::<SharedTextureInfo>())?;
                if !already_exists || suffix == 64 {
                    claimed = Some((candidate, mem));
                    break;
                }
                drop(mem);
            }
            claimed.expect("loop always claims a sender name")
        };

        write_sender_info_map(&mut sender_info_map, width, height, share_handle, format)?;
        let frame_sync = SpoutFrameSync::new(&sender_name, framecount_policy)?;
        let flush_query = create_gpu_event_query(&device);

        // Publish into `SpoutSenderNames` ONLY after shared texture, info map, and sync primitives
        // are fully ready (`increment_on_collision = false` because `sender_name` is already unique).
        let registered_name = registry.register_sender(&sender_name, false)?;
        debug_assert_eq!(registered_name, sender_name);

        tracing::info!(
            sender = %sender_name,
            width,
            height,
            share_handle = format!("0x{:08X}", share_handle.0 as usize as u32),
            frame_count_enabled = frame_sync.is_frame_count_enabled(),
            "Spout2.007.018 DX11 sender created"
        );

        Ok(Self {
            device,
            context,
            registry,
            sender_name,
            width,
            height,
            format,
            shared_texture,
            shared_rtv,
            share_handle,
            flush_query,
            sender_info_map,
            frame_sync,
            mutex_stall_skips: AtomicU64::new(0),
            last_stall_warn_ms: AtomicU64::new(0),
        })
    }

    pub fn name(&self) -> &str {
        &self.sender_name
    }

    pub fn dimensions(&self) -> (u32, u32) {
        (self.width, self.height)
    }

    pub fn share_handle_u32(&self) -> u32 {
        self.share_handle.0 as usize as u32
    }

    pub fn shared_texture(&self) -> &ID3D11Texture2D {
        &self.shared_texture
    }

    pub fn shared_rtv(&self) -> &ID3D11RenderTargetView {
        &self.shared_rtv
    }

    pub fn is_frame_count_enabled(&self) -> bool {
        self.frame_sync.is_frame_count_enabled()
    }

    pub fn frame_count(&self) -> i32 {
        self.frame_sync.sender_frame_count()
    }

    fn end_and_flush(&self) {
        unsafe {
            if let Some(q) = &self.flush_query {
                self.context.End(q);
            }
            self.context.Flush();
        }
    }

    fn wait_flush_query_status_donotflush(&self) -> GpuFenceWaitResult {
        if let Some(q) = &self.flush_query {
            wait_gpu_event_query_status(&self.context, q)
        } else {
            GpuFenceWaitResult::Completed
        }
    }

    fn wait_flush_query_donotflush(&self) -> bool {
        self.wait_flush_query_status_donotflush() == GpuFenceWaitResult::Completed
    }

    /// Number of times this channel skipped a live frame due to a stalled external receiver
    /// holding `SpoutAccessMutex` past the short fault-isolation timeout.
    pub fn mutex_stall_skips(&self) -> u64 {
        self.mutex_stall_skips.load(Ordering::Relaxed)
    }

    /// Acquire `<SenderName>_SpoutAccessMutex` with an explicit timeout BEFORE entering
    /// `SharedGpuPipeline::lock`. On timeout, this channel skips the current frame as a
    /// single-channel fault-isolation safeguard so stalled external receivers never stall
    /// sibling Spout channels or `SharedGpuPipeline::lock`.
    pub fn try_lock_mutex_timeout(&self, timeout_ms: u32) -> bool {
        if self.frame_sync.lock_texture_timeout(timeout_ms) {
            return true;
        }
        let skips = self.mutex_stall_skips.fetch_add(1, Ordering::Relaxed) + 1;
        let now_ms = monotonic_process_ms();
        let prev = self.last_stall_warn_ms.load(Ordering::Relaxed);
        if (prev == 0 || now_ms.saturating_sub(prev) >= 5000)
            && self
                .last_stall_warn_ms
                .compare_exchange(prev, now_ms, Ordering::Relaxed, Ordering::Relaxed)
                .is_ok()
        {
            tracing::warn!(
                sender = %self.sender_name,
                timeout_ms,
                total_skips = skips,
                "External Spout2 receiver held access mutex past timeout; skipping frame on this channel to isolate stall"
            );
        }
        false
    }

    /// Release `<SenderName>_SpoutAccessMutex` without signaling a new frame.
    pub fn unlock_mutex_only(&self) {
        self.frame_sync.unlock_texture();
    }

    /// Resize the shared DX11 texture and update `SharedTextureInfo` assuming the caller has
    /// ALREADY acquired `SpoutAccessMutex` outside `SharedGpuPipeline::lock`.
    /// Returns a `PendingSpoutCommit` whose `finish()` waits for the initial clear flush and
    /// unlocks `SpoutAccessMutex` (without signaling a spurious frame).
    pub fn resize_prelocked(&mut self, width: u32, height: u32) -> Result<PendingSpoutCommit<'_>> {
        let (width, height) = sanitize_dimensions(width, height);
        if width == self.width && height == self.height {
            return Ok(PendingSpoutCommit {
                sender: self,
                signal_on_finish: false,
                finished: false,
            });
        }

        let (new_tex, new_rtv, new_handle) =
            match create_shared_dx11_texture(&self.device, &self.context, width, height, self.format)
            {
                Ok(v) => v,
                Err(err) => {
                    self.frame_sync.unlock_texture();
                    return Err(err);
                }
            };

        self.shared_texture = new_tex;
        self.shared_rtv = new_rtv;
        self.share_handle = new_handle;
        self.width = width;
        self.height = height;
        let write_res = write_sender_info_map(
            &mut self.sender_info_map,
            width,
            height,
            new_handle,
            self.format,
        );
        self.end_and_flush();
        if let Err(err) = write_res {
            let _ = self.wait_flush_query_donotflush();
            self.frame_sync.unlock_texture();
            return Err(err);
        }

        tracing::info!(
            sender = %self.sender_name,
            width,
            height,
            share_handle = format!("0x{:08X}", self.share_handle_u32()),
            "Spout2 sender resized"
        );
        Ok(PendingSpoutCommit {
            sender: self,
            signal_on_finish: false,
            finished: false,
        })
    }

    /// Resize the shared DX11 texture and atomically update `<SenderName>` `SharedTextureInfo`
    /// so connected receivers (Shoost / VTS / OBS) seamlessly adopt the new dimensions.
    pub fn resize(&mut self, width: u32, height: u32) -> Result<()> {
        let (width, height) = sanitize_dimensions(width, height);
        if width == self.width && height == self.height {
            return Ok(());
        }

        if !self.frame_sync.lock_texture() {
            bail!("Timed out acquiring SpoutAccessMutex during resize");
        }
        let commit = self.resize_prelocked(width, height)?;
        let _ = commit.finish();
        Ok(())
    }

    /// Clear the shared texture to pure transparent `(0, 0, 0, 0)` assuming `SpoutAccessMutex`
    /// is ALREADY held by the caller outside `SharedGpuPipeline::lock`.
    pub fn begin_clear_transparent_prelocked(&mut self) -> PendingSpoutCommit<'_> {
        unsafe {
            self.context
                .ClearRenderTargetView(&self.shared_rtv, &[0.0, 0.0, 0.0, 0.0]);
        }
        self.end_and_flush();
        PendingSpoutCommit {
            sender: self,
            signal_on_finish: true,
            finished: false,
        }
    }

    /// Clear the shared texture to pure transparent `(0, 0, 0, 0)` and signal a fresh frame.
    /// Used by zero-WebView2 standby channels (e.g. `Canto - Video` when no video is playing).
    pub fn clear_transparent(&mut self) -> Result<bool> {
        if !self.frame_sync.lock_texture() {
            return Ok(false);
        }
        let commit = self.begin_clear_transparent_prelocked();
        Ok(commit.finish())
    }

    /// Low-level batch lock: resize if needed and lock `SpoutAccessMutex` with an explicit timeout
    /// WITHOUT flushing yet, allowing multi-channel `SpoutHudAtlas` renders to submit all tiles
    /// under ONE shared GPU fence.
    pub fn begin_batch_write_with_timeout(
        &mut self,
        width: u32,
        height: u32,
        timeout_ms: u32,
    ) -> Result<bool> {
        let (width, height) = sanitize_dimensions(width, height);
        if width != self.width || height != self.height {
            self.resize(width, height)?;
        }
        Ok(self.frame_sync.lock_texture_timeout(timeout_ms))
    }

    /// Low-level batch lock using the short live-frame timeout (`SPOUT_BATCH_MUTEX_WAIT_MS`).
    pub fn begin_batch_write(&mut self, width: u32, height: u32) -> Result<bool> {
        self.begin_batch_write_with_timeout(width, height, SPOUT_BATCH_MUTEX_WAIT_MS)
    }

    /// Low-level batch unlock: signal FrameCount (ONLY when `signal_frame` is true) and unlock
    /// `SpoutAccessMutex` AFTER the shared batch `D3D11_QUERY_EVENT` has completed.
    pub fn end_batch_write_after_fence(&mut self, signal_frame: bool) {
        if signal_frame {
            self.frame_sync.signal_new_frame();
        }
        self.frame_sync.unlock_texture();
    }

    /// Record direct-to-shared-RTV rendering + `End(event)` + `Flush()` assuming the caller has
    /// ALREADY resized (if needed) and acquired `SpoutAccessMutex` outside `SharedGpuPipeline::lock`.
    /// On error, `SpoutAccessMutex` is unlocked automatically.
    pub fn begin_render_into_shared_prelocked<F>(
        &mut self,
        render_fn: F,
    ) -> Result<PendingSpoutCommit<'_>>
    where
        F: FnOnce(&ID3D11Texture2D, &ID3D11RenderTargetView) -> Result<()>,
    {
        let res = render_fn(&self.shared_texture, &self.shared_rtv);
        match res {
            Ok(()) => {
                self.end_and_flush();
                Ok(PendingSpoutCommit {
                    sender: self,
                    signal_on_finish: true,
                    finished: false,
                })
            }
            Err(err) => {
                self.frame_sync.unlock_texture();
                Err(err)
            }
        }
    }

    /// Record direct-to-shared-RTV rendering + `End(event)` + `Flush()`, returning a
    /// `PendingSpoutCommit` so the caller can release `SharedGpuPipeline::lock` BEFORE waiting
    /// on the GPU event fence (zero global-lock pipeline stall across concurrent channels!).
    pub fn begin_render_into_shared<F>(
        &mut self,
        width: u32,
        height: u32,
        render_fn: F,
    ) -> Result<Option<PendingSpoutCommit<'_>>>
    where
        F: FnOnce(&ID3D11Texture2D, &ID3D11RenderTargetView) -> Result<()>,
    {
        let (width, height) = sanitize_dimensions(width, height);
        if width != self.width || height != self.height {
            self.resize(width, height)?;
        }
        if !self.frame_sync.lock_texture() {
            return Ok(None);
        }
        self.begin_render_into_shared_prelocked(render_fn).map(Some)
    }

    /// Render directly into `self.shared_texture`'s cached RTV, flush + wait (DONOTFLUSH), and publish.
    pub fn render_into_shared<F>(&mut self, width: u32, height: u32, render_fn: F) -> Result<bool>
    where
        F: FnOnce(&ID3D11Texture2D, &ID3D11RenderTargetView) -> Result<()>,
    {
        match self.begin_render_into_shared(width, height, render_fn)? {
            Some(commit) => Ok(commit.finish()),
            None => Ok(false),
        }
    }

    /// Hardware DMA fast-path: record a full or sub-rect copy directly into `self.shared_texture`
    /// while already holding `SpoutAccessMutex` via `begin_batch_write`.
    pub fn record_copy_subregion_locked(
        &self,
        src: &ID3D11Texture2D,
        src_x: u32,
        src_y: u32,
        width: u32,
        height: u32,
    ) {
        unsafe {
            let mut src_desc = D3D11_TEXTURE2D_DESC::default();
            src.GetDesc(&mut src_desc);
            if src_x == 0 && src_y == 0 && src_desc.Width == width && src_desc.Height == height {
                self.context.CopyResource(&self.shared_texture, src);
            } else {
                let src_box = D3D11_BOX {
                    left: src_x,
                    top: src_y,
                    front: 0,
                    right: (src_x + width).min(src_desc.Width),
                    bottom: (src_y + height).min(src_desc.Height),
                    back: 1,
                };
                self.context.CopySubresourceRegion(
                    &self.shared_texture,
                    0,
                    0,
                    0,
                    0,
                    src,
                    0,
                    Some(&src_box),
                );
            }
        }
    }

    /// Hardware DMA fast-path: copy a full texture or atlas sub-rectangle directly into
    /// `self.shared_texture` without running a Pixel Shader (used for Premultiplied Identity FX).
    pub fn copy_subregion_to_shared(
        &mut self,
        src: &ID3D11Texture2D,
        src_x: u32,
        src_y: u32,
        width: u32,
        height: u32,
    ) -> Result<bool> {
        let (width, height) = sanitize_dimensions(width, height);
        if width != self.width || height != self.height {
            self.resize(width, height)?;
        }
        if !self.frame_sync.lock_texture() {
            return Ok(false);
        }
        self.record_copy_subregion_locked(src, src_x, src_y, width, height);
        self.end_and_flush();
        let fence_ok = self.wait_flush_query_donotflush();
        if fence_ok {
            self.frame_sync.signal_new_frame();
        }
        self.frame_sync.unlock_texture();
        Ok(fence_ok)
    }

    /// Publish a DX11 texture (`B8G8R8A8_UNORM`, same device) with `DONOTFLUSH` event completion.
    pub fn send_texture(&mut self, src: &ID3D11Texture2D) -> Result<bool> {
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe {
            src.GetDesc(&mut desc);
        }
        if desc.Width == 0 || desc.Height == 0 {
            return Ok(false);
        }
        if desc.Width != self.width || desc.Height != self.height {
            self.resize(desc.Width, desc.Height)?;
        }

        if !self.frame_sync.lock_texture() {
            return Ok(false);
        }

        unsafe {
            self.context.CopyResource(&self.shared_texture, src);
        }
        self.end_and_flush();
        let fence_ok = self.wait_flush_query_donotflush();
        if fence_ok {
            self.frame_sync.signal_new_frame();
        }
        self.frame_sync.unlock_texture();
        Ok(fence_ok)
    }
}

impl Drop for SpoutSender {
    fn drop(&mut self) {
        self.registry.release_sender(&self.sender_name);
        unsafe {
            self.context.Flush();
        }
        tracing::info!(sender = %self.sender_name, "Spout2 sender released");
    }
}

/// Classification of `SpoutReceiver::open_shared_texture` failures for clear user diagnostics.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SpoutOpenError {
    SenderNotFound,
    EmptyShareHandle,
    CrossGpuOrHandleInvalid { hresult: u32 },
}

impl std::fmt::Display for SpoutOpenError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::SenderNotFound => write!(f, "未找到该 Spout2 发送源（可能已关闭或权限隔离）"),
            Self::EmptyShareHandle => {
                write!(f, "发送源未提供 DX11 共享句柄（不支持旧版 CPU MemoryShare）")
            }
            Self::CrossGpuOrHandleInvalid { hresult } => write!(
                f,
                "无法在当前显卡打开共享纹理 (HRESULT 0x{hresult:08X})，通常因为发送端与接收端不在同一张 GPU 上"
            ),
        }
    }
}

/// Lightweight DX11 Spout2 Receiver used for automated GPU roundtrip tests and
/// multi-GPU sender diagnostics.
pub struct SpoutReceiver {
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    sender_name: String,
    width: u32,
    height: u32,
    format: DXGI_FORMAT,
    share_handle_u32: u32,
    shared_texture: ID3D11Texture2D,
    staging_texture: Option<ID3D11Texture2D>,
    flush_query: Option<ID3D11Query>,
    frame_sync: SpoutFrameSync,
}

impl SpoutReceiver {
    pub fn connect(
        device: ID3D11Device,
        context: ID3D11DeviceContext,
        sender_name: &str,
        framecount_policy: FrameCountPolicy,
    ) -> std::result::Result<Self, SpoutOpenError> {
        let info = get_shared_info(sender_name).ok_or(SpoutOpenError::SenderNotFound)?;
        if info.share_handle == 0 {
            return Err(SpoutOpenError::EmptyShareHandle);
        }

        let handle = HANDLE(info.share_handle as usize as *mut c_void);
        let mut shared_tex: Option<ID3D11Texture2D> = None;
        let open_res = unsafe { device.OpenSharedResource::<ID3D11Texture2D>(handle, &mut shared_tex) };
        let shared_texture = match (open_res, shared_tex) {
            (Ok(()), Some(tex)) => tex,
            (Err(e), _) => {
                return Err(SpoutOpenError::CrossGpuOrHandleInvalid {
                    hresult: e.code().0 as u32,
                });
            }
            (Ok(()), None) => {
                return Err(SpoutOpenError::CrossGpuOrHandleInvalid { hresult: 0 });
            }
        };

        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe {
            shared_texture.GetDesc(&mut desc);
        }

        let frame_sync = SpoutFrameSync::open_for_receiver(sender_name, framecount_policy);
        let flush_query = create_gpu_event_query(&device);

        Ok(Self {
            device,
            context,
            sender_name: sender_name.to_string(),
            width: desc.Width,
            height: desc.Height,
            format: desc.Format,
            share_handle_u32: info.share_handle,
            shared_texture,
            staging_texture: None,
            flush_query,
            frame_sync,
        })
    }

    pub fn dimensions(&self) -> (u32, u32) {
        (self.width, self.height)
    }

    pub fn format(&self) -> DXGI_FORMAT {
        self.format
    }

    /// Re-check `SharedTextureInfo` and re-open the shared texture if the sender resized.
    /// Returns `Ok(true)` if the sender handle/dimensions changed.
    pub fn refresh_if_resized(&mut self) -> std::result::Result<bool, SpoutOpenError> {
        let info = get_shared_info(&self.sender_name).ok_or(SpoutOpenError::SenderNotFound)?;
        if info.share_handle == 0 {
            return Err(SpoutOpenError::EmptyShareHandle);
        }
        if info.share_handle == self.share_handle_u32
            && info.width == self.width
            && info.height == self.height
        {
            return Ok(false);
        }

        let handle = HANDLE(info.share_handle as usize as *mut c_void);
        let mut shared_tex: Option<ID3D11Texture2D> = None;
        let open_res = unsafe {
            self.device
                .OpenSharedResource::<ID3D11Texture2D>(handle, &mut shared_tex)
        };
        let shared_texture = match (open_res, shared_tex) {
            (Ok(()), Some(tex)) => tex,
            (Err(e), _) => {
                return Err(SpoutOpenError::CrossGpuOrHandleInvalid {
                    hresult: e.code().0 as u32,
                });
            }
            (Ok(()), None) => {
                return Err(SpoutOpenError::CrossGpuOrHandleInvalid { hresult: 0 });
            }
        };

        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe {
            shared_texture.GetDesc(&mut desc);
        }
        self.shared_texture = shared_texture;
        self.share_handle_u32 = info.share_handle;
        self.width = desc.Width;
        self.height = desc.Height;
        self.format = desc.Format;
        self.staging_texture = None;
        Ok(true)
    }

    /// Check whether a new frame is available and copy the shared texture to CPU BGRA bytes.
    /// Returns `Ok(None)` when frame counting is enabled and the sender has not produced a new frame.
    pub fn receive_bgra_bytes(&mut self) -> Result<Option<Vec<u8>>> {
        if self.staging_texture.is_none() {
            let desc = D3D11_TEXTURE2D_DESC {
                Width: self.width,
                Height: self.height,
                MipLevels: 1,
                ArraySize: 1,
                Format: self.format,
                SampleDesc: DXGI_SAMPLE_DESC {
                    Count: 1,
                    Quality: 0,
                },
                Usage: D3D11_USAGE_STAGING,
                BindFlags: 0,
                CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                MiscFlags: 0,
            };
            let mut tex = None;
            unsafe {
                self.device
                    .CreateTexture2D(&desc, None, Some(&mut tex))
                    .context("CreateTexture2D staging failed")?;
            }
            self.staging_texture = tex;
        }
        let staging = self
            .staging_texture
            .as_ref()
            .context("staging texture missing")?;

        if !self.frame_sync.lock_texture() {
            bail!("Timed out acquiring SpoutAccessMutex on receiver");
        }

        let is_new = self.frame_sync.check_new_frame();
        let mut copy_ok = true;
        if is_new {
            unsafe {
                self.context.CopyResource(staging, &self.shared_texture);
                if let Some(q) = &self.flush_query {
                    self.context.End(q);
                }
                self.context.Flush();
            }
            // Wait for receiver GPU copy from `shared_texture` into private `staging` to complete
            // BEFORE unlocking `SpoutAccessMutex`, so the sender cannot overwrite `shared_texture`
            // mid-copy on a separate WDDM queue. CPU `Map` + `memcpy` remains outside the mutex!
            if let Some(q) = &self.flush_query {
                copy_ok = wait_gpu_event_query(&self.context, q);
            }
        }
        self.frame_sync.unlock_texture();

        if !is_new || !copy_ok {
            return Ok(None);
        }

        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        unsafe {
            self.context
                .Map(staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                .context("Map staging texture failed")?;
        }

        let row_bytes = (self.width as usize) * 4;
        let mut out = vec![0u8; row_bytes * (self.height as usize)];
        let src_ptr = mapped.pData as *const u8;
        let pitch = mapped.RowPitch as usize;
        for y in 0..(self.height as usize) {
            unsafe {
                ptr::copy_nonoverlapping(
                    src_ptr.add(y * pitch),
                    out.as_mut_ptr().add(y * row_bytes),
                    row_bytes,
                );
            }
        }
        unsafe {
            self.context.Unmap(staging, 0);
        }
        Ok(Some(out))
    }
}

fn create_shared_dx11_texture(
    device: &ID3D11Device,
    context: &ID3D11DeviceContext,
    width: u32,
    height: u32,
    format: DXGI_FORMAT,
) -> Result<(ID3D11Texture2D, ID3D11RenderTargetView, HANDLE)> {
    let desc = D3D11_TEXTURE2D_DESC {
        Width: width,
        Height: height,
        MipLevels: 1,
        ArraySize: 1,
        Format: format,
        SampleDesc: DXGI_SAMPLE_DESC {
            Count: 1,
            Quality: 0,
        },
        Usage: D3D11_USAGE_DEFAULT,
        BindFlags: (D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE).0 as u32,
        CPUAccessFlags: 0,
        MiscFlags: D3D11_RESOURCE_MISC_SHARED.0 as u32,
    };

    let mut tex: Option<ID3D11Texture2D> = None;
    unsafe {
        device
            .CreateTexture2D(&desc, None, Some(&mut tex))
            .with_context(|| format!("CreateTexture2D({width}x{height} shared) failed"))?;
    }
    let texture = tex.context("CreateTexture2D returned None")?;
    let mut rtv: Option<ID3D11RenderTargetView> = None;
    unsafe {
        device
            .CreateRenderTargetView(&texture, None, Some(&mut rtv))
            .with_context(|| format!("CreateRenderTargetView({width}x{height} shared) failed"))?;
    }
    let rtv = rtv.context("CreateRenderTargetView(shared) returned None")?;
    let resource: IDXGIResource = texture
        .cast()
        .context("QueryInterface(IDXGIResource) failed")?;
    let share_handle = unsafe {
        resource
            .GetSharedHandle()
            .context("IDXGIResource::GetSharedHandle failed")?
    };
    if share_handle.is_invalid() || share_handle.0.is_null() {
        bail!("GetSharedHandle returned null handle");
    }
    unsafe {
        context.ClearRenderTargetView(&rtv, &[0.0, 0.0, 0.0, 0.0]);
        context.Flush();
    }
    Ok((texture, rtv, share_handle))
}

fn write_sender_info_map(
    map: &mut SpoutSharedMemory,
    width: u32,
    height: u32,
    share_handle: HANDLE,
    format: DXGI_FORMAT,
) -> Result<()> {
    let mut info = SharedTextureInfo {
        share_handle: share_handle.0 as usize as u32,
        width,
        height,
        format: format.0 as u32,
        usage: 0,
        description: [0u8; 256],
        // Matching official `spoutDX::CheckSender`: pure DX11 sender leaves partner_id = 0.
        partner_id: 0,
    };
    if let Ok(exe) = std::env::current_exe() {
        info.set_description(&exe.to_string_lossy());
    }
    map.with_write_lock(|buf| unsafe {
        ptr::copy_nonoverlapping(
            &info as *const SharedTextureInfo as *const u8,
            buf.as_mut_ptr(),
            size_of::<SharedTextureInfo>(),
        );
    })
    .context("Failed to lock per-sender SharedTextureInfo shared memory")?;
    Ok(())
}

#[cfg(test)]
mod shm_bounds_tests {
    use super::*;

    #[test]
    fn shared_memory_validates_full_mapped_range_overflow_and_page_boundaries() {
        let name = format!("CantoTestSmallShm_{}", std::process::id());
        // Allocate a 4096-byte (1-page) shared-memory mapping so page boundaries are exact.
        let (mut one_page, existed) = SpoutSharedMemory::create(&name, 4096)
            .expect("creating initial 4096-byte shared memory should succeed");
        assert!(!existed);
        let written = one_page.with_write_lock(|buf| {
            buf[0] = 0x5A;
            buf[4095] = 0xA5;
        });
        assert!(written.is_some());

        // Exact 1-page fit must pass for both read-only open and RW join.
        let exact_open = SpoutSharedMemory::open_read_only(&name, 4096)
            .expect("open_read_only() with exact 1-page size should succeed");
        let bytes = exact_open
            .with_read_lock(|buf| (buf[0], buf[4095]))
            .expect("read lock should succeed");
        assert_eq!(bytes, (0x5A, 0xA5));

        let (_rw_join, joined_existed) = SpoutSharedMemory::create(&name, 4096)
            .expect("create() joining existing 4096-byte mapping should succeed");
        assert!(joined_existed);

        // Off-by-one byte past the 4096-byte page boundary MUST be rejected cleanly.
        assert!(
            SpoutSharedMemory::create(&name, 4097).is_err(),
            "create() must reject existing mapping 1 byte past mapped page boundary"
        );
        assert!(
            SpoutSharedMemory::open_read_only(&name, 4097).is_none(),
            "open_read_only() must reject existing mapping 1 byte past mapped page boundary"
        );

        // Large oversized request MUST be rejected cleanly.
        assert!(SpoutSharedMemory::create(&name, 64 * 1024).is_err());
        assert!(SpoutSharedMemory::open_read_only(&name, 64 * 1024).is_none());

        // Address-overflowing `usize::MAX` size and 0-byte size MUST fail cleanly.
        assert!(!verify_mapped_view_range(one_page.view, usize::MAX, false));
        assert!(!verify_mapped_view_range(one_page.view, 0, false));
        assert!(SpoutSharedMemory::open_read_only(&name, usize::MAX).is_none());
        assert!(SpoutSharedMemory::open_read_only(&name, 0).is_none());

        // Multi-page mapping (32 KiB) must succeed across full range and reject 32 KiB + 1.
        let multi_name = format!("CantoTestMultiPageShm_{}", std::process::id());
        let (_multi, _) = SpoutSharedMemory::create(&multi_name, 32 * 1024)
            .expect("creating 32 KiB shared memory should succeed");
        assert!(SpoutSharedMemory::open_read_only(&multi_name, 32 * 1024).is_some());
        assert!(SpoutSharedMemory::open_read_only(&multi_name, 32 * 1024 + 1).is_none());
    }
}
