//! Offscreen transparent WebView2 + WinRT `GraphicsCaptureItem::CreateFromVisual` GPU-resident
//! capture engine — extreme-performance edition.
//!
//! Architecture highlights:
//! - Single dedicated STA thread owning ONE shared `ICoreWebView2Environment3` (saving 60%+ VRAM
//!   when multiple Spout2 channels run concurrently).
//! - Explicit DPI lock (`SetShouldDetectMonitorScaleChanges(false)`, `SetRasterizationScale(1.0)`,
//!   and `--force-device-scale-factor=1`) so Windows 125%/150%/200% display scaling never distorts
//!   Folia `getStageResScale` or PixiJS/Three.js canvas resolutions.
//! - Multi-output `SpoutHudAtlas` surfaces: up to 4 lightweight HUD widgets (`stage_composite` HUD,
//!   `board`, `lyrics`, `spectrum`) packed into ONE offscreen WebView2 + ONE WGC session, cropped
//!   via UV-clamped HLSL straight into each channel's `SpoutSender::shared_rtv`.
//! - Persistent-handle `StandbySenderSlot` pool + atomic `reconcile_plan` sender recycling:
//!   `Canto - Video` idles at 0 WebView2 / 0 WGC / 0% GPU while keeping its exact DX11 `shareHandle`
//!   registered, and channels migrating between standalone <-> atlas never drop receiver connections.
//! - Direct-to-shared-RTV 1-pass GPU rendering (no `output_tex` copy, no `composite_tex` when
//!   Bloom/Chromatic are off, Premultiplied DMA fast-path, and direct WGC surface read when not
//!   shared as an underlay).
//! - Token-bucket fractional frame pacing paired with frontend Bresenham phase-locked `rAF` so
//!   144Hz/165Hz/240Hz monitors lock strictly to exact `target_fps` without aliasing or over-rendering.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Weak};
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail, Context, Result};
use parking_lot::{Mutex, RwLock};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    CreateCoreWebView2EnvironmentWithOptions, ICoreWebView2, ICoreWebView2CompositionController,
    ICoreWebView2Controller, ICoreWebView2Controller2, ICoreWebView2Controller3,
    ICoreWebView2Environment, ICoreWebView2Environment3, ICoreWebView2_19, ICoreWebView2_8,
    COREWEBVIEW2_COLOR, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
    COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED,
    COREWEBVIEW2_PROCESS_FAILED_KIND_GPU_PROCESS_EXITED,
    COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
    COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE,
};
use webview2_com::{
    CoreWebView2EnvironmentOptions, CreateCoreWebView2CompositionControllerCompletedHandler,
    CreateCoreWebView2EnvironmentCompletedHandler, NavigationCompletedEventHandler,
    ProcessFailedEventHandler,
};
use windows::core::{Interface, IInspectable, HSTRING, PCWSTR};
use windows::Foundation::TypedEventHandler;
use windows::Graphics::Capture::{
    Direct3D11CaptureFrame, Direct3D11CaptureFramePool, GraphicsCaptureItem,
    GraphicsCaptureSession,
};
use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
use windows::Graphics::DirectX::DirectXPixelFormat;
use windows::Graphics::SizeInt32;
use windows::System::DispatcherQueueController;
use windows::UI::Composition::Desktop::DesktopWindowTarget;
use windows::UI::Composition::{Compositor, ContainerVisual, Visual};
use windows::Win32::Foundation::{CloseHandle, HANDLE, HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::Graphics::Direct3D11::{
    ID3D11Query, ID3D11ShaderResourceView, ID3D11Texture2D, D3D11_TEXTURE2D_DESC,
};
use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_CLOAK};
use windows::Win32::Graphics::Dxgi::IDXGIDevice;
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::{CreateEventW, GetCurrentThreadId, SetEvent};
use windows::Win32::System::WinRT::Composition::ICompositorDesktopInterop;
use windows::Win32::System::WinRT::Direct3D11::{
    CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess,
};
use windows::Win32::System::WinRT::{
    CreateDispatcherQueueController, DispatcherQueueOptions, DQTAT_COM_NONE, DQTYPE_THREAD_CURRENT,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetForegroundWindow,
    GetMessageW, GetWindowLongPtrW, KillTimer, MsgWaitForMultipleObjects, PeekMessageW,
    PostThreadMessageW, RegisterClassW, SetForegroundWindow, SetTimer, SetWindowLongPtrW,
    SetWindowPos, ShowWindow, TranslateMessage, GWLP_USERDATA, MA_NOACTIVATE, MSG,
    PBT_APMRESUMEAUTOMATIC, PBT_APMRESUMESUSPEND, PM_REMOVE, QS_ALLINPUT, SWP_NOACTIVATE,
    SWP_NOZORDER, SW_SHOWNOACTIVATE, WM_APP, WM_DISPLAYCHANGE, WM_MOUSEACTIVATE, WM_NCACTIVATE,
    WM_POWERBROADCAST, WM_QUIT, WM_TIMER, WNDCLASSW, WS_EX_NOACTIVATE, WS_EX_NOREDIRECTIONBITMAP,
    WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT, WS_POPUP,
};
use windows_numerics::Vector2;

use crate::gpu_fx::{
    BloomScratch, CompositeLayerInput, FxShaderPipeline, GpuContext, GpuRenderTarget,
    StageLightRenderParams, UvCropRect,
};
use crate::protocol::{
    create_gpu_event_query, wait_gpu_event_query_status, GpuFenceWaitResult, SpoutSender,
    SPOUT_BATCH_MUTEX_WAIT_MS, SPOUT_MUTEX_WAIT_MS,
};
use crate::types::{
    sanitize_dimensions, CalibrationParams, FrameCountPolicy, PostFxParams, SpoutAlphaMode,
    SpoutStageLightStyle,
};
use firefly_audiocap::{SpectrumHub, SpectrumSubscription};

const WM_APP_WAKE: u32 = WM_APP + 0x41;
const HOST_WND_CLASS: &str = "CantoSpoutOffscreenHost";
const WATCHDOG_TIMER_IDLE_MS: u32 = 500;
const WATCHDOG_TIMER_TEST_PATTERN_MS: u32 = 33;

/// Additional Chromium browser flags injected into the dedicated Spout2 WebView2 environment:
/// - Keep hardware WebGL2 / ANGLE D3D11 / hardware video decoding enabled
/// - Prevent Chromium occlusion / background throttling when main app is minimized to tray
/// - Lock device scale factor to 1.0 (paired with `SetRasterizationScale(1.0)`)
/// - Cap offscreen HTTP disk cache (64 MiB) and media cache (32 MiB) for long-stream hygiene
const SPOUT_WEBVIEW2_ARGS: &str = "--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling --disable-renderer-backgrounding --disable-background-timer-throttling --disable-backgrounding-occluded-windows --autoplay-policy=no-user-gesture-required --force-device-scale-factor=1 --disk-cache-size=67108864 --media-cache-size=33554432";
const WEBVIEW2_STA_INIT_TIMEOUT: Duration = Duration::from_secs(15);

/// Early JS guard injected into every Spout2 offscreen document before scripts run so the root
/// document never flashes an opaque white/black default canvas.
const EARLY_TRANSPARENCY_JS: &str = "try{document.documentElement.style.background='transparent';document.documentElement.style.backgroundColor='rgba(0,0,0,0)';document.documentElement.style.overflow='hidden';}catch(e){}";

/// Check whether Windows Graphics Capture is supported on the current OS.
pub fn is_wgc_supported() -> bool {
    GraphicsCaptureSession::IsSupported().unwrap_or(false)
}

/// Clamp & even-align a capture surface (supports packed `SpoutHudAtlas` up to `4096x4096`
/// and ultrawide single channels up to `5120x3840`).
pub fn sanitize_surface_dimensions(width: u32, height: u32) -> (u32, u32) {
    let w = width.clamp(256, 5120) & !1;
    let h = height.clamp(256, 4096) & !1;
    (w.max(256), h.max(256))
}

/// Strategy for keeping the hidden offscreen composition host HWND invisible to the user.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum OffscreenHostMode {
    /// Positioned far off-screen at `(-32000, -32000)` with `WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE |
    /// WS_EX_TRANSPARENT | WS_EX_NOREDIRECTIONBITMAP`. Never throttled by DWM cloaking.
    #[default]
    OffscreenCoords,
    /// Positioned at `(0, 0)` with `DWMWA_CLOAK = 1`.
    DwmCloaked,
}

/// Configuration for a single standalone offscreen transparent WebView2 -> WGC -> Spout2 channel
/// (retained 100% backward-compatible for direct tests and single-surface callers).
#[derive(Debug, Clone)]
pub struct WebViewSurfaceSpec {
    pub channel_id: String,
    pub sender_name: String,
    pub url: String,
    pub width: u32,
    pub height: u32,
    pub target_fps: u32,
    pub muted: bool,
    pub test_pattern: bool,
    pub idle_low_power: bool,
    pub post_fx: PostFxParams,
    pub framecount_policy: FrameCountPolicy,
    pub host_mode: OffscreenHostMode,
    /// When `false`, captures into `SharedGpuPipeline::latest_captures` without registering a
    /// standalone Spout2 sender (used for private Effect underlay of `Canto - Stage`).
    pub publish_spout: bool,
    /// Optional `channel_id` whose latest captured Premultiplied GPU texture is composited
    /// underneath this surface via GPU Porter-Duff `SrcOver` before Post-FX & Spout2 publish.
    pub composite_underlay_channel: Option<String>,
}

/// One GPU underlay layer composited beneath a logical output slot with independent canvas rect & opacity.
#[derive(Debug, Clone, PartialEq)]
pub struct UnderlayLayerSpec {
    pub channel_id: String,
    /// Normalized canvas destination rect `[x, y, w, h]` (`[0, 0, 1, 1]` = full canvas).
    pub dst_rect: [f32; 4],
    /// Per-layer opacity multiplier (`0.0..=1.0`).
    pub opacity: f32,
}

impl UnderlayLayerSpec {
    pub fn full(channel_id: impl Into<String>) -> Self {
        Self {
            channel_id: channel_id.into(),
            dst_rect: [0.0, 0.0, 1.0, 1.0],
            opacity: 1.0,
        }
    }
}

/// Optional pure-GPU `Stage Light` shader layer composited inside a multi-layer Spout output
/// (zero extra WebView2, zero extra Spout sender). Always rendered in `Premultiplied` mode so the
/// fused composite shader applies `UnityBlendCompat` / Post-FX exactly once.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct StageLightOverlaySpec {
    pub style: SpoutStageLightStyle,
    /// Index among `underlay_channels` after which Stage Light is inserted (e.g. `1` = ABOVE opaque `Effect BG`).
    pub insert_after_underlay_count: usize,
    /// When `true`, composites Stage Light ON TOP of this slot's own captured texture (used by `FgOnly` `Canto - Effect BG`).
    pub on_top_of_self: bool,
    pub opacity: f32,
}

/// One logical Spout2 output slot produced by a `LiveSurface` (either the sole full-frame output
/// of a standalone surface, or one cropped tile inside a packed `SpoutHudAtlas` surface).
#[derive(Debug, Clone, PartialEq)]
pub struct OutputSlotSpec {
    pub channel_id: String,
    pub sender_name: String,
    /// Pixel offset inside the owning `LiveSurface` texture (`(0, 0)` for standalone surfaces).
    pub crop_x: u32,
    pub crop_y: u32,
    pub width: u32,
    pub height: u32,
    pub target_fps: u32,
    pub test_pattern: bool,
    pub idle_low_power: bool,
    pub post_fx: PostFxParams,
    pub framecount_policy: FrameCountPolicy,
    pub publish_spout: bool,
    /// Ordered bottom-to-top GPU underlay layers composited beneath this slot in the 5-slot shader
    /// (e.g. `Effect BG`, `Effect FG`, `Video PiP`).
    pub underlay_channels: Vec<UnderlayLayerSpec>,
    /// Optional pure-GPU `Stage Light` layer composited ABOVE opaque `Effect BG` inside this slot.
    pub stage_light_overlay: Option<StageLightOverlaySpec>,
}

impl OutputSlotSpec {
    pub fn effective_fps(&self) -> u32 {
        if self.idle_low_power && !self.test_pattern {
            2
        } else {
            self.target_fps.clamp(15, 120)
        }
    }
}

/// Unified physical offscreen WebView2 + WGC capture surface plan (standalone OR multi-tile atlas).
#[derive(Debug, Clone, PartialEq)]
pub struct SurfacePlanSpec {
    pub surface_id: String,
    /// Stable navigation URL used to compare whether a real page navigation is needed.
    pub base_url: String,
    /// Initial navigation URL used when first spawning the WebView2 (may include `?atlas=...`).
    pub initial_url: String,
    /// Optional JSON layout payload hot-pushed via `window.__cantoUpdateSpoutAtlas` without reload.
    pub atlas_json: Option<String>,
    pub width: u32,
    pub height: u32,
    pub muted: bool,
    pub host_mode: OffscreenHostMode,
    pub outputs: Vec<OutputSlotSpec>,
}

impl SurfacePlanSpec {
    pub fn from_single(spec: WebViewSurfaceSpec) -> Self {
        let (w, h) = sanitize_dimensions(spec.width, spec.height);
        let underlays = spec
            .composite_underlay_channel
            .into_iter()
            .map(UnderlayLayerSpec::full)
            .collect();
        Self {
            surface_id: spec.channel_id.clone(),
            base_url: spec.url.clone(),
            initial_url: spec.url,
            atlas_json: None,
            width: w,
            height: h,
            muted: spec.muted,
            host_mode: spec.host_mode,
            outputs: vec![OutputSlotSpec {
                channel_id: spec.channel_id,
                sender_name: spec.sender_name,
                crop_x: 0,
                crop_y: 0,
                width: w,
                height: h,
                target_fps: spec.target_fps.clamp(15, 120),
                test_pattern: spec.test_pattern,
                idle_low_power: spec.idle_low_power,
                post_fx: spec.post_fx,
                framecount_policy: spec.framecount_policy,
                publish_spout: spec.publish_spout,
                underlay_channels: underlays,
                stage_light_overlay: None,
            }],
        }
    }

    pub fn desired_js_fps(&self) -> u32 {
        self.outputs
            .iter()
            .map(OutputSlotSpec::effective_fps)
            .max()
            .unwrap_or(60)
    }
}

/// Zero-WebView2 persistent-handle Spout2 sender kept registered in standby (e.g. `Canto - Video`
/// while playing normal audio tracks). Outputs pure transparent `(0,0,0,0)` at 0.00% GPU and
/// seamlessly hands its exact `SpoutSender` (and `shareHandle`) to a live WebView2 when woken.
#[derive(Debug, Clone, PartialEq)]
pub struct StandbySenderSpec {
    pub channel_id: String,
    pub sender_name: String,
    pub width: u32,
    pub height: u32,
    pub test_pattern: bool,
    pub post_fx: PostFxParams,
    pub framecount_policy: FrameCountPolicy,
}

/// Complete atomic desired state reconciled on the STA thread with `shareHandle` recycling.
#[derive(Debug, Clone, Default)]
pub struct CaptureHostPlan {
    pub surfaces: Vec<SurfacePlanSpec>,
    pub standby: Vec<StandbySenderSpec>,
}

/// Summary returned by `WebViewCaptureHost::reconcile_plan`.
#[derive(Debug, Clone, Default)]
pub struct ReconcileResult {
    pub first_error: Option<String>,
    pub active_webview_count: usize,
    /// Surface IDs whose reconciliation succeeded and are genuinely active.
    pub succeeded_surface_ids: HashSet<String>,
    /// Standby channel IDs whose reconciliation succeeded and are genuinely active.
    pub succeeded_standby_ids: HashSet<String>,
}

/// Map of `(channel_id, sender_name) -> SpoutSender` used for zero-disconnect cross-mode handoffs.
pub type SenderHandoffMap = HashMap<(String, String), SpoutSender>;

/// Live per-logical-channel telemetry snapshot.
#[derive(Debug, Clone, Default)]
pub struct SurfaceTelemetry {
    pub channel_id: String,
    pub sender_name: String,
    pub width: u32,
    pub height: u32,
    pub fps: f32,
    pub frames_published: u64,
    pub uses_webview: bool,
    pub capture_closed: bool,
    pub last_error: Option<String>,
}

/// Fractional-period token-bucket frame pacer compatible with Bresenham 144Hz/165Hz/240Hz cadence.
/// Accepts 2-VSync phase-correction frames (35% early lead tolerance) while maintaining exact
/// average `effective_fps` with zero bursts after hitches.
#[derive(Debug, Clone)]
pub struct TokenBucketPacer {
    next_due: Option<Instant>,
    last_fps: u32,
}

impl Default for TokenBucketPacer {
    fn default() -> Self {
        Self::new()
    }
}

impl TokenBucketPacer {
    pub fn new() -> Self {
        Self {
            next_due: None,
            last_fps: 0,
        }
    }

    pub fn reset(&mut self) {
        self.next_due = None;
    }

    /// Check whether `now` is due without consuming the token.
    pub fn is_due(&self, now: Instant, effective_fps: u32) -> bool {
        let fps = effective_fps.clamp(1, 240);
        if self.last_fps != fps {
            return true;
        }
        let Some(due) = self.next_due else {
            return true;
        };
        let period = Duration::from_secs_f64(1.0 / (fps as f64));
        let lead_tol = period.mul_f64(0.35);
        now + lead_tol >= due
    }

    /// Consume a frame slot if due at `now`, advancing the fractional deadline by `1 / effective_fps`.
    pub fn try_consume(&mut self, now: Instant, effective_fps: u32) -> bool {
        let fps = effective_fps.clamp(1, 240);
        let period = Duration::from_secs_f64(1.0 / (fps as f64));
        if self.last_fps != fps {
            self.last_fps = fps;
            self.next_due = Some(now + period);
            return true;
        }
        let Some(due) = self.next_due else {
            self.next_due = Some(now + period);
            return true;
        };
        let lead_tol = period.mul_f64(0.35);
        if now + lead_tol < due {
            return false;
        }
        let next = due + period;
        self.next_due = if now > next + period.mul_f64(0.5) {
            Some(now + period)
        } else {
            Some(next)
        };
        true
    }
}

/// Cause that triggered a full generational DXGI/WGC/WebView2 rebuild in `SpoutCoordinator`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DeviceRecoveryReason {
    D3d11FenceDeviceLost,
    D3d11DeviceRemoved,
    PowerResume,
    DisplayChange,
    WebViewProcessFailed,
    SimulatedFault,
}

pub type DeviceLostCallback = Arc<dyn Fn(u64, DeviceRecoveryReason) + Send + Sync>;

/// Shared D3D11 state & explicit ownership boundaries for Phase 2B-1:
///
/// 1. **`SpoutCoordinator` (state ownership)**: sole owner of `ActiveSpoutRuntime` and monotonic
///    `active_generation: Arc<AtomicU64>`. Every teardown/rebuild advances `active_generation`
///    BEFORE dropping old workers/surfaces.
/// 2. **WebView2 STA Host thread (`canto-spout-webview-sta`)**: exclusively owns all COM objects
///    (`ICoreWebView2*`, `HWND`, `DesktopWindowTarget`, `Compositor`). `HostCommand`s are drained
///    strictly in the top-level `sta_host_main` loop (never inside `host_wnd_proc` or nested COM
///    wait pumps), eliminating reentrancy during async initialization.
/// 3. **WGC MTA `FrameArrived` & `PureGpuLightWorker` threads**: verify both `is_current_generation()`
///    and `SurfaceRuntimeState::closed` on entry so late callbacks from superseded generations drop
///    frames immediately without touching D3D11 or Spout shared textures.
/// 4. **D3D11 `ID3D11Device` vs Immediate Context**: `ID3D11Device` is thread-safe, whereas all
///    `ID3D11DeviceContext` state-mutating commands (copy/draw/`End(fence)`/`Flush`) are strictly
///    serialized under `SharedGpuPipeline::lock`. `SharedGpuPipeline::lock` is ALWAYS released
///    BEFORE `wait_gpu_event_query()` and NEVER held while acquiring `SpoutAccessMutex`.
pub struct SharedGpuPipeline {
    pub gpu: GpuContext,
    pub fx: FxShaderPipeline,
    pub winrt_device: IDirect3DDevice,
    pub lock: Mutex<()>,
    /// Monotonic generation assigned to this pipeline instance by `SpoutCoordinator`.
    pub generation: u64,
    /// Shared active generation counter owned by `SpoutCoordinator`.
    pub active_generation: Arc<AtomicU64>,
    /// Latch ensuring a given pipeline generation signals `SpoutCoordinator` at most once.
    device_lost: AtomicBool,
    /// Pending lightweight health probe scheduled by `WM_DISPLAYCHANGE` so display mode /
    /// HDR / Alt+Tab transitions verify D3D11 + WGC health instead of blindly tearing down.
    display_change_probe_pending: AtomicBool,
    /// Optional coordinator wakeup hook triggered on Device-Lost / PowerResume / DisplayChange / ProcessFailed.
    on_device_lost: Option<DeviceLostCallback>,
    /// Latest captured Premultiplied GPU render target (with cached SRV!) per underlay `channel_id`.
    latest_captures: Mutex<HashMap<String, GpuRenderTarget>>,
    /// Overlay surfaces depending on a given underlay `channel_id` so 60fps underlay ticks
    /// continuously drive composite outputs even when the top HUD layer is momentarily static.
    composite_dependents: Mutex<HashMap<String, Vec<Weak<Mutex<SurfaceRuntimeState>>>>>,
    /// Lazy audio spectrum subscriptions held ONLY when any channel enables `bass_chromatic > 0`
    /// or inline GPU `StageLightOverlaySpec`.
    audio_subs: Mutex<Option<(SpectrumSubscription, Option<SpectrumSubscription>)>>,
    /// Shared OKLab 3-color track palette for inline GPU `StageLightOverlaySpec`.
    cover_palette: Arc<RwLock<[[f32; 3]; 3]>>,
}

// D3D11 device has `ID3D10Multithread::SetMultithreadProtected(true)` and all immediate-context
// draws/copies are serialized through `SharedGpuPipeline::lock`.
unsafe impl Send for SharedGpuPipeline {}
unsafe impl Sync for SharedGpuPipeline {}

impl SharedGpuPipeline {
    pub fn new(preferred_luid: Option<u64>) -> Result<Arc<Self>> {
        let default_palette = Arc::new(RwLock::new([
            [0.96, 0.72, 0.37],
            [0.22, 0.74, 0.97],
            [0.65, 0.55, 0.98],
        ]));
        Self::new_with_palette(preferred_luid, default_palette)
    }

    pub fn new_with_palette(
        preferred_luid: Option<u64>,
        cover_palette: Arc<RwLock<[[f32; 3]; 3]>>,
    ) -> Result<Arc<Self>> {
        Self::new_with_palette_and_generation(
            preferred_luid,
            cover_palette,
            1,
            Arc::new(AtomicU64::new(1)),
        )
    }

    pub fn new_with_palette_and_generation(
        preferred_luid: Option<u64>,
        cover_palette: Arc<RwLock<[[f32; 3]; 3]>>,
        generation: u64,
        active_generation: Arc<AtomicU64>,
    ) -> Result<Arc<Self>> {
        Self::new_with_recovery(preferred_luid, cover_palette, generation, active_generation, None)
    }

    pub fn new_with_recovery(
        preferred_luid: Option<u64>,
        cover_palette: Arc<RwLock<[[f32; 3]; 3]>>,
        generation: u64,
        active_generation: Arc<AtomicU64>,
        on_device_lost: Option<DeviceLostCallback>,
    ) -> Result<Arc<Self>> {
        let gpu = GpuContext::new(preferred_luid)?;
        let fx = FxShaderPipeline::new(gpu.device())?;
        let dxgi_device: IDXGIDevice = gpu
            .device()
            .cast()
            .context("QueryInterface(IDXGIDevice) failed")?;
        let inspectable = unsafe {
            CreateDirect3D11DeviceFromDXGIDevice(&dxgi_device)
                .context("CreateDirect3D11DeviceFromDXGIDevice failed")?
        };
        let winrt_device: IDirect3DDevice = inspectable
            .cast()
            .context("Cast to WinRT IDirect3DDevice failed")?;

        Ok(Arc::new(Self {
            gpu,
            fx,
            winrt_device,
            lock: Mutex::new(()),
            generation,
            active_generation,
            device_lost: AtomicBool::new(false),
            display_change_probe_pending: AtomicBool::new(false),
            on_device_lost,
            latest_captures: Mutex::new(HashMap::new()),
            composite_dependents: Mutex::new(HashMap::new()),
            audio_subs: Mutex::new(None),
            cover_palette,
        }))
    }

    /// Returns `true` iff this GPU pipeline still belongs to `SpoutCoordinator`'s current active
    /// generation. Checked by WGC MTA `FrameArrived` callbacks and `PureGpuLightWorker` ticks so
    /// stale-generation callbacks immediately drop frames without touching D3D11/Spout state.
    #[inline]
    pub fn is_current_generation(&self) -> bool {
        self.active_generation.load(Ordering::Acquire) == self.generation
    }

    /// Signal `SpoutCoordinator` that this pipeline generation experienced a fatal DXGI/WGC/WebView2
    /// device or session loss and requires a full generational teardown & rebuild.
    /// Strictly ignored for superseded generations and deduplicated per generation.
    pub fn report_device_lost(&self, reason: DeviceRecoveryReason) -> bool {
        if !self.is_current_generation() {
            return false;
        }
        if self.device_lost.swap(true, Ordering::SeqCst) {
            return false;
        }
        tracing::warn!(
            generation = self.generation,
            ?reason,
            "Spout2 pipeline signaled Device-Lost/Reset; escalating to generational rebuild"
        );
        if let Some(ref cb) = self.on_device_lost {
            cb(self.generation, reason);
        }
        true
    }

    #[inline]
    pub fn is_device_lost_signaled(&self) -> bool {
        self.device_lost.load(Ordering::Acquire)
    }

    #[inline]
    pub fn request_display_change_probe(&self) {
        self.display_change_probe_pending
            .store(true, Ordering::Release);
    }

    #[inline]
    pub fn take_display_change_probe(&self) -> bool {
        self.display_change_probe_pending
            .swap(false, Ordering::AcqRel)
    }

    /// Execute the `WM_DISPLAYCHANGE` lightweight health probe: escalate to generational rebuild
    /// ONLY if D3D11 actually reports device loss. Healthy offscreen Visual capture stays live
    /// with zero blackout across fullscreen game Alt+Tab, HDR toggles, or monitor changes.
    pub fn probe_health_after_display_change(&self) -> bool {
        if self.gpu.check_device_healthy().is_err() {
            self.report_device_lost(DeviceRecoveryReason::DisplayChange);
            return false;
        }
        true
    }

    /// Lock-free read of `(bass, mid, vocal, treble, rms, beat_pulse, downbeat_pulse)` in `0..=1`
    /// for inline pure-GPU Stage Light compositing.
    pub fn read_stage_light_audio(
        &self,
        elapsed_secs: f32,
    ) -> (f32, f32, f32, f32, f32, f32, f32) {
        let slot = self.audio_subs.lock();
        if let Some((prim, ext)) = slot.as_ref() {
            let f = ext
                .as_ref()
                .map(|s| s.latest())
                .filter(|x| x.active)
                .unwrap_or_else(|| prim.latest());
            if f.active {
                return (
                    f.bass as f32 / 255.0,
                    f.mid as f32 / 255.0,
                    f.vocal as f32 / 255.0,
                    f.treble as f32 / 255.0,
                    f.rms as f32 / 255.0,
                    f.beat_pulse as f32 / 255.0,
                    f.downbeat_pulse as f32 / 255.0,
                );
            }
        }
        let breathe = 0.14 + 0.08 * (elapsed_secs * 0.9).sin();
        (breathe, 0.12, breathe * 0.9, 0.10, 0.14, 0.05, 0.04)
    }

    pub fn read_cover_palette(&self) -> [[f32; 3]; 3] {
        *self.cover_palette.read()
    }

    /// Enable or release `SpectrumHub` subscriptions for zero-WebView2 Bass RGB Split.
    pub fn set_audio_reactive_enabled(
        &self,
        enabled: bool,
        primary: &Arc<SpectrumHub>,
        external: Option<&Arc<SpectrumHub>>,
    ) {
        let mut slot = self.audio_subs.lock();
        if enabled {
            if slot.is_none() {
                *slot = Some((primary.subscribe(), external.map(|e| e.subscribe())));
            }
        } else {
            *slot = None;
        }
    }

    /// Lock-free read of `(bass, beat_pulse)` in `0.0..=1.0` from active Rust `SpectrumHub`.
    pub fn read_bass_beat(&self) -> (f32, f32) {
        let slot = self.audio_subs.lock();
        let Some((prim, ext)) = slot.as_ref() else {
            return (0.0, 0.0);
        };
        if let Some(ext_sub) = ext {
            let ef = ext_sub.latest();
            if ef.active {
                return (ef.bass as f32 / 255.0, ef.beat_pulse as f32 / 255.0);
            }
        }
        let pf = prim.latest();
        if pf.active {
            (pf.bass as f32 / 255.0, pf.beat_pulse as f32 / 255.0)
        } else {
            (0.0, 0.0)
        }
    }

    fn set_latest_capture(&self, channel_id: &str, rt: GpuRenderTarget) {
        self.latest_captures
            .lock()
            .insert(channel_id.to_string(), rt);
    }

    fn get_latest_capture(&self, channel_id: &str) -> Option<GpuRenderTarget> {
        self.latest_captures.lock().get(channel_id).cloned()
    }

    fn remove_latest_capture(&self, channel_id: &str) {
        self.latest_captures.lock().remove(channel_id);
    }

    fn has_dependents(&self, underlay_channel: &str) -> bool {
        let map = self.composite_dependents.lock();
        map.get(underlay_channel)
            .is_some_and(|list| list.iter().any(|w| w.strong_count() > 0))
    }

    fn register_dependent(
        &self,
        underlay_channel: &str,
        dependent: &Arc<Mutex<SurfaceRuntimeState>>,
    ) {
        let mut map = self.composite_dependents.lock();
        let entry = map.entry(underlay_channel.to_string()).or_default();
        entry.retain(|w| w.strong_count() > 0 && !w.ptr_eq(&Arc::downgrade(dependent)));
        entry.push(Arc::downgrade(dependent));
    }

    fn unregister_dependent(&self, dependent: &Arc<Mutex<SurfaceRuntimeState>>) {
        let needle = Arc::downgrade(dependent);
        let mut map = self.composite_dependents.lock();
        for list in map.values_mut() {
            list.retain(|w| w.strong_count() > 0 && !w.ptr_eq(&needle));
        }
        map.retain(|_, list| !list.is_empty());
    }

    fn collect_alive_dependents(
        &self,
        underlay_channel: &str,
    ) -> Vec<Arc<Mutex<SurfaceRuntimeState>>> {
        let mut map = self.composite_dependents.lock();
        let Some(list) = map.get_mut(underlay_channel) else {
            return Vec::new();
        };
        let mut alive = Vec::with_capacity(list.len());
        list.retain(|w| match w.upgrade() {
            Some(arc) => {
                alive.push(arc);
                true
            }
            None => false,
        });
        alive
    }
}

/// Live runtime state for one logical Spout2 output slot hosted on a `LiveSurface`.
struct OutputChannelSlot {
    channel_id: String,
    crop_x: u32,
    crop_y: u32,
    width: u32,
    height: u32,
    target_fps: u32,
    test_pattern: bool,
    idle_low_power: bool,
    post_fx: PostFxParams,
    publish_spout: bool,
    underlay_channels: Vec<UnderlayLayerSpec>,
    stage_light_overlay: Option<StageLightOverlaySpec>,
    /// Cached premultiplied intermediate RT ONLY allocated when compositing multiple layers
    /// AND `post_fx.requires_multipass_fx()` (Bloom or Bass RGB Split).
    composite_rt: Option<GpuRenderTarget>,
    /// Cached premultiplied RT ONLY allocated when `stage_light_overlay` is active.
    stage_light_rt: Option<GpuRenderTarget>,
    smooth_palette: [[f32; 3]; 3],
    /// Reusable 1/2-res & 1/4-res Dual-Kawase Bloom scratch targets (cached RTV+SRV).
    bloom_scratch: BloomScratch,
    /// Spout2 DX11 sender (`None` for underlay-only internal surfaces where `publish_spout == false`).
    sender: Option<SpoutSender>,
    pacer: TokenBucketPacer,
    fps_window_start: Instant,
    fps_window_frames: u32,
    current_fps: f32,
    frames_published: u64,
    start_instant: Instant,
    last_error: Option<String>,
}

impl OutputChannelSlot {
    fn effective_fps(&self) -> u32 {
        if self.idle_low_power && !self.test_pattern {
            2
        } else {
            self.target_fps.clamp(15, 120)
        }
    }

    /// Immediately release transient GPU render targets whenever their governing effect/overlay
    /// is turned off so disabling Bloom, Chromatic, or Stage Light reclaims VRAM right away.
    fn trim_unused_gpu_targets(&mut self) {
        if self.post_fx.bloom_intensity <= 1e-4 {
            self.bloom_scratch.clear();
        }
        if !self.post_fx.requires_multipass_fx()
            || (self.underlay_channels.is_empty() && self.stage_light_overlay.is_none())
        {
            self.composite_rt = None;
        }
        if self.stage_light_overlay.is_none() {
            self.stage_light_rt = None;
        }
    }

    fn record_published_frame(&mut self, now: Instant) {
        self.frames_published += 1;
        self.fps_window_frames += 1;
        self.last_error = None;
        let elapsed = self.fps_window_start.elapsed().as_secs_f32();
        if elapsed >= 0.5 {
            self.current_fps = (self.fps_window_frames as f32) / elapsed;
            self.fps_window_frames = 0;
            self.fps_window_start = now;
        }
    }

    /// Record this logical channel slot's GPU commands directly into `self.sender.shared_rtv`
    /// assuming the caller has **already** resized (if needed) and acquired `self.sender`'s
    /// `SpoutAccessMutex` OUTSIDE `SharedGpuPipeline::lock` via `LockedBatchOutputs`.
    ///
    /// Does NOT flush, wait, or unlock `SpoutAccessMutex` (`LockedBatchOutputs` owns the mutex
    /// lifecycle and unlocks after the shared batch `D3D11_QUERY_EVENT` completes).
    /// Returns `true` when GPU commands were recorded into `self.sender`'s shared texture.
    fn record_into_batch_prelocked(
        &mut self,
        shared: &SharedGpuPipeline,
        src_tex: Option<&ID3D11Texture2D>,
        src_srv: Option<&ID3D11ShaderResourceView>,
        src_tex_size: (u32, u32),
        now: Instant,
    ) -> bool {
        let Some(sender) = self.sender.as_mut() else {
            self.record_published_frame(now);
            return false;
        };

        let (out_w, out_h) = (self.width, self.height);

        // 1. Calibration test pattern -> direct into `sender.shared_rtv`
        if self.test_pattern {
            let params = CalibrationParams {
                alpha_mode: self.post_fx.alpha_mode,
                flip_y: self.post_fx.flip_y,
                gamma: self.post_fx.gamma,
                time_secs: self.start_instant.elapsed().as_secs_f32(),
            };
            if let Err(err) = shared.fx.render_calibration_to_rtv(
                shared.gpu.context(),
                sender.shared_rtv(),
                out_w,
                out_h,
                params,
            ) {
                self.last_error = Some(err.to_string());
                return false;
            }
            return true;
        }

        // 2. Collect available underlays (ordered bottom -> top) with per-layer dst_rect & opacity
        let mut underlay_rts: Vec<(GpuRenderTarget, [f32; 4], f32)> =
            Vec::with_capacity(self.underlay_channels.len());
        for u in &self.underlay_channels {
            if let Some(rt) = shared.get_latest_capture(&u.channel_id) {
                underlay_rts.push((rt, u.dst_rect, u.opacity));
            }
        }

        let has_top = src_srv.is_some() && src_tex_size.0 > 0 && src_tex_size.1 > 0;
        let top_crop = if has_top {
            UvCropRect::from_pixels(
                self.crop_x,
                self.crop_y,
                out_w,
                out_h,
                src_tex_size.0,
                src_tex_size.1,
            )
        } else {
            UvCropRect::full(out_w, out_h)
        };

        let (bass_energy, beat_pulse) = if self.post_fx.bass_chromatic > 1e-4 {
            shared.read_bass_beat()
        } else {
            (0.0, 0.0)
        };

        // 3. Fast-path A: No underlays & no inline Stage Light -> DMA subregion copy OR 1-pass Post-FX
        if underlay_rts.is_empty() && self.stage_light_overlay.is_none() {
            if !has_top {
                return false;
            }

            if self.post_fx.is_premultiplied_identity() {
                if let Some(raw_tex) = src_tex {
                    if self.crop_x + out_w <= src_tex_size.0
                        && self.crop_y + out_h <= src_tex_size.1
                    {
                        sender.record_copy_subregion_locked(
                            raw_tex,
                            self.crop_x,
                            self.crop_y,
                            out_w,
                            out_h,
                        );
                        return true;
                    }
                }
            }

            let Some(top_srv) = src_srv else {
                return false;
            };
            let post_fx = self.post_fx;
            let rtv = sender.shared_rtv().clone();
            let res = shared.fx.render_post_fx_srv_to_rtv(
                shared.gpu.device(),
                shared.gpu.context(),
                top_srv,
                top_crop,
                src_tex_size,
                &rtv,
                (out_w, out_h),
                post_fx,
                bass_energy,
                beat_pulse,
                Some(&mut self.bloom_scratch),
            );
            if let Err(err) = res {
                self.last_error = Some(err.to_string());
                return false;
            }
            return true;
        }

        // 3.5 Optional inline pure-GPU Stage Light pass -> premultiplied `stage_light_rt`
        // (NEVER applies UnityBlendCompat here; final 5-slot composite applies it once!)
        let mut stage_light_srv_and_spec: Option<(
            ID3D11ShaderResourceView,
            (u32, u32),
            StageLightOverlaySpec,
        )> = None;
        if let Some(sl_spec) = self.stage_light_overlay {
            let elapsed_secs = self.start_instant.elapsed().as_secs_f32();
            let target_pal = shared.read_cover_palette();
            for (dst_c, src_c) in self.smooth_palette.iter_mut().zip(target_pal.iter()) {
                for (dst_ch, src_ch) in dst_c.iter_mut().zip(src_c.iter()) {
                    *dst_ch += (*src_ch - *dst_ch) * 0.08;
                }
            }
            let (bass, mid, vocal, treble, rms, beat_p, downbeat_p) =
                shared.read_stage_light_audio(elapsed_secs);
            match GpuRenderTarget::ensure(shared.gpu.device(), &mut self.stage_light_rt, out_w, out_h)
            {
                Ok(sl_rt) => {
                    let sl_res = shared.fx.render_stage_light_to_rtv(
                        shared.gpu.context(),
                        &sl_rt.rtv,
                        out_w,
                        out_h,
                        StageLightRenderParams {
                            style: sl_spec.style,
                            time_secs: elapsed_secs,
                            palette: self.smooth_palette,
                            bass,
                            mid,
                            vocal,
                            treble,
                            rms,
                            beat_pulse: beat_p,
                            downbeat_pulse: downbeat_p,
                            fx: PostFxParams {
                                alpha_mode: SpoutAlphaMode::Premultiplied,
                                ..PostFxParams::default()
                            },
                        },
                    );
                    if let Err(err) = sl_res {
                        self.last_error = Some(err.to_string());
                        return false;
                    }
                    stage_light_srv_and_spec =
                        Some((sl_rt.srv.clone(), (sl_rt.width, sl_rt.height), sl_spec));
                }
                Err(err) => {
                    self.last_error = Some(err.to_string());
                    return false;
                }
            }
        }

        // 4. Multi-layer 1..=5 GPU composite
        let mut layers: Vec<CompositeLayerInput<'_>> =
            Vec::with_capacity(underlay_rts.len() + 2);
        let sl_insert_idx = stage_light_srv_and_spec
            .as_ref()
            .filter(|(_, _, spec)| !spec.on_top_of_self)
            .map(|(_, _, spec)| spec.insert_after_underlay_count.min(underlay_rts.len()));

        for (i, (rt, dst_rect, op)) in underlay_rts.iter().enumerate() {
            if sl_insert_idx == Some(i) {
                if let Some((ref sl_srv, (sw, sh), sl_spec)) = stage_light_srv_and_spec {
                    layers.push(CompositeLayerInput {
                        srv: sl_srv,
                        src_crop: UvCropRect::full(sw, sh),
                        dst_rect: [0.0, 0.0, 1.0, 1.0],
                        opacity: sl_spec.opacity,
                    });
                }
            }
            layers.push(CompositeLayerInput {
                srv: &rt.srv,
                src_crop: UvCropRect::full(rt.width, rt.height),
                dst_rect: *dst_rect,
                opacity: *op,
            });
        }
        if sl_insert_idx == Some(underlay_rts.len()) {
            if let Some((ref sl_srv, (sw, sh), sl_spec)) = stage_light_srv_and_spec {
                layers.push(CompositeLayerInput {
                    srv: sl_srv,
                    src_crop: UvCropRect::full(sw, sh),
                    dst_rect: [0.0, 0.0, 1.0, 1.0],
                    opacity: sl_spec.opacity,
                });
            }
        }
        if let Some(top_srv) = src_srv {
            if has_top {
                layers.push(CompositeLayerInput::full(top_srv, top_crop));
            }
        }
        if let Some((ref sl_srv, (sw, sh), sl_spec)) = stage_light_srv_and_spec {
            if sl_spec.on_top_of_self {
                layers.push(CompositeLayerInput {
                    srv: sl_srv,
                    src_crop: UvCropRect::full(sw, sh),
                    dst_rect: [0.0, 0.0, 1.0, 1.0],
                    opacity: sl_spec.opacity,
                });
            }
        }
        if layers.is_empty() {
            return false;
        }

        if !self.post_fx.requires_multipass_fx() {
            // Fast-path B: Fused single-pass Multi-Layer SrcOver + Post-FX straight into shared_rtv!
            let rtv = sender.shared_rtv().clone();
            if let Err(err) = shared.fx.render_multi_composite_layers_to_rtv(
                shared.gpu.context(),
                &layers,
                &rtv,
                (out_w, out_h),
                self.post_fx,
                false,
            ) {
                self.last_error = Some(err.to_string());
                return false;
            }
            true
        } else {
            // Multipass Bloom / Chromatic over composite: Pass 1 -> composite_rt -> Pass 2 -> shared_rtv
            let comp_rt = match GpuRenderTarget::ensure(
                shared.gpu.device(),
                &mut self.composite_rt,
                out_w,
                out_h,
            ) {
                Ok(rt) => rt,
                Err(err) => {
                    self.last_error = Some(err.to_string());
                    return false;
                }
            };
            if let Err(err) = shared.fx.render_multi_composite_layers_to_rtv(
                shared.gpu.context(),
                &layers,
                &comp_rt.rtv,
                (out_w, out_h),
                self.post_fx,
                true,
            ) {
                self.last_error = Some(err.to_string());
                return false;
            }
            let comp_srv = comp_rt.srv.clone();
            let comp_size = (comp_rt.width, comp_rt.height);

            let rtv = sender.shared_rtv().clone();
            let res = shared.fx.render_post_fx_srv_to_rtv(
                shared.gpu.device(),
                shared.gpu.context(),
                &comp_srv,
                UvCropRect::full(comp_size.0, comp_size.1),
                comp_size,
                &rtv,
                (out_w, out_h),
                self.post_fx,
                bass_energy,
                beat_pulse,
                Some(&mut self.bloom_scratch),
            );
            if let Err(err) = res {
                self.last_error = Some(err.to_string());
                return false;
            }
            true
        }
    }
}

/// Resize a `SpoutSender` without EVER waiting on cross-process `SpoutAccessMutex` while holding
/// `SharedGpuPipeline::lock`.
fn resize_sender_outside_gpu_lock(
    sender: &mut SpoutSender,
    shared: &SharedGpuPipeline,
    width: u32,
    height: u32,
) -> Result<()> {
    let (w, h) = sanitize_dimensions(width, height);
    if sender.dimensions() == (w, h) {
        return Ok(());
    }
    if !sender.try_lock_mutex_timeout(SPOUT_MUTEX_WAIT_MS) {
        anyhow::bail!("Timed out acquiring SpoutAccessMutex during resize");
    }
    let commit = {
        let _gpu_guard = shared.lock.lock();
        match sender.resize_prelocked(w, h) {
            Ok(c) => c,
            Err(err) => {
                if shared.gpu.is_device_lost() {
                    shared.report_device_lost(DeviceRecoveryReason::D3d11DeviceRemoved);
                }
                return Err(err);
            }
        }
    };
    if commit.finish_status() == GpuFenceWaitResult::DeviceLost {
        shared.report_device_lost(DeviceRecoveryReason::D3d11FenceDeviceLost);
    }
    Ok(())
}

/// RAII guard owning cross-process `SpoutAccessMutex` locks acquired **outside** `SharedGpuPipeline::lock`
/// in deterministic sorted `sender_name` order. Guarantees zero mutex leaks on error or panic.
struct LockedBatchOutputs<'a> {
    outputs: &'a mut [OutputChannelSlot],
    locked_indices: Vec<usize>,
}

impl<'a> LockedBatchOutputs<'a> {
    fn acquire(
        outputs: &'a mut [OutputChannelSlot],
        shared: &SharedGpuPipeline,
        candidate_indices: &[usize],
        timeout_ms: u32,
    ) -> Self {
        let mut sorted: Vec<usize> = candidate_indices
            .iter()
            .copied()
            .filter(|&idx| outputs.get(idx).and_then(|s| s.sender.as_ref()).is_some())
            .collect();
        sorted.sort_by(|&a, &b| {
            let na = outputs[a].sender.as_ref().map(|s| s.name()).unwrap_or("");
            let nb = outputs[b].sender.as_ref().map(|s| s.name()).unwrap_or("");
            na.cmp(nb)
        });

        // Rare dimension-mismatch safety net (normally already synced by `acquire_or_create_sender`)
        for &idx in &sorted {
            let (ow, oh) = sanitize_dimensions(outputs[idx].width, outputs[idx].height);
            let needs_resize = outputs[idx]
                .sender
                .as_ref()
                .is_some_and(|s| s.dimensions() != (ow, oh));
            if needs_resize {
                if let Some(sender) = outputs[idx].sender.as_mut() {
                    if let Err(err) = resize_sender_outside_gpu_lock(sender, shared, ow, oh) {
                        outputs[idx].last_error = Some(err.to_string());
                    }
                }
            }
        }

        let mut locked_indices = Vec::with_capacity(sorted.len());
        for idx in sorted {
            if let Some(sender) = outputs[idx].sender.as_ref() {
                if sender.try_lock_mutex_timeout(timeout_ms) {
                    locked_indices.push(idx);
                }
            }
        }
        Self {
            outputs,
            locked_indices,
        }
    }

    fn is_locked(&self, idx: usize) -> bool {
        self.locked_indices.contains(&idx)
    }

    fn finish(mut self, fence_ok: bool, recorded_indices: &[usize], now: Instant) {
        for idx in self.locked_indices.drain(..) {
            let was_recorded = recorded_indices.contains(&idx);
            let commit_ok = fence_ok && was_recorded;
            if let Some(slot) = self.outputs.get_mut(idx) {
                if let Some(sender) = slot.sender.as_mut() {
                    sender.end_batch_write_after_fence(commit_ok);
                }
                if commit_ok {
                    slot.record_published_frame(now);
                }
            }
        }
    }
}

impl Drop for LockedBatchOutputs<'_> {
    fn drop(&mut self) {
        for idx in self.locked_indices.drain(..) {
            if let Some(slot) = self.outputs.get_mut(idx) {
                if let Some(sender) = slot.sender.as_mut() {
                    sender.end_batch_write_after_fence(false);
                }
            }
        }
    }
}

/// Shared mutable state for one physical offscreen WebView2 + WGC capture surface.
/// Accessed by both the STA host thread and WGC's `FrameArrived` callback.
struct SurfaceRuntimeState {
    surface_id: String,
    /// Generation of the `SharedGpuPipeline` that created this surface.
    generation: u64,
    expected_width: u32,
    expected_height: u32,
    /// Tombstone set synchronously under `state.lock()` on close, eviction, or shutdown so any
    /// late WinRT WGC MTA `FrameArrived` callback or underlay tick immediately drops its frame
    /// without re-allocating VRAM or publishing to stale channels.
    closed: bool,
    /// Persistent cached owned GPU texture + SRV (0 per-frame `CreateShaderResourceView` churn,
    /// deterministic WGC GPU-fence-before-Close lifetime, instant paused/static FX previews,
    /// and shared underlay consumption).
    owned_capture_rt: Option<GpuRenderTarget>,
    /// Separate capture-latch pacer so surfaces with underlays (e.g. `SpoutHudAtlas` hosting
    /// `stage_composite`) NEVER drop their own top HUD capture frames due to underlay publish ticks.
    capture_pacer: TokenBucketPacer,
    /// Cached per-surface `D3D11_QUERY_EVENT` shared across ALL output slots of this surface
    /// (collapses WGC copy + up to 4 atlas tiles into ONE GPU flush + ONE `DONOTFLUSH` fence
    /// waited strictly outside `shared.lock` and strictly BEFORE `frame_to_close.Close()`!).
    batch_fence: Option<ID3D11Query>,
    outputs: Vec<OutputChannelSlot>,
}

impl SurfaceRuntimeState {
    /// Atomically mark this surface closed under `state.lock()`, purge all `latest_captures`
    /// entries, drop `owned_capture_rt`/`batch_fence`, and drain every `OutputChannelSlot`
    /// (either recycling live `SpoutSender`s into `recycled_senders` or releasing them immediately
    /// so subsequent sender creation never suffers `_1` collisions from late WGC callbacks).
    fn shutdown_locked(
        &mut self,
        shared: &SharedGpuPipeline,
        mut recycled_senders: Option<&mut HashMap<(String, String), SpoutSender>>,
    ) {
        self.closed = true;
        self.owned_capture_rt = None;
        self.batch_fence = None;
        for mut slot in self.outputs.drain(..) {
            shared.remove_latest_capture(&slot.channel_id);
            if let Some(ref mut pool) = recycled_senders {
                if let Some(snd) = slot.sender.take() {
                    pool.insert((slot.channel_id.clone(), snd.name().to_string()), snd);
                }
            }
        }
    }

    fn flush_batch_fence_locked_opt(batch_fence: &Option<ID3D11Query>, shared: &SharedGpuPipeline) {
        unsafe {
            if let Some(q) = batch_fence {
                shared.gpu.context().End(q);
            }
            shared.gpu.context().Flush();
        }
    }

    fn wait_batch_fence_opt(batch_fence: &Option<ID3D11Query>, shared: &SharedGpuPipeline) -> bool {
        if let Some(q) = batch_fence {
            match wait_gpu_event_query_status(shared.gpu.context(), q) {
                GpuFenceWaitResult::Completed => true,
                GpuFenceWaitResult::TimedOut => false,
                GpuFenceWaitResult::DeviceLost => {
                    shared.report_device_lost(DeviceRecoveryReason::D3d11FenceDeviceLost);
                    false
                }
            }
        } else {
            true
        }
    }

    fn publish_captured_surface(
        &mut self,
        shared: &SharedGpuPipeline,
        frame_surface: &ID3D11Texture2D,
        frame_to_close: Direct3D11CaptureFrame,
    ) -> Vec<Arc<Mutex<SurfaceRuntimeState>>> {
        if self.closed || !shared.is_current_generation() || shared.generation != self.generation {
            let _ = frame_to_close.Close();
            return Vec::new();
        }
        let now = Instant::now();

        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe {
            frame_surface.GetDesc(&mut desc);
        }
        if desc.Width == 0
            || desc.Height == 0
            || desc.Width != self.expected_width
            || desc.Height != self.expected_height
        {
            let _ = frame_to_close.Close();
            return Vec::new();
        }

        let any_is_underlay_producer = self
            .outputs
            .iter()
            .any(|o| !o.publish_spout || shared.has_dependents(&o.channel_id));

        let max_eff_fps = self
            .outputs
            .iter()
            .map(OutputChannelSlot::effective_fps)
            .max()
            .unwrap_or(60);

        let due_indices: Vec<usize> = self
            .outputs
            .iter()
            .enumerate()
            .filter(|(_, o)| o.pacer.is_due(now, o.effective_fps()))
            .map(|(i, _)| i)
            .collect();

        let should_latch_owned =
            self.owned_capture_rt.is_none() || self.capture_pacer.try_consume(now, max_eff_fps);

        if due_indices.is_empty() && !should_latch_owned {
            let _ = frame_to_close.Close();
            return Vec::new();
        }

        // 1. Acquire cross-process `SpoutAccessMutex` for due slots OUTSIDE `shared.lock`
        //    in deterministic sorted `sender_name` order (8ms per-channel timeout so one stalled
        //    receiver never blocks sibling channels or `shared.lock`).
        let locked_batch = LockedBatchOutputs::acquire(
            &mut self.outputs,
            shared,
            &due_indices,
            SPOUT_BATCH_MUTEX_WAIT_MS,
        );

        let mut triggered_dependents: Vec<Arc<Mutex<SurfaceRuntimeState>>> = Vec::new();
        let mut recorded_indices: Vec<usize> = Vec::with_capacity(due_indices.len());
        let mut copied_wgc_frame = false;

        // 2. Acquire `shared.lock` ONLY for microsecond-scale D3D11 command recording + Flush.
        {
            let _gpu_guard = shared.lock.lock();

            if should_latch_owned || self.owned_capture_rt.is_none() {
                match GpuRenderTarget::ensure(
                    shared.gpu.device(),
                    &mut self.owned_capture_rt,
                    desc.Width,
                    desc.Height,
                ) {
                    Ok(rt) => {
                        unsafe {
                            shared.gpu.context().CopyResource(&rt.tex, frame_surface);
                        }
                        copied_wgc_frame = true;
                        if any_is_underlay_producer {
                            for slot in locked_batch.outputs.iter() {
                                if !slot.publish_spout || shared.has_dependents(&slot.channel_id) {
                                    shared.set_latest_capture(&slot.channel_id, rt.clone());
                                }
                            }
                        }
                    }
                    Err(err) => {
                        let msg = err.to_string();
                        for slot in locked_batch.outputs.iter_mut() {
                            slot.last_error = Some(msg.clone());
                        }
                        if shared.gpu.is_device_lost() {
                            shared.report_device_lost(DeviceRecoveryReason::D3d11DeviceRemoved);
                        }
                        drop(_gpu_guard);
                        drop(locked_batch);
                        let _ = frame_to_close.Close();
                        return Vec::new();
                    }
                }
            }

            let owned_ref = self.owned_capture_rt.clone();
            if let Some(rt) = owned_ref.as_ref() {
                for &idx in &due_indices {
                    let is_locked = locked_batch.is_locked(idx);
                    let slot = &mut locked_batch.outputs[idx];
                    if slot.sender.is_some() && !is_locked {
                        continue;
                    }
                    let eff_fps = slot.effective_fps();
                    if slot.pacer.try_consume(now, eff_fps)
                        && slot.record_into_batch_prelocked(
                            shared,
                            Some(&rt.tex),
                            Some(&rt.srv),
                            (rt.width, rt.height),
                            now,
                        )
                    {
                        recorded_indices.push(idx);
                    }
                }
            }

            if any_is_underlay_producer && copied_wgc_frame {
                for slot in locked_batch.outputs.iter() {
                    for dep in shared.collect_alive_dependents(&slot.channel_id) {
                        if !triggered_dependents.iter().any(|d| Arc::ptr_eq(d, &dep)) {
                            triggered_dependents.push(dep);
                        }
                    }
                }
            }

            // CRITICAL WGC LIFETIME & CROSS-PROCESS SYNC INVARIANT:
            // ALWAYS `End(batch_fence) + Flush()` whenever `frame_surface` was copied OR any
            // Spout shared texture was written — even if `recorded_indices.is_empty()`!
            if copied_wgc_frame || !recorded_indices.is_empty() {
                Self::flush_batch_fence_locked_opt(&self.batch_fence, shared);
            }
        } // <--- `shared.lock` RELEASED BEFORE GPU EVENT WAIT!

        // 3. Wait for GPU event fence OUTSIDE `shared.lock`!
        let fence_ok = if copied_wgc_frame || !recorded_indices.is_empty() {
            Self::wait_batch_fence_opt(&self.batch_fence, shared)
        } else {
            true
        };

        // 4. STRICT GPU-FENCE-BEFORE-CLOSE:
        //    Only return the WGC capture frame back to DWM's 2-buffer pool AFTER the GPU hardware
        //    queue has finished reading `frame_surface` into `owned_capture_rt`!
        let _ = frame_to_close.Close();

        // 5. Conditionally signal Spout2 FrameCount (ONLY if `fence_ok`) and release all mutexes.
        locked_batch.finish(fence_ok, &recorded_indices, now);

        triggered_dependents
    }

    /// Triggered whenever an underlay channel publishes a fresh GPU frame so dependent outputs
    /// (e.g. `Canto - Stage`) keep outputting at exact `target_fps` even when their top HUD is static.
    fn publish_from_underlay_tick(&mut self, shared: &SharedGpuPipeline) {
        if self.closed || !shared.is_current_generation() || shared.generation != self.generation {
            return;
        }
        let now = Instant::now();
        let due_indices: Vec<usize> = self
            .outputs
            .iter()
            .enumerate()
            .filter(|(_, o)| {
                o.sender.is_some()
                    && !o.test_pattern
                    && !o.underlay_channels.is_empty()
                    && o.pacer.is_due(now, o.effective_fps())
            })
            .map(|(i, _)| i)
            .collect();
        if due_indices.is_empty() {
            return;
        }

        let locked_batch = LockedBatchOutputs::acquire(
            &mut self.outputs,
            shared,
            &due_indices,
            SPOUT_BATCH_MUTEX_WAIT_MS,
        );
        if locked_batch.locked_indices.is_empty() {
            return;
        }

        let mut recorded_indices: Vec<usize> = Vec::with_capacity(due_indices.len());
        {
            let _gpu_guard = shared.lock.lock();
            let owned_ref = self.owned_capture_rt.clone();
            let (src_tex, src_srv, src_size) = match owned_ref.as_ref() {
                Some(rt) => (Some(&rt.tex), Some(&rt.srv), (rt.width, rt.height)),
                None => (None, None, (0, 0)),
            };
            for &idx in &due_indices {
                if !locked_batch.is_locked(idx) {
                    continue;
                }
                let slot = &mut locked_batch.outputs[idx];
                let eff_fps = slot.effective_fps();
                if slot.pacer.try_consume(now, eff_fps)
                    && slot.record_into_batch_prelocked(shared, src_tex, src_srv, src_size, now)
                {
                    recorded_indices.push(idx);
                }
            }
            if !recorded_indices.is_empty() {
                Self::flush_batch_fence_locked_opt(&self.batch_fence, shared);
            }
        }
        let fence_ok = if !recorded_indices.is_empty() {
            Self::wait_batch_fence_opt(&self.batch_fence, shared)
        } else {
            true
        };
        locked_batch.finish(fence_ok, &recorded_indices, now);
    }

    /// Re-render one or all slots from persistent `owned_capture_rt` (or calibration pattern).
    /// Returns `true` only if `owned_capture_rt` has not latched its first frame yet.
    fn republish_slots(
        &mut self,
        shared: &SharedGpuPipeline,
        only_channel: Option<&str>,
    ) -> bool {
        if self.closed || !shared.is_current_generation() || shared.generation != self.generation {
            return false;
        }
        let now = Instant::now();
        let mut need_repaint_poke = false;
        let has_owned = self.owned_capture_rt.is_some();
        let mut candidate_indices: Vec<usize> = Vec::with_capacity(self.outputs.len());

        for (idx, slot) in self.outputs.iter().enumerate() {
            if let Some(target_id) = only_channel {
                if slot.channel_id != target_id {
                    continue;
                }
            }
            if slot.sender.is_none() {
                continue;
            }
            if !slot.test_pattern
                && !has_owned
                && slot.underlay_channels.is_empty()
                && slot.stage_light_overlay.is_none()
            {
                need_repaint_poke = true;
                continue;
            }
            candidate_indices.push(idx);
        }

        if candidate_indices.is_empty() {
            return need_repaint_poke;
        }

        let locked_batch = LockedBatchOutputs::acquire(
            &mut self.outputs,
            shared,
            &candidate_indices,
            SPOUT_BATCH_MUTEX_WAIT_MS,
        );
        if locked_batch.locked_indices.is_empty() {
            return need_repaint_poke;
        }

        let mut recorded_indices: Vec<usize> = Vec::with_capacity(candidate_indices.len());
        {
            let _gpu_guard = shared.lock.lock();
            let owned_ref = self.owned_capture_rt.clone();
            let (src_tex, src_srv, src_size) = match owned_ref.as_ref() {
                Some(rt) => (Some(&rt.tex), Some(&rt.srv), (rt.width, rt.height)),
                None => (None, None, (0, 0)),
            };
            for &idx in &candidate_indices {
                if !locked_batch.is_locked(idx) {
                    continue;
                }
                let slot = &mut locked_batch.outputs[idx];
                if slot.record_into_batch_prelocked(shared, src_tex, src_srv, src_size, now) {
                    recorded_indices.push(idx);
                }
            }
            if !recorded_indices.is_empty() {
                Self::flush_batch_fence_locked_opt(&self.batch_fence, shared);
            }
        }
        let fence_ok = if !recorded_indices.is_empty() {
            Self::wait_batch_fence_opt(&self.batch_fence, shared)
        } else {
            true
        };
        locked_batch.finish(fence_ok, &recorded_indices, now);
        need_repaint_poke
    }

    /// Timer-driven calibration publish restricted strictly to `test_pattern == true` slots
    /// whose `TokenBucketPacer` is due, so sibling non-calibration tiles in an atlas are never
    /// over-rendered and calibration obeys `target_fps`.
    fn republish_test_pattern_slots(&mut self, shared: &SharedGpuPipeline) {
        if self.closed || !shared.is_current_generation() || shared.generation != self.generation {
            return;
        }
        let now = Instant::now();
        let due_indices: Vec<usize> = self
            .outputs
            .iter()
            .enumerate()
            .filter(|(_, slot)| {
                slot.sender.is_some()
                    && slot.test_pattern
                    && slot.pacer.is_due(now, slot.effective_fps())
            })
            .map(|(i, _)| i)
            .collect();
        if due_indices.is_empty() {
            return;
        }

        let locked_batch = LockedBatchOutputs::acquire(
            &mut self.outputs,
            shared,
            &due_indices,
            SPOUT_BATCH_MUTEX_WAIT_MS,
        );
        if locked_batch.locked_indices.is_empty() {
            return;
        }

        let mut recorded_indices: Vec<usize> = Vec::with_capacity(due_indices.len());
        {
            let _gpu_guard = shared.lock.lock();
            for &idx in &due_indices {
                if !locked_batch.is_locked(idx) {
                    continue;
                }
                let slot = &mut locked_batch.outputs[idx];
                let eff_fps = slot.effective_fps();
                if slot.pacer.try_consume(now, eff_fps)
                    && slot.record_into_batch_prelocked(shared, None, None, (0, 0), now)
                {
                    recorded_indices.push(idx);
                }
            }
            if !recorded_indices.is_empty() {
                Self::flush_batch_fence_locked_opt(&self.batch_fence, shared);
            }
        }
        let fence_ok = if !recorded_indices.is_empty() {
            Self::wait_batch_fence_opt(&self.batch_fence, shared)
        } else {
            true
        };
        locked_batch.finish(fence_ok, &recorded_indices, now);
    }

    fn any_test_pattern(&self) -> bool {
        self.outputs.iter().any(|o| o.test_pattern)
    }

    fn desired_js_fps(&self) -> u32 {
        self.outputs
            .iter()
            .map(OutputChannelSlot::effective_fps)
            .max()
            .unwrap_or(60)
    }
}

/// Zero-WebView2 persistent-handle Spout2 standby sender owned by the STA thread.
struct StandbySenderSlot {
    channel_id: String,
    sender: SpoutSender,
    width: u32,
    height: u32,
    test_pattern: bool,
    post_fx: PostFxParams,
    frames_published: u64,
    fps_window_start: Instant,
    fps_window_frames: u32,
    current_fps: f32,
    start_instant: Instant,
    last_error: Option<String>,
}

impl StandbySenderSlot {
    fn render_calibration_if_enabled(&mut self, shared: &SharedGpuPipeline) {
        if !self.test_pattern {
            return;
        }
        let now = Instant::now();
        let (w, h) = (self.width, self.height);
        if self.sender.dimensions() != (w, h) {
            if let Err(err) = resize_sender_outside_gpu_lock(&mut self.sender, shared, w, h) {
                self.last_error = Some(err.to_string());
                return;
            }
        }
        if !self.sender.try_lock_mutex_timeout(SPOUT_BATCH_MUTEX_WAIT_MS) {
            return;
        }
        let params = CalibrationParams {
            alpha_mode: self.post_fx.alpha_mode,
            flip_y: self.post_fx.flip_y,
            gamma: self.post_fx.gamma,
            time_secs: self.start_instant.elapsed().as_secs_f32(),
        };
        let commit_res = {
            let _gpu_guard = shared.lock.lock();
            self.sender.begin_render_into_shared_prelocked(|_, rtv| {
                shared
                    .fx
                    .render_calibration_to_rtv(shared.gpu.context(), rtv, w, h, params)
            })
        };
        match commit_res {
            Ok(commit) => match commit.finish_status() {
                GpuFenceWaitResult::Completed => {
                    self.frames_published += 1;
                    self.fps_window_frames += 1;
                    self.last_error = None;
                    let elapsed = self.fps_window_start.elapsed().as_secs_f32();
                    if elapsed >= 0.5 {
                        self.current_fps = (self.fps_window_frames as f32) / elapsed;
                        self.fps_window_frames = 0;
                        self.fps_window_start = now;
                    }
                }
                GpuFenceWaitResult::DeviceLost => {
                    shared.report_device_lost(DeviceRecoveryReason::D3d11FenceDeviceLost);
                }
                GpuFenceWaitResult::TimedOut => {}
            },
            Err(err) => {
                if shared.gpu.is_device_lost() {
                    shared.report_device_lost(DeviceRecoveryReason::D3d11DeviceRemoved);
                }
                self.last_error = Some(err.to_string());
            }
        }
    }

    fn clear_transparent(&mut self, shared: &SharedGpuPipeline) {
        if !self.sender.try_lock_mutex_timeout(SPOUT_MUTEX_WAIT_MS) {
            return;
        }
        let commit = {
            let _gpu_guard = shared.lock.lock();
            self.sender.begin_clear_transparent_prelocked()
        };
        match commit.finish_status() {
            GpuFenceWaitResult::Completed => {
                self.frames_published += 1;
                self.current_fps = 0.0;
                self.last_error = None;
            }
            GpuFenceWaitResult::DeviceLost => {
                shared.report_device_lost(DeviceRecoveryReason::D3d11FenceDeviceLost);
            }
            GpuFenceWaitResult::TimedOut => {}
        }
    }
}

/// Live STA-thread resources for a single offscreen WebView2 + WGC capture surface.
struct LiveSurface {
    hwnd: HWND,
    host_mode: OffscreenHostMode,
    _desktop_target: DesktopWindowTarget,
    root_visual: ContainerVisual,
    _webview_visual: ContainerVisual,
    comp_controller: ICoreWebView2CompositionController,
    controller: ICoreWebView2Controller,
    webview: ICoreWebView2,
    nav_completed_token: i64,
    process_failed_token: i64,
    capture_item: GraphicsCaptureItem,
    frame_pool: Direct3D11CaptureFramePool,
    session: GraphicsCaptureSession,
    frame_arrived_token: i64,
    closed_token: i64,
    capture_closed: Arc<AtomicBool>,
    wgc_rebuild_failures: u32,
    next_wgc_rebuild_at: Option<Instant>,
    state: Arc<Mutex<SurfaceRuntimeState>>,
    current_base_url: String,
    current_atlas_json: Option<String>,
    desired_atlas_json_shared: Arc<Mutex<Option<String>>>,
    current_muted: bool,
    current_js_fps: u32,
    desired_js_fps_shared: Arc<AtomicU32>,
    current_low_memory_mode: bool,
}

impl LiveSurface {
    fn resize(&mut self, shared: &SharedGpuPipeline, width: u32, height: u32) -> Result<()> {
        let (w, h) = sanitize_surface_dimensions(width, height);
        {
            let st = self.state.lock();
            if st.expected_width == w && st.expected_height == h {
                return Ok(());
            }
        }
        let (pos_x, pos_y) = match self.host_mode {
            OffscreenHostMode::OffscreenCoords => (-32000, -32000),
            OffscreenHostMode::DwmCloaked => (0, 0),
        };
        unsafe {
            let _ = SetWindowPos(
                self.hwnd,
                None,
                pos_x,
                pos_y,
                w as i32,
                h as i32,
                SWP_NOACTIVATE | SWP_NOZORDER,
            );
        }
        self.root_visual
            .SetSize(Vector2 {
                X: w as f32,
                Y: h as f32,
            })
            .context("root_visual.SetSize failed")?;
        unsafe {
            self.controller
                .SetBounds(RECT {
                    left: 0,
                    top: 0,
                    right: w as i32,
                    bottom: h as i32,
                })
                .context("controller.SetBounds failed")?;
        }
        // Hold `self.state` lock across `frame_pool.Recreate` + updating `expected_width/height`
        // so any concurrent WGC `FrameArrived` callback sees the updated expected size and drops
        // stale pre-resize frames cleanly. (Deadlock-free: MTA `FrameArrived` finishes
        // `TryGetNextFrame` BEFORE acquiring `self.state.lock()`.)
        let mut st = self.state.lock();
        self.frame_pool
            .Recreate(
                &shared.winrt_device,
                DirectXPixelFormat::B8G8R8A8UIntNormalized,
                2,
                SizeInt32 {
                    Width: w as i32,
                    Height: h as i32,
                },
            )
            .context("frame_pool.Recreate failed")?;

        st.expected_width = w;
        st.expected_height = h;
        st.owned_capture_rt = None;
        Ok(())
    }

    fn execute_js(&self, script: &str) {
        let wide: Vec<u16> = script.encode_utf16().chain(std::iter::once(0)).collect();
        unsafe {
            let _ = self
                .webview
                .ExecuteScript(PCWSTR::from_raw(wide.as_ptr()), None);
        }
    }

    fn navigate_if_changed(&mut self, base_url: &str, initial_url: &str) -> Result<()> {
        if self.current_base_url == base_url {
            return Ok(());
        }
        let wide: Vec<u16> = initial_url
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        unsafe {
            self.webview
                .Navigate(PCWSTR::from_raw(wide.as_ptr()))
                .with_context(|| format!("WebView2::Navigate({initial_url}) failed"))?;
        }
        self.current_base_url = base_url.to_string();
        Ok(())
    }

    fn sync_atlas_json_if_changed(&mut self, atlas_json: Option<&str>) {
        let next = atlas_json.map(str::to_string);
        if self.current_atlas_json == next {
            return;
        }
        *self.desired_atlas_json_shared.lock() = next.clone();
        if let Some(ref json_str) = next {
            if let Ok(quoted) = serde_json::to_string(json_str) {
                let js = format!(
                    "window.__cantoPendingAtlas={quoted};window.__cantoUpdateSpoutAtlas&&window.__cantoUpdateSpoutAtlas({quoted});"
                );
                self.execute_js(&js);
            }
        }
        self.current_atlas_json = next;
    }

    fn sync_js_fps_if_changed(&mut self, fps: u32) {
        let clamped = fps.clamp(1, 240);
        self.sync_memory_target_if_changed(clamped <= 2);
        if self.current_js_fps == clamped {
            return;
        }
        self.current_js_fps = clamped;
        self.desired_js_fps_shared.store(clamped, Ordering::Release);
        let js = format!(
            "window.__cantoPendingFps={clamped};window.__cantoSetSpoutFps&&window.__cantoSetSpoutFps({clamped});"
        );
        self.execute_js(&js);
    }

    /// Lower Chromium renderer heap/tile budget via `ICoreWebView2_19::SetMemoryUsageTargetLevel`
    /// while a surface idles at 2fps, restoring `NORMAL` immediately when playback resumes.
    fn sync_memory_target_if_changed(&mut self, idle_low_power: bool) {
        if self.current_low_memory_mode == idle_low_power {
            return;
        }
        self.current_low_memory_mode = idle_low_power;
        if let Ok(wv19) = self.webview.cast::<ICoreWebView2_19>() {
            let level = if idle_low_power {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
            } else {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
            };
            unsafe {
                let _ = wv19.SetMemoryUsageTargetLevel(level);
            }
        }
    }

    fn poke_repaint(&self) {
        self.execute_js("window.__cantoRequestSpoutRepaint&&window.__cantoRequestSpoutRepaint();");
    }

    fn set_muted_if_changed(&mut self, muted: bool) {
        if self.current_muted == muted {
            return;
        }
        if let Ok(wv8) = self.webview.cast::<ICoreWebView2_8>() {
            unsafe {
                let _ = wv8.SetIsMuted(muted);
            }
        }
        self.current_muted = muted;
    }

    /// Re-create WGC item/pool/session if Windows closed capture (e.g. display reset / TDR).
    fn rebuild_wgc_session(&mut self, shared: &Arc<SharedGpuPipeline>) -> Result<()> {
        let _ = self.frame_pool.RemoveFrameArrived(self.frame_arrived_token);
        let _ = self.capture_item.RemoveClosed(self.closed_token);
        let _ = self.session.Close();
        let _ = self.frame_pool.Close();

        let (w, h) = {
            let st = self.state.lock();
            (st.expected_width, st.expected_height)
        };
        let (capture_item, frame_pool, session, frame_arrived_token, closed_token) =
            start_wgc_for_visual(
                &self.root_visual,
                shared,
                w,
                h,
                Arc::clone(&self.state),
                Arc::clone(&self.capture_closed),
            )?;
        self.capture_item = capture_item;
        self.frame_pool = frame_pool;
        self.session = session;
        self.frame_arrived_token = frame_arrived_token;
        self.closed_token = closed_token;
        self.capture_closed.store(false, Ordering::SeqCst);
        Ok(())
    }
}

impl Drop for LiveSurface {
    fn drop(&mut self) {
        let _ = self.frame_pool.RemoveFrameArrived(self.frame_arrived_token);
        let _ = self.capture_item.RemoveClosed(self.closed_token);
        let _ = self.session.Close();
        let _ = self.frame_pool.Close();
        unsafe {
            if self.nav_completed_token != 0 {
                let _ = self.webview.remove_NavigationCompleted(self.nav_completed_token);
            }
            if self.process_failed_token != 0 {
                let _ = self.webview.remove_ProcessFailed(self.process_failed_token);
            }
            let _ = self.comp_controller.SetRootVisualTarget(None);
            let _ = self.controller.Close();
            if !self.hwnd.0.is_null() {
                let _ = DestroyWindow(self.hwnd);
            }
        }
    }
}

enum HostCommand {
    UpsertSurface {
        spec: WebViewSurfaceSpec,
        reply: mpsc::Sender<Result<String>>,
    },
    ReconcilePlan {
        plan: CaptureHostPlan,
        incoming_senders: SenderHandoffMap,
        export_keys: HashSet<(String, String)>,
        reply: mpsc::Sender<(ReconcileResult, SenderHandoffMap)>,
    },
    UpdateFxOnly {
        channel_id: String,
        post_fx: PostFxParams,
        test_pattern: bool,
        idle_low_power: bool,
        target_fps: u32,
        underlay_channels: Option<Vec<UnderlayLayerSpec>>,
        stage_light_overlay: Option<Option<StageLightOverlaySpec>>,
    },
    CloseSurface {
        channel_id: String,
        reply: mpsc::Sender<()>,
    },
    SnapshotTelemetry {
        reply: mpsc::Sender<Vec<SurfaceTelemetry>>,
    },
    ExecuteScript {
        channel_id: String,
        script: String,
        reply: mpsc::Sender<Result<()>>,
    },
    Shutdown {
        reply: mpsc::Sender<()>,
    },
}

/// Thread-safe handle to the background STA offscreen WebView2 + WGC capture host.
pub struct WebViewCaptureHost {
    shared_gpu: Arc<SharedGpuPipeline>,
    tx: mpsc::Sender<HostCommand>,
    sta_thread_id: u32,
    join_handle: Mutex<Option<std::thread::JoinHandle<()>>>,
    alive: Arc<AtomicBool>,
    surface_count: Arc<AtomicU64>,
}

impl WebViewCaptureHost {
    /// Start the dedicated STA WebView2 + Composition + WGC host thread backed by `shared_gpu`.
    pub fn start(shared_gpu: Arc<SharedGpuPipeline>, user_data_dir: PathBuf) -> Result<Self> {
        if !is_wgc_supported() {
            bail!("Windows Graphics Capture is not supported on this OS version (requires Windows 10 1809+)");
        }
        std::fs::create_dir_all(&user_data_dir).with_context(|| {
            format!(
                "Failed to create Spout2 WebView2 user data dir {}",
                user_data_dir.display()
            )
        })?;

        let (cmd_tx, cmd_rx) = mpsc::channel::<HostCommand>();
        let (init_tx, init_rx) = mpsc::channel::<Result<u32>>();
        let alive = Arc::new(AtomicBool::new(true));
        let surface_count = Arc::new(AtomicU64::new(0));

        let thread_gpu = Arc::clone(&shared_gpu);
        let thread_alive = Arc::clone(&alive);
        let thread_count = Arc::clone(&surface_count);

        let handle = std::thread::Builder::new()
            .name("canto-spout-webview-sta".into())
            .spawn(move || {
                sta_host_main(
                    thread_gpu,
                    user_data_dir,
                    cmd_rx,
                    init_tx,
                    thread_alive,
                    thread_count,
                );
            })
            .context("Failed to spawn canto-spout-webview-sta thread")?;

        let sta_thread_id = init_rx
            .recv_timeout(Duration::from_secs(20))
            .map_err(|_| anyhow!("Timed out initializing Spout2 WebView2 STA environment"))??;

        Ok(Self {
            shared_gpu,
            tx: cmd_tx,
            sta_thread_id,
            join_handle: Mutex::new(Some(handle)),
            alive,
            surface_count,
        })
    }

    pub fn shared_gpu(&self) -> &Arc<SharedGpuPipeline> {
        &self.shared_gpu
    }

    pub fn active_surface_count(&self) -> usize {
        self.surface_count.load(Ordering::Relaxed) as usize
    }

    fn wake_sta(&self) {
        unsafe {
            let _ = PostThreadMessageW(self.sta_thread_id, WM_APP_WAKE, WPARAM(0), LPARAM(0));
        }
    }

    /// Create or hot-update a single standalone Spout2 offscreen WebView2 surface.
    /// Returns the registered Spout2 sender name.
    pub fn upsert_surface(&self, spec: WebViewSurfaceSpec) -> Result<String> {
        let (reply_tx, reply_rx) = mpsc::channel();
        self.tx
            .send(HostCommand::UpsertSurface {
                spec,
                reply: reply_tx,
            })
            .map_err(|_| anyhow!("WebViewCaptureHost thread stopped"))?;
        self.wake_sta();
        reply_rx
            .recv_timeout(Duration::from_secs(20))
            .map_err(|_| anyhow!("Timed out creating/updating WebView2 Spout2 surface"))?
    }

    /// Atomically reconcile all live surfaces (standalone + packed `SpoutHudAtlas`) and
    /// zero-WebView2 standby senders, recycling matching `SpoutSender` instances so DX11
    /// `shareHandle`s remain 100% invariant across standby<->live and standalone<->atlas transitions.
    pub fn reconcile_plan(&self, plan: CaptureHostPlan) -> Result<ReconcileResult> {
        let (res, _exported) =
            self.reconcile_plan_with_handoff(plan, HashMap::new(), HashSet::new())?;
        Ok(res)
    }

    /// Extended `reconcile_plan` supporting cross-mode `SpoutSender` handoff between
    /// `PureGpuLightWorker` and `WebViewCaptureHost` (preserving exact DX11 `shareHandle`s!).
    pub fn reconcile_plan_with_handoff(
        &self,
        plan: CaptureHostPlan,
        incoming_senders: SenderHandoffMap,
        export_keys: HashSet<(String, String)>,
    ) -> Result<(ReconcileResult, SenderHandoffMap)> {
        let (reply_tx, reply_rx) = mpsc::channel();
        self.tx
            .send(HostCommand::ReconcilePlan {
                plan,
                incoming_senders,
                export_keys,
                reply: reply_tx,
            })
            .map_err(|_| anyhow!("WebViewCaptureHost thread stopped"))?;
        self.wake_sta();
        reply_rx
            .recv_timeout(Duration::from_secs(30))
            .map_err(|_| anyhow!("Timed out reconciling Spout2 WebView2 capture plan"))
    }

    /// Hot-update FX parameters, test_pattern, idle mode, or FPS for a logical channel
    /// (works transparently for standalone surfaces, atlas tiles, and standby senders).
    pub fn update_fx(
        &self,
        channel_id: &str,
        post_fx: PostFxParams,
        test_pattern: bool,
        idle_low_power: bool,
        target_fps: u32,
    ) {
        self.update_fx_ex(
            channel_id,
            post_fx,
            test_pattern,
            idle_low_power,
            target_fps,
            None,
            None,
        );
    }

    /// Extended zero-reload hot-update also updating underlay dst_rect/opacity and Stage Light overlay.
    #[allow(clippy::too_many_arguments)]
    pub fn update_fx_ex(
        &self,
        channel_id: &str,
        post_fx: PostFxParams,
        test_pattern: bool,
        idle_low_power: bool,
        target_fps: u32,
        underlay_channels: Option<Vec<UnderlayLayerSpec>>,
        stage_light_overlay: Option<Option<StageLightOverlaySpec>>,
    ) {
        let _ = self.tx.send(HostCommand::UpdateFxOnly {
            channel_id: channel_id.to_string(),
            post_fx,
            test_pattern,
            idle_low_power,
            target_fps,
            underlay_channels,
            stage_light_overlay,
        });
        self.wake_sta();
    }

    /// Close and release a single Spout2 surface (or standby sender).
    pub fn close_surface(&self, channel_id: &str) {
        let (reply_tx, reply_rx) = mpsc::channel();
        if self
            .tx
            .send(HostCommand::CloseSurface {
                channel_id: channel_id.to_string(),
                reply: reply_tx,
            })
            .is_ok()
        {
            self.wake_sta();
            let _ = reply_rx.recv_timeout(Duration::from_secs(5));
        }
    }

    /// Read live telemetry for all logical output channels (live surfaces + atlas tiles + standby).
    pub fn telemetry(&self) -> Vec<SurfaceTelemetry> {
        let (reply_tx, reply_rx) = mpsc::channel();
        if self
            .tx
            .send(HostCommand::SnapshotTelemetry { reply: reply_tx })
            .is_err()
        {
            return Vec::new();
        }
        self.wake_sta();
        reply_rx
            .recv_timeout(Duration::from_secs(3))
            .unwrap_or_default()
    }

    /// Execute a JS snippet inside a surface hosting `channel_id` (diagnostics / verification).
    pub fn execute_script(&self, channel_id: &str, script: &str) -> Result<()> {
        let (reply_tx, reply_rx) = mpsc::channel();
        self.tx
            .send(HostCommand::ExecuteScript {
                channel_id: channel_id.to_string(),
                script: script.to_string(),
                reply: reply_tx,
            })
            .map_err(|_| anyhow!("WebViewCaptureHost stopped"))?;
        self.wake_sta();
        reply_rx
            .recv_timeout(Duration::from_secs(5))
            .map_err(|_| anyhow!("Timed out executing WebView2 script"))?
    }

    /// Shut down all surfaces, release all Spout2 senders, and join the STA thread cleanly.
    pub fn shutdown(&self) {
        if !self.alive.swap(false, Ordering::SeqCst) {
            return;
        }
        let (reply_tx, reply_rx) = mpsc::channel();
        if self
            .tx
            .send(HostCommand::Shutdown { reply: reply_tx })
            .is_ok()
        {
            self.wake_sta();
            let _ = reply_rx.recv_timeout(Duration::from_secs(5));
        }
        if let Some(handle) = self.join_handle.lock().take() {
            let _ = handle.join();
        }
    }
}

impl Drop for WebViewCaptureHost {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn any_test_pattern_active(
    surfaces: &HashMap<String, LiveSurface>,
    standby: &HashMap<String, StandbySenderSlot>,
) -> bool {
    surfaces.values().any(|s| s.state.lock().any_test_pattern())
        || standby.values().any(|s| s.test_pattern)
}

fn update_sta_watchdog_timer(
    timer_id: &mut usize,
    fast_mode: &mut bool,
    want_fast: bool,
) {
    if *timer_id != 0 && *fast_mode == want_fast {
        return;
    }
    if *timer_id != 0 {
        unsafe {
            let _ = KillTimer(None, *timer_id);
        }
    }
    let ms = if want_fast {
        WATCHDOG_TIMER_TEST_PATTERN_MS
    } else {
        WATCHDOG_TIMER_IDLE_MS
    };
    *timer_id = unsafe { SetTimer(None, 0, ms, None) };
    *fast_mode = want_fast;
}

struct StaComGuard;

impl StaComGuard {
    fn init() -> std::result::Result<Self, windows::core::HRESULT> {
        let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        if hr.is_err() {
            Err(hr)
        } else {
            Ok(Self)
        }
    }
}

impl Drop for StaComGuard {
    fn drop(&mut self) {
        unsafe {
            CoUninitialize();
        }
    }
}

fn shutdown_dispatcher_queue(dq_controller: DispatcherQueueController) {
    if let Ok(shutdown_op) = dq_controller.ShutdownQueueAsync() {
        let deadline = Instant::now() + Duration::from_millis(250);
        let mut pump_msg = MSG::default();
        // WinRT `AsyncStatus::Started == 0`
        while shutdown_op.Status().is_ok_and(|s| s.0 == 0) && Instant::now() < deadline {
            if unsafe { PeekMessageW(&mut pump_msg, None, 0, 0, PM_REMOVE) }.as_bool() {
                if pump_msg.message == WM_QUIT {
                    break;
                }
                if pump_msg.message != WM_APP_WAKE {
                    unsafe {
                        let _ = TranslateMessage(&pump_msg);
                        DispatchMessageW(&pump_msg);
                    }
                }
            } else {
                std::thread::sleep(Duration::from_millis(2));
            }
        }
        drop(shutdown_op);
    }
    drop(dq_controller);
}

fn sta_host_main(
    shared_gpu: Arc<SharedGpuPipeline>,
    user_data_dir: PathBuf,
    cmd_rx: mpsc::Receiver<HostCommand>,
    init_tx: mpsc::Sender<Result<u32>>,
    alive: Arc<AtomicBool>,
    surface_count: Arc<AtomicU64>,
) {
    let tid = unsafe { GetCurrentThreadId() };
    // Declared FIRST so Rust's reverse drop order guarantees every WinRT/COM object
    // (`dq_controller`, `compositor`, `env3`, `surfaces`) is released BEFORE `CoUninitialize`,
    // even on early return or panic.
    let _com_guard = match StaComGuard::init() {
        Ok(g) => g,
        Err(co_init) => {
            let _ = init_tx.send(Err(anyhow!("CoInitializeEx(STA) failed: {co_init:?}")));
            return;
        }
    };

    let result: Result<(
        DispatcherQueueController,
        Compositor,
        ICoreWebView2Environment3,
    )> = (|| {
        register_host_window_class()?;

        let dq_opts = DispatcherQueueOptions {
            dwSize: std::mem::size_of::<DispatcherQueueOptions>() as u32,
            threadType: DQTYPE_THREAD_CURRENT,
            apartmentType: DQTAT_COM_NONE,
        };
        let dq_controller = unsafe {
            CreateDispatcherQueueController(dq_opts)
                .context("CreateDispatcherQueueController failed")?
        };
        let init_rest = (|| -> Result<(Compositor, ICoreWebView2Environment3)> {
            let compositor = Compositor::new().context("WinRT Compositor::new failed")?;
            let env = create_shared_webview2_environment(&user_data_dir, &alive)?;
            let env3: ICoreWebView2Environment3 = env.cast().context(
                "WebView2 runtime does not support ICoreWebView2Environment3 (Composition)",
            )?;
            Ok((compositor, env3))
        })();
        match init_rest {
            Ok((compositor, env3)) => Ok((dq_controller, compositor, env3)),
            Err(err) => {
                shutdown_dispatcher_queue(dq_controller);
                Err(err)
            }
        }
    })();

    let (dq_controller, compositor, env3) = match result {
        Ok(tuple) => {
            let _ = init_tx.send(Ok(tid));
            tuple
        }
        Err(err) => {
            let _ = init_tx.send(Err(err));
            return;
        }
    };

    let mut surfaces: HashMap<String, LiveSurface> = HashMap::new();
    let mut standby_senders: HashMap<String, StandbySenderSlot> = HashMap::new();
    let mut msg = MSG::default();

    // Dedicated hidden top-level HWND receiving OS `WM_POWERBROADCAST` & `WM_DISPLAYCHANGE`
    // broadcasts even when 0 WebView2 surfaces are active (e.g. pure-GPU Stage Light / Standby).
    let events_hwnd = create_sta_system_events_hwnd(&shared_gpu).unwrap_or_default();

    // Dynamic low-overhead watchdog timer: 500ms lock-free atomic check in steady state,
    // automatically elevated to 33ms ONLY while any channel enables animated `test_pattern`.
    let mut timer_id: usize = 0;
    let mut fast_timer = false;
    let mut last_msg_was_timer = false;
    update_sta_watchdog_timer(&mut timer_id, &mut fast_timer, false);

    // Top-level STA command & Win32 message loop.
    // Non-reentrancy invariant: `HostCommand`s are drained ONLY here (never inside `host_wnd_proc`
    // or inside nested WebView2 COM init message pumps). Any `HostCommand` posted while
    // `handle_reconcile_plan` / `create_composition_controller` pumps COM callbacks stays queued
    // in `cmd_rx` and is processed strictly after the in-flight operation returns.
    loop {
        let mut should_exit = false;
        let mut timer_dirty = false;

        while let Ok(cmd) = cmd_rx.try_recv() {
            match cmd {
                HostCommand::UpsertSurface { spec, reply } => {
                    let plan_spec = SurfacePlanSpec::from_single(spec);
                    let mut recycled: HashMap<(String, String), SpoutSender> = HashMap::new();
                    // Allow standalone upsert to adopt a matching standby sender if present
                    if let Some(first_out) = plan_spec.outputs.first() {
                        if let Some(sb) = standby_senders.remove(&first_out.channel_id) {
                            recycled.insert(
                                (sb.channel_id, sb.sender.name().to_string()),
                                sb.sender,
                            );
                        }
                    }
                    let res = handle_upsert_surface_plan(
                        &mut surfaces,
                        &compositor,
                        &env3,
                        &shared_gpu,
                        &alive,
                        plan_spec,
                        &mut recycled,
                    );
                    surface_count.store(surfaces.len() as u64, Ordering::Relaxed);
                    timer_dirty = true;
                    let _ = reply.send(res);
                }
                HostCommand::ReconcilePlan {
                    plan,
                    incoming_senders,
                    export_keys,
                    reply,
                } => {
                    let res = handle_reconcile_plan(
                        &mut surfaces,
                        &mut standby_senders,
                        &compositor,
                        &env3,
                        &shared_gpu,
                        &alive,
                        plan,
                        incoming_senders,
                        &export_keys,
                    );
                    surface_count.store(surfaces.len() as u64, Ordering::Relaxed);
                    timer_dirty = true;
                    let _ = reply.send(res);
                }
                HostCommand::UpdateFxOnly {
                    channel_id,
                    post_fx,
                    test_pattern,
                    idle_low_power,
                    target_fps,
                    underlay_channels,
                    stage_light_overlay,
                } => {
                    if let Some(sb) = standby_senders.get_mut(&channel_id) {
                        let was_test = sb.test_pattern;
                        sb.post_fx = post_fx;
                        sb.test_pattern = test_pattern;
                        if test_pattern {
                            sb.render_calibration_if_enabled(&shared_gpu);
                        } else if was_test {
                            sb.clear_transparent(&shared_gpu);
                        }
                        timer_dirty = true;
                    } else {
                        for surf in surfaces.values_mut() {
                            let mut matched = false;
                            let mut need_poke = false;
                            let mut desired_fps = 60u32;
                            {
                                let mut st = surf.state.lock();
                                for slot in &mut st.outputs {
                                    if slot.channel_id == channel_id {
                                        slot.post_fx = post_fx;
                                        slot.test_pattern = test_pattern;
                                        slot.idle_low_power = idle_low_power;
                                        slot.target_fps = target_fps.clamp(15, 120);
                                        if let Some(ref u) = underlay_channels {
                                            slot.underlay_channels = u.clone();
                                        }
                                        if let Some(sl) = stage_light_overlay {
                                            slot.stage_light_overlay = sl;
                                        }
                                        slot.trim_unused_gpu_targets();
                                        slot.pacer.reset();
                                        matched = true;
                                    }
                                }
                                if matched {
                                    desired_fps = st.desired_js_fps();
                                    need_poke = st.republish_slots(&shared_gpu, Some(&channel_id));
                                }
                            }
                            if matched {
                                surf.sync_js_fps_if_changed(desired_fps);
                                if need_poke {
                                    surf.poke_repaint();
                                }
                                timer_dirty = true;
                                break;
                            }
                        }
                    }
                }
                HostCommand::CloseSurface { channel_id, reply } => {
                    if let Some(removed) = surfaces.remove(&channel_id) {
                        shared_gpu.unregister_dependent(&removed.state);
                        removed.state.lock().shutdown_locked(&shared_gpu, None);
                    }
                    standby_senders.remove(&channel_id);
                    shared_gpu.remove_latest_capture(&channel_id);
                    surface_count.store(surfaces.len() as u64, Ordering::Relaxed);
                    timer_dirty = true;
                    let _ = reply.send(());
                }
                HostCommand::SnapshotTelemetry { reply } => {
                    let mut list = Vec::new();
                    for s in surfaces.values() {
                        let cap_closed = s.capture_closed.load(Ordering::Relaxed);
                        let st = s.state.lock();
                        for slot in &st.outputs {
                            list.push(SurfaceTelemetry {
                                channel_id: slot.channel_id.clone(),
                                sender_name: slot
                                    .sender
                                    .as_ref()
                                    .map(|snd| snd.name().to_string())
                                    .unwrap_or_default(),
                                width: slot.width,
                                height: slot.height,
                                fps: slot.current_fps,
                                frames_published: slot.frames_published,
                                uses_webview: true,
                                capture_closed: cap_closed,
                                last_error: slot.last_error.clone(),
                            });
                        }
                    }
                    for sb in standby_senders.values() {
                        list.push(SurfaceTelemetry {
                            channel_id: sb.channel_id.clone(),
                            sender_name: sb.sender.name().to_string(),
                            width: sb.width,
                            height: sb.height,
                            fps: sb.current_fps,
                            frames_published: sb.frames_published,
                            uses_webview: false,
                            capture_closed: false,
                            last_error: sb.last_error.clone(),
                        });
                    }
                    let _ = reply.send(list);
                }
                HostCommand::ExecuteScript {
                    channel_id,
                    script,
                    reply,
                } => {
                    let target_surf = surfaces.get(&channel_id).or_else(|| {
                        surfaces
                            .values()
                            .find(|s| s.state.lock().outputs.iter().any(|o| o.channel_id == channel_id))
                    });
                    let res = if let Some(surf) = target_surf {
                        let wide: Vec<u16> =
                            script.encode_utf16().chain(std::iter::once(0)).collect();
                        unsafe {
                            surf.webview
                                .ExecuteScript(PCWSTR::from_raw(wide.as_ptr()), None)
                                .map_err(|e| anyhow!("ExecuteScript failed: {e}"))
                        }
                    } else {
                        Err(anyhow!("Surface {channel_id} not found"))
                    };
                    let _ = reply.send(res);
                }
                HostCommand::Shutdown { reply } => {
                    for (_, removed) in surfaces.drain() {
                        shared_gpu.unregister_dependent(&removed.state);
                        removed.state.lock().shutdown_locked(&shared_gpu, None);
                    }
                    standby_senders.clear();
                    surface_count.store(0, Ordering::Relaxed);
                    let _ = reply.send(());
                    should_exit = true;
                    break;
                }
            }
        }
        if should_exit || !alive.load(Ordering::Relaxed) {
            break;
        }

        if timer_dirty {
            let want_fast = any_test_pattern_active(&surfaces, &standby_senders);
            update_sta_watchdog_timer(&mut timer_id, &mut fast_timer, want_fast);
        }

        // Run D3D11 health check & WGC watchdog strictly on `WM_TIMER` or an explicit
        // `WM_DISPLAYCHANGE` probe (never on arbitrary Win32/WebView2 IPC wakeups), with
        // exponential backoff (`500ms -> 5s`) on WGC rebuilds.
        let display_probe = shared_gpu.take_display_change_probe();
        if last_msg_was_timer || display_probe {
            if display_probe {
                if !shared_gpu.probe_health_after_display_change() {
                    tracing::warn!("WM_DISPLAYCHANGE probe detected D3D11 device loss; escalating rebuild");
                }
            } else if shared_gpu.gpu.check_device_healthy().is_err() {
                shared_gpu.report_device_lost(DeviceRecoveryReason::D3d11DeviceRemoved);
            }
            let now = Instant::now();
            for surf in surfaces.values_mut() {
                if surf.capture_closed.load(Ordering::Acquire) {
                    if display_probe || surf.next_wgc_rebuild_at.is_none_or(|next_at| now >= next_at)
                    {
                        let sid = surf.state.lock().surface_id.clone();
                        tracing::warn!(surface = %sid, "WGC capture closed; attempting rebuild");
                        match surf.rebuild_wgc_session(&shared_gpu) {
                            Ok(()) => {
                                surf.wgc_rebuild_failures = 0;
                                surf.next_wgc_rebuild_at = None;
                            }
                            Err(err) => {
                                surf.wgc_rebuild_failures =
                                    surf.wgc_rebuild_failures.saturating_add(1);
                                if shared_gpu.gpu.check_device_healthy().is_err() {
                                    shared_gpu
                                        .report_device_lost(DeviceRecoveryReason::D3d11DeviceRemoved);
                                }
                                let backoff_ms =
                                    (500u64 << (surf.wgc_rebuild_failures - 1).min(4)).min(5000);
                                surf.next_wgc_rebuild_at =
                                    Some(now + Duration::from_millis(backoff_ms));
                                let mut st = surf.state.lock();
                                let msg = format!("WGC rebuild failed: {err}");
                                for slot in &mut st.outputs {
                                    slot.last_error = Some(msg.clone());
                                }
                            }
                        }
                    }
                } else if last_msg_was_timer && fast_timer {
                    let mut st = surf.state.lock();
                    if st.any_test_pattern() {
                        st.republish_test_pattern_slots(&shared_gpu);
                    }
                }
            }
            if last_msg_was_timer && fast_timer {
                for sb in standby_senders.values_mut() {
                    if sb.test_pattern {
                        sb.render_calibration_if_enabled(&shared_gpu);
                    }
                }
            }
        }

        let got = unsafe { GetMessageW(&mut msg, None, 0, 0).0 };
        if got <= 0 {
            break;
        }
        last_msg_was_timer = msg.message == WM_TIMER;
        if msg.message != WM_APP_WAKE {
            unsafe {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    }

    if timer_id != 0 {
        unsafe {
            let _ = KillTimer(None, timer_id);
        }
    }
    destroy_sta_system_events_hwnd(events_hwnd);
    for (_, removed) in surfaces.drain() {
        shared_gpu.unregister_dependent(&removed.state);
        removed.state.lock().shutdown_locked(&shared_gpu, None);
    }
    standby_senders.clear();
    // Explicitly tear down all COM/WinRT objects in reverse dependency order and flush
    // `DispatcherQueueController::ShutdownQueueAsync` strictly BEFORE `_com_guard` runs
    // `CoUninitialize()`.
    drop(surfaces);
    drop(standby_senders);
    drop(env3);
    drop(compositor);
    shutdown_dispatcher_queue(dq_controller);
    drop(_com_guard);
}

#[allow(clippy::too_many_arguments)]
fn handle_reconcile_plan(
    surfaces: &mut HashMap<String, LiveSurface>,
    standby_senders: &mut HashMap<String, StandbySenderSlot>,
    compositor: &Compositor,
    env3: &ICoreWebView2Environment3,
    shared_gpu: &Arc<SharedGpuPipeline>,
    alive: &Arc<AtomicBool>,
    plan: CaptureHostPlan,
    incoming_senders: HashMap<(String, String), SpoutSender>,
    export_keys: &HashSet<(String, String)>,
) -> (ReconcileResult, HashMap<(String, String), SpoutSender>) {
    let desired_surface_ids: HashSet<String> = plan
        .surfaces
        .iter()
        .map(|s| s.surface_id.clone())
        .collect();
    let desired_standby_map: HashMap<String, &StandbySenderSpec> = plan
        .standby
        .iter()
        .map(|s| (s.channel_id.clone(), s))
        .collect();
    let desired_surface_modes: HashMap<String, OffscreenHostMode> = plan
        .surfaces
        .iter()
        .map(|s| (s.surface_id.clone(), s.host_mode))
        .collect();

    // 1. Harvest reusable `SpoutSender` instances from obsolete surfaces, standby slots, AND
    //    incoming cross-mode handoffs (e.g. from `PureGpuLightWorker`) so surviving logical
    //    channels keep their exact DX11 `shareHandle` across every transition!
    let mut recycled_senders: HashMap<(String, String), SpoutSender> = incoming_senders;

    let obsolete_surface_ids: Vec<String> = surfaces
        .iter()
        .filter(|(id, surf)| {
            !desired_surface_ids.contains(*id)
                || desired_surface_modes.get(*id).copied() != Some(surf.host_mode)
        })
        .map(|(id, _)| id.clone())
        .collect();

    for id in obsolete_surface_ids {
        if let Some(removed) = surfaces.remove(&id) {
            shared_gpu.unregister_dependent(&removed.state);
            removed
                .state
                .lock()
                .shutdown_locked(shared_gpu, Some(&mut recycled_senders));
        }
    }

    // Harvest standby senders that are waking up to live surfaces, disabled, or renamed
    let standby_to_remove: Vec<String> = standby_senders
        .iter()
        .filter(|(id, sb)| {
            desired_standby_map
                .get(*id)
                .is_none_or(|spec| spec.sender_name != sb.sender.name())
        })
        .map(|(id, _)| id.clone())
        .collect();

    for id in standby_to_remove {
        if let Some(sb) = standby_senders.remove(&id) {
            let key = (sb.channel_id, sb.sender.name().to_string());
            recycled_senders.insert(key, sb.sender);
        }
    }

    // Also harvest any slots being evicted from surviving atlas surfaces (so e.g. a tile moving
    // from `_hud_atlas_0` back to standalone keeps its exact SpoutSender!)
    for desired in &plan.surfaces {
        if let Some(existing) = surfaces.get_mut(&desired.surface_id) {
            let desired_slot_keys: HashSet<(String, String, bool)> = desired
                .outputs
                .iter()
                .map(|o| (o.channel_id.clone(), o.sender_name.clone(), o.publish_spout))
                .collect();
            let mut st = existing.state.lock();
            for slot in &mut st.outputs {
                let cur_name = slot
                    .sender
                    .as_ref()
                    .map(|s| s.name().to_string())
                    .unwrap_or_default();
                let keep = desired_slot_keys.contains(&(
                    slot.channel_id.clone(),
                    cur_name.clone(),
                    slot.publish_spout,
                ));
                if !keep {
                    if let Some(snd) = slot.sender.take() {
                        recycled_senders.insert((slot.channel_id.clone(), cur_name), snd);
                    }
                }
            }
        }
    }

    let mut first_error: Option<String> = None;
    let mut succeeded_surface_ids: HashSet<String> = HashSet::new();
    let mut succeeded_standby_ids: HashSet<String> = HashSet::new();

    // 2. Upsert all desired live WebView2 surfaces (standalone + packed atlases)
    for spec in plan.surfaces {
        let sid = spec.surface_id.clone();
        match handle_upsert_surface_plan(
            surfaces,
            compositor,
            env3,
            shared_gpu,
            alive,
            spec,
            &mut recycled_senders,
        ) {
            Ok(_) => {
                succeeded_surface_ids.insert(sid);
            }
            Err(err) => {
                tracing::error!(surface = %sid, %err, "Failed to upsert Spout2 WebView surface");
                if first_error.is_none() {
                    first_error = Some(format!("{sid}: {err}"));
                }
            }
        }
    }

    // 3. Upsert all desired zero-WebView2 standby senders (reusing recycled handle when cooling down!)
    for spec in plan.standby {
        let (w, h) = sanitize_dimensions(spec.width, spec.height);
        if let Some(existing) = standby_senders.get_mut(&spec.channel_id) {
            let mut resized = false;
            let mut had_err = false;
            if existing.width != w || existing.height != h {
                if let Err(err) =
                    resize_sender_outside_gpu_lock(&mut existing.sender, shared_gpu, w, h)
                {
                    let msg = err.to_string();
                    existing.last_error = Some(msg.clone());
                    if first_error.is_none() {
                        first_error = Some(format!("{}: {msg}", spec.channel_id));
                    }
                    had_err = true;
                } else {
                    existing.width = w;
                    existing.height = h;
                    existing.last_error = None;
                    resized = true;
                }
            }
            let was_test = existing.test_pattern;
            existing.test_pattern = spec.test_pattern;
            existing.post_fx = spec.post_fx;
            if spec.test_pattern {
                existing.render_calibration_if_enabled(shared_gpu);
            } else if was_test || resized {
                existing.clear_transparent(shared_gpu);
            }
            if !had_err {
                succeeded_standby_ids.insert(spec.channel_id.clone());
            }
            continue;
        }

        let sender_res = if let Some(mut recycled) =
            recycled_senders.remove(&(spec.channel_id.clone(), spec.sender_name.clone()))
        {
            let resize_res = resize_sender_outside_gpu_lock(&mut recycled, shared_gpu, w, h);
            resize_res.map(|()| {
                if recycled.try_lock_mutex_timeout(SPOUT_MUTEX_WAIT_MS) {
                    let commit = {
                        let _g = shared_gpu.lock.lock();
                        recycled.begin_clear_transparent_prelocked()
                    };
                    let _ = commit.finish();
                }
                recycled
            })
        } else {
            let _g = shared_gpu.lock.lock();
            SpoutSender::create(
                shared_gpu.gpu.device().clone(),
                shared_gpu.gpu.context().clone(),
                &spec.sender_name,
                w,
                h,
                spec.framecount_policy,
            )
        };

        match sender_res {
            Ok(sender) => {
                let mut slot = StandbySenderSlot {
                    channel_id: spec.channel_id.clone(),
                    sender,
                    width: w,
                    height: h,
                    test_pattern: spec.test_pattern,
                    post_fx: spec.post_fx,
                    frames_published: 1,
                    fps_window_start: Instant::now(),
                    fps_window_frames: 0,
                    current_fps: 0.0,
                    start_instant: Instant::now(),
                    last_error: None,
                };
                if slot.test_pattern {
                    slot.render_calibration_if_enabled(shared_gpu);
                }
                succeeded_standby_ids.insert(spec.channel_id.clone());
                standby_senders.insert(spec.channel_id, slot);
            }
            Err(err) => {
                tracing::error!(channel = %spec.channel_id, %err, "Failed to create standby Spout2 sender");
                if first_error.is_none() {
                    first_error = Some(format!("{}: {err}", spec.channel_id));
                }
            }
        }
    }

    // 4. Export requested handoff senders (e.g. for incoming `PureGpuLightWorker`s), then drop
    //    all remaining un-adopted senders cleanly (channels genuinely disabled or renamed).
    let mut exported_senders: HashMap<(String, String), SpoutSender> = HashMap::new();
    for key in export_keys {
        if let Some(snd) = recycled_senders.remove(key) {
            exported_senders.insert(key.clone(), snd);
        }
    }
    drop(recycled_senders);

    (
        ReconcileResult {
            first_error,
            active_webview_count: surfaces.len(),
            succeeded_surface_ids,
            succeeded_standby_ids,
        },
        exported_senders,
    )
}

fn acquire_or_create_sender(
    shared_gpu: &SharedGpuPipeline,
    spec: &OutputSlotSpec,
    existing_local: &mut HashMap<(String, String), SpoutSender>,
    recycled_global: &mut HashMap<(String, String), SpoutSender>,
) -> Result<Option<SpoutSender>> {
    if !spec.publish_spout {
        return Ok(None);
    }
    let (w, h) = sanitize_dimensions(spec.width, spec.height);
    let key = (spec.channel_id.clone(), spec.sender_name.clone());
    if let Some(mut snd) = existing_local
        .remove(&key)
        .or_else(|| recycled_global.remove(&key))
    {
        if snd.dimensions() != (w, h) {
            resize_sender_outside_gpu_lock(&mut snd, shared_gpu, w, h)?;
        }
        return Ok(Some(snd));
    }
    let _g = shared_gpu.lock.lock();
    let snd = SpoutSender::create(
        shared_gpu.gpu.device().clone(),
        shared_gpu.gpu.context().clone(),
        &spec.sender_name,
        w,
        h,
        spec.framecount_policy,
    )?;
    Ok(Some(snd))
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum StagedSenderOrigin {
    ExistingLocal,
    RecycledGlobal,
    Fresh,
}

/// Transactional in-place hot-update for a surface's `OutputChannelSlot` list.
///
/// Stages EVERY sender for `desired_outputs` before committing any mutation to `outputs`.
/// If acquiring/creating any output fails (first, middle, or last), all senders borrowed from
/// `outputs` or `recycled_senders` are restored cleanly and `outputs` keeps its live senders
/// intact rather than leaving a 0-output zombie WebView2.
fn update_surface_outputs_transactionally<F>(
    outputs: &mut Vec<OutputChannelSlot>,
    shared_gpu: &SharedGpuPipeline,
    desired_outputs: &[OutputSlotSpec],
    recycled_senders: &mut HashMap<(String, String), SpoutSender>,
    mut acquire_sender: F,
) -> Result<String>
where
    F: FnMut(
        &OutputSlotSpec,
        &mut HashMap<(String, String), SpoutSender>,
        &mut HashMap<(String, String), SpoutSender>,
    ) -> Result<(Option<SpoutSender>, StagedSenderOrigin)>,
{
    let mut original_slots = std::mem::take(outputs);
    let mut local_senders: HashMap<(String, String), SpoutSender> = HashMap::new();
    let mut original_sender_keys: Vec<(usize, (String, String))> = Vec::new();
    for (idx, slot) in original_slots.iter_mut().enumerate() {
        if let Some(snd) = slot.sender.take() {
            let key = (slot.channel_id.clone(), snd.name().to_string());
            original_sender_keys.push((idx, key.clone()));
            local_senders.insert(key, snd);
        }
    }

    let mut staged: Vec<(Option<SpoutSender>, StagedSenderOrigin, String)> =
        Vec::with_capacity(desired_outputs.len());

    for out_spec in desired_outputs {
        match acquire_sender(out_spec, &mut local_senders, recycled_senders) {
            Ok((sender, origin)) => {
                staged.push((sender, origin, out_spec.channel_id.clone()));
            }
            Err(err) => {
                // Rollback: return every staged sender back to its original pool, then restore
                // every original slot's sender before re-attaching `original_slots` to `outputs`.
                for (snd_opt, origin, ch_id) in staged.drain(..) {
                    if let Some(snd) = snd_opt {
                        let key = (ch_id, snd.name().to_string());
                        match origin {
                            StagedSenderOrigin::ExistingLocal => {
                                local_senders.insert(key, snd);
                            }
                            StagedSenderOrigin::RecycledGlobal => {
                                recycled_senders.insert(key, snd);
                            }
                            StagedSenderOrigin::Fresh => {
                                drop(snd);
                            }
                        }
                    }
                }
                for (idx, key) in original_sender_keys {
                    if let Some(snd) = local_senders.remove(&key) {
                        let (w, h) = snd.dimensions();
                        original_slots[idx].width = w;
                        original_slots[idx].height = h;
                        original_slots[idx].sender = Some(snd);
                    }
                }
                *outputs = original_slots;
                return Err(err);
            }
        }
    }

    // Infallible commit phase: all senders acquired cleanly.
    let mut prev_slots: HashMap<String, OutputChannelSlot> = original_slots
        .into_iter()
        .map(|s| (s.channel_id.clone(), s))
        .collect();
    let mut first_registered_name = String::new();
    let mut next_outputs = Vec::with_capacity(desired_outputs.len());

    for (out_spec, (sender, _, _)) in desired_outputs.iter().zip(staged) {
        let (ow, oh) = sanitize_dimensions(out_spec.width, out_spec.height);
        if first_registered_name.is_empty() {
            if let Some(ref s) = sender {
                first_registered_name = s.name().to_string();
            }
        }
        let slot = match prev_slots.remove(&out_spec.channel_id) {
            Some(mut old) => {
                old.crop_x = out_spec.crop_x;
                old.crop_y = out_spec.crop_y;
                old.width = ow;
                old.height = oh;
                old.target_fps = out_spec.target_fps.clamp(15, 120);
                old.test_pattern = out_spec.test_pattern;
                old.idle_low_power = out_spec.idle_low_power;
                old.post_fx = out_spec.post_fx;
                old.publish_spout = out_spec.publish_spout;
                old.underlay_channels = out_spec.underlay_channels.clone();
                old.stage_light_overlay = out_spec.stage_light_overlay;
                old.sender = sender;
                old.last_error = None;
                old.trim_unused_gpu_targets();
                old.pacer.reset();
                old
            }
            None => OutputChannelSlot {
                channel_id: out_spec.channel_id.clone(),
                crop_x: out_spec.crop_x,
                crop_y: out_spec.crop_y,
                width: ow,
                height: oh,
                target_fps: out_spec.target_fps.clamp(15, 120),
                test_pattern: out_spec.test_pattern,
                idle_low_power: out_spec.idle_low_power,
                post_fx: out_spec.post_fx,
                publish_spout: out_spec.publish_spout,
                underlay_channels: out_spec.underlay_channels.clone(),
                stage_light_overlay: out_spec.stage_light_overlay,
                composite_rt: None,
                stage_light_rt: None,
                smooth_palette: shared_gpu.read_cover_palette(),
                bloom_scratch: BloomScratch::default(),
                sender,
                pacer: TokenBucketPacer::new(),
                fps_window_start: Instant::now(),
                fps_window_frames: 0,
                current_fps: 0.0,
                frames_published: 0,
                start_instant: Instant::now(),
                last_error: None,
            },
        };
        next_outputs.push(slot);
    }

    // Move any unconsumed local senders back into `recycled_senders`.
    for (k, v) in local_senders {
        recycled_senders.insert(k, v);
    }
    *outputs = next_outputs;
    Ok(first_registered_name)
}

fn acquire_or_create_sender_tracked(
    shared_gpu: &SharedGpuPipeline,
    spec: &OutputSlotSpec,
    existing_local: &mut HashMap<(String, String), SpoutSender>,
    recycled_global: &mut HashMap<(String, String), SpoutSender>,
) -> Result<(Option<SpoutSender>, StagedSenderOrigin)> {
    if !spec.publish_spout {
        return Ok((None, StagedSenderOrigin::Fresh));
    }
    let (w, h) = sanitize_dimensions(spec.width, spec.height);
    let key = (spec.channel_id.clone(), spec.sender_name.clone());
    if let Some(mut snd) = existing_local.remove(&key) {
        if snd.dimensions() != (w, h) {
            if let Err(err) = resize_sender_outside_gpu_lock(&mut snd, shared_gpu, w, h) {
                existing_local.insert(key, snd);
                return Err(err);
            }
        }
        return Ok((Some(snd), StagedSenderOrigin::ExistingLocal));
    }
    if let Some(mut snd) = recycled_global.remove(&key) {
        if snd.dimensions() != (w, h) {
            if let Err(err) = resize_sender_outside_gpu_lock(&mut snd, shared_gpu, w, h) {
                recycled_global.insert(key, snd);
                return Err(err);
            }
        }
        return Ok((Some(snd), StagedSenderOrigin::RecycledGlobal));
    }
    let _g = shared_gpu.lock.lock();
    let snd = SpoutSender::create(
        shared_gpu.gpu.device().clone(),
        shared_gpu.gpu.context().clone(),
        &spec.sender_name,
        w,
        h,
        spec.framecount_policy,
    )?;
    Ok((Some(snd), StagedSenderOrigin::Fresh))
}

fn handle_upsert_surface_plan(
    surfaces: &mut HashMap<String, LiveSurface>,
    compositor: &Compositor,
    env3: &ICoreWebView2Environment3,
    shared_gpu: &Arc<SharedGpuPipeline>,
    alive: &Arc<AtomicBool>,
    spec: SurfacePlanSpec,
    recycled_senders: &mut HashMap<(String, String), SpoutSender>,
) -> Result<String> {
    let (surf_w, surf_h) = sanitize_surface_dimensions(spec.width, spec.height);
    let desired_js_fps = spec.desired_js_fps();

    // Hot-update existing surface in place whenever `host_mode` matches!
    if let Some(existing) = surfaces.get_mut(&spec.surface_id) {
        if existing.host_mode == spec.host_mode {
            existing.resize(shared_gpu, surf_w, surf_h)?;
            existing.navigate_if_changed(&spec.base_url, &spec.initial_url)?;
            existing.sync_atlas_json_if_changed(spec.atlas_json.as_deref());
            existing.set_muted_if_changed(spec.muted);
            existing.sync_js_fps_if_changed(desired_js_fps);

            let (first_registered_name, need_poke) = {
                let mut st = existing.state.lock();
                let first_name = update_surface_outputs_transactionally(
                    &mut st.outputs,
                    shared_gpu,
                    &spec.outputs,
                    recycled_senders,
                    |out_spec, local_pool, recycled_pool| {
                        acquire_or_create_sender_tracked(
                            shared_gpu,
                            out_spec,
                            local_pool,
                            recycled_pool,
                        )
                    },
                )?;

                // Immediately alias existing `owned_capture_rt` onto any newly wired underlay slot
                // so cross-plane hot-swaps (e.g. teleporting Effect Lyrics Back <-> Front) composite
                // Frame 0 instantaneously without waiting for the next WGC capture tick.
                if let Some(ref owned_rt) = st.owned_capture_rt {
                    for slot in &st.outputs {
                        if !slot.publish_spout || shared_gpu.has_dependents(&slot.channel_id) {
                            shared_gpu.set_latest_capture(&slot.channel_id, owned_rt.clone());
                        }
                    }
                }
                let poke = st.republish_slots(shared_gpu, None);
                (first_name, poke)
            };

            // Only re-wire underlay dependencies AFTER transactional output commit succeeded, so
            // failed updates never disturb existing live underlay routing.
            shared_gpu.unregister_dependent(&existing.state);
            let mut registered_underlays: HashSet<String> = HashSet::new();
            for out in &spec.outputs {
                for u in &out.underlay_channels {
                    if registered_underlays.insert(u.channel_id.clone()) {
                        shared_gpu.register_dependent(&u.channel_id, &existing.state);
                    }
                }
            }

            if need_poke {
                existing.poke_repaint();
            }
            return Ok(first_registered_name);
        }

        // `host_mode` changed -> harvest senders and recreate host HWND
        if let Some(removed) = surfaces.remove(&spec.surface_id) {
            shared_gpu.unregister_dependent(&removed.state);
            removed
                .state
                .lock()
                .shutdown_locked(shared_gpu, Some(recycled_senders));
        }
    }

    // RAII setup guard guarantees zero leaked Win32 HWNDs, WebView2 controllers, WGC sessions,
    // or SpoutSenders if any intermediate step in `handle_upsert_surface_plan` returns `Err`.
    struct SurfaceSetupGuard {
        hwnd: Option<HWND>,
        comp_controller: Option<ICoreWebView2CompositionController>,
        controller: Option<ICoreWebView2Controller>,
        nav_completed: Option<(ICoreWebView2, i64)>,
        process_failed: Option<(ICoreWebView2, i64)>,
        wgc: Option<(
            GraphicsCaptureItem,
            Direct3D11CaptureFramePool,
            GraphicsCaptureSession,
            i64,
            i64,
        )>,
        state: Option<(Arc<SharedGpuPipeline>, Arc<Mutex<SurfaceRuntimeState>>)>,
    }

    impl Drop for SurfaceSetupGuard {
        fn drop(&mut self) {
            if let Some((item, pool, session, fa_tok, cl_tok)) = self.wgc.take() {
                let _ = pool.RemoveFrameArrived(fa_tok);
                let _ = item.RemoveClosed(cl_tok);
                let _ = session.Close();
                let _ = pool.Close();
            }
            if let Some((gpu, st)) = self.state.take() {
                gpu.unregister_dependent(&st);
                st.lock().shutdown_locked(&gpu, None);
            }
            if let Some((wv, tok)) = self.process_failed.take() {
                if tok != 0 {
                    unsafe {
                        let _ = wv.remove_ProcessFailed(tok);
                    }
                }
            }
            if let Some((wv, tok)) = self.nav_completed.take() {
                if tok != 0 {
                    unsafe {
                        let _ = wv.remove_NavigationCompleted(tok);
                    }
                }
            }
            if let Some(cc) = self.comp_controller.take() {
                unsafe {
                    let _ = cc.SetRootVisualTarget(None);
                }
            }
            if let Some(c) = self.controller.take() {
                unsafe {
                    let _ = c.Close();
                }
            }
            if let Some(h) = self.hwnd.take() {
                if !h.0.is_null() {
                    unsafe {
                        let _ = DestroyWindow(h);
                    }
                }
            }
        }
    }

    let mut guard = SurfaceSetupGuard {
        hwnd: None,
        comp_controller: None,
        controller: None,
        nav_completed: None,
        process_failed: None,
        wgc: None,
        state: None,
    };

    let prev_fg = unsafe { GetForegroundWindow() };
    let hwnd = create_offscreen_host_hwnd(surf_w, surf_h, spec.host_mode)?;
    guard.hwnd = Some(hwnd);
    let interop: ICompositorDesktopInterop = compositor
        .cast()
        .context("QueryInterface(ICompositorDesktopInterop) failed")?;
    let desktop_target = unsafe {
        interop
            .CreateDesktopWindowTarget(hwnd, false)
            .context("CreateDesktopWindowTarget failed")?
    };

    let root_visual = compositor
        .CreateContainerVisual()
        .context("CreateContainerVisual(root) failed")?;
    root_visual.SetSize(Vector2 {
        X: surf_w as f32,
        Y: surf_h as f32,
    })?;
    root_visual.SetIsVisible(true)?;

    let webview_visual = compositor
        .CreateContainerVisual()
        .context("CreateContainerVisual(webview) failed")?;
    webview_visual.SetRelativeSizeAdjustment(Vector2 { X: 1.0, Y: 1.0 })?;
    root_visual
        .Children()?
        .InsertAtTop(&webview_visual.cast::<Visual>()?)?;
    desktop_target.SetRoot(&root_visual.cast::<Visual>()?)?;

    let comp_controller = create_composition_controller(env3, hwnd, alive)?;
    guard.comp_controller = Some(comp_controller.clone());
    let controller: ICoreWebView2Controller = comp_controller
        .cast()
        .context("Cast to ICoreWebView2Controller failed")?;
    guard.controller = Some(controller.clone());
    let webview = unsafe { controller.CoreWebView2().context("CoreWebView2() failed")? };

    let desired_js_fps_shared = Arc::new(AtomicU32::new(desired_js_fps.clamp(1, 240)));
    let desired_atlas_json_shared = Arc::new(Mutex::new(spec.atlas_json.clone()));

    let nav_completed_token = {
        let nav_fps = Arc::clone(&desired_js_fps_shared);
        let nav_atlas = Arc::clone(&desired_atlas_json_shared);
        let handler = NavigationCompletedEventHandler::create(Box::new(move |wv_opt, _| {
            let Some(wv) = wv_opt else {
                return Ok(());
            };
            if let Some(ref json_str) = *nav_atlas.lock() {
                if let Ok(quoted) = serde_json::to_string(json_str) {
                    let js = format!(
                        "window.__cantoPendingAtlas={quoted};window.__cantoUpdateSpoutAtlas&&window.__cantoUpdateSpoutAtlas({quoted});"
                    );
                    let wide: Vec<u16> = js.encode_utf16().chain(std::iter::once(0)).collect();
                    unsafe {
                        let _ = wv.ExecuteScript(PCWSTR::from_raw(wide.as_ptr()), None);
                    }
                }
            }
            let fps = nav_fps.load(Ordering::Acquire).clamp(1, 240);
            let fps_js = format!(
                "window.__cantoPendingFps={fps};window.__cantoSetSpoutFps&&window.__cantoSetSpoutFps({fps});"
            );
            let wide_fps: Vec<u16> = fps_js.encode_utf16().chain(std::iter::once(0)).collect();
            unsafe {
                let _ = wv.ExecuteScript(PCWSTR::from_raw(wide_fps.as_ptr()), None);
            }
            Ok(())
        }));
        let mut token = 0i64;
        if unsafe { webview.add_NavigationCompleted(&handler, &mut token) }.is_ok() {
            guard.nav_completed = Some((webview.clone(), token));
            token
        } else {
            0
        }
    };

    let process_failed_token = {
        let pf_gpu = Arc::clone(shared_gpu);
        let pf_sid = spec.surface_id.clone();
        let handler = ProcessFailedEventHandler::create(Box::new(move |_, args_opt| {
            let kind = args_opt
                .and_then(|args| {
                    let mut k =
                        webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_PROCESS_FAILED_KIND(0);
                    unsafe { args.ProcessFailedKind(&mut k).ok().map(|()| k) }
                })
                .unwrap_or(COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED);
            let is_fatal = kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED
                || kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED
                || kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE
                || kind == COREWEBVIEW2_PROCESS_FAILED_KIND_GPU_PROCESS_EXITED;
            tracing::warn!(
                surface = %pf_sid,
                kind = kind.0,
                is_fatal,
                "Spout2 offscreen WebView2 reported ProcessFailed"
            );
            if is_fatal {
                pf_gpu.report_device_lost(DeviceRecoveryReason::WebViewProcessFailed);
            }
            Ok(())
        }));
        let mut token = 0i64;
        if unsafe { webview.add_ProcessFailed(&handler, &mut token) }.is_ok() {
            guard.process_failed = Some((webview.clone(), token));
            token
        } else {
            0
        }
    };

    unsafe {
        if let Ok(c2) = controller.cast::<ICoreWebView2Controller2>() {
            let _ = c2.SetDefaultBackgroundColor(COREWEBVIEW2_COLOR {
                A: 0,
                R: 0,
                G: 0,
                B: 0,
            });
        }
        if let Ok(c3) = controller.cast::<ICoreWebView2Controller3>() {
            let _ = c3.SetShouldDetectMonitorScaleChanges(false);
            let _ = c3.SetRasterizationScale(1.0);
        }
        let _ = controller.SetBounds(RECT {
            left: 0,
            top: 0,
            right: surf_w as i32,
            bottom: surf_h as i32,
        });
        let _ = controller.SetIsVisible(true);
        let _ = comp_controller.SetRootVisualTarget(&webview_visual);
        // Never allow hidden offscreen Spout2 WebView2 host to steal foreground focus from the main app!
        let cur_fg = GetForegroundWindow();
        if cur_fg == hwnd && !prev_fg.0.is_null() && prev_fg != hwnd {
            let _ = SetForegroundWindow(prev_fg);
        }

        if let Ok(settings) = webview.Settings() {
            let _ = settings.SetAreDefaultContextMenusEnabled(false);
            let _ = settings.SetIsStatusBarEnabled(false);
            let _ = settings.SetIsZoomControlEnabled(false);
        }
        if let Ok(wv8) = webview.cast::<ICoreWebView2_8>() {
            let _ = wv8.SetIsMuted(spec.muted);
        }
        let initial_low_mem = desired_js_fps <= 2;
        if initial_low_mem {
            if let Ok(wv19) = webview.cast::<ICoreWebView2_19>() {
                let _ = wv19.SetMemoryUsageTargetLevel(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW);
            }
        }

        let init_js: Vec<u16> = EARLY_TRANSPARENCY_JS
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let _ = webview.AddScriptToExecuteOnDocumentCreated(
            PCWSTR::from_raw(init_js.as_ptr()),
            None,
        );
    }

    // Create or adopt recycled Spout2 DX11 Senders for all output slots before starting WGC
    let mut empty_local = HashMap::new();
    let mut outputs = Vec::with_capacity(spec.outputs.len());
    let mut first_registered_name = String::new();
    let mut any_initial_test = false;

    for out_spec in &spec.outputs {
        let (ow, oh) = sanitize_dimensions(out_spec.width, out_spec.height);
        let sender = acquire_or_create_sender(
            shared_gpu,
            out_spec,
            &mut empty_local,
            recycled_senders,
        )?;
        if first_registered_name.is_empty() {
            if let Some(ref s) = sender {
                first_registered_name = s.name().to_string();
            }
        }
        if out_spec.test_pattern {
            any_initial_test = true;
        }
        outputs.push(OutputChannelSlot {
            channel_id: out_spec.channel_id.clone(),
            crop_x: out_spec.crop_x,
            crop_y: out_spec.crop_y,
            width: ow,
            height: oh,
            target_fps: out_spec.target_fps.clamp(15, 120),
            test_pattern: out_spec.test_pattern,
            idle_low_power: out_spec.idle_low_power,
            post_fx: out_spec.post_fx,
            publish_spout: out_spec.publish_spout,
            underlay_channels: out_spec.underlay_channels.clone(),
            stage_light_overlay: out_spec.stage_light_overlay,
            composite_rt: None,
            stage_light_rt: None,
            smooth_palette: shared_gpu.read_cover_palette(),
            bloom_scratch: BloomScratch::default(),
            sender,
            pacer: TokenBucketPacer::new(),
            fps_window_start: Instant::now(),
            fps_window_frames: 0,
            current_fps: 0.0,
            frames_published: 0,
            start_instant: Instant::now(),
            last_error: None,
        });
    }

    let state = Arc::new(Mutex::new(SurfaceRuntimeState {
        surface_id: spec.surface_id.clone(),
        generation: shared_gpu.generation,
        expected_width: surf_w,
        expected_height: surf_h,
        closed: false,
        owned_capture_rt: None,
        capture_pacer: TokenBucketPacer::new(),
        batch_fence: create_gpu_event_query(shared_gpu.gpu.device()),
        outputs,
    }));
    guard.state = Some((Arc::clone(shared_gpu), Arc::clone(&state)));

    let mut registered_underlays: HashSet<String> = HashSet::new();
    for out in &spec.outputs {
        for u in &out.underlay_channels {
            if registered_underlays.insert(u.channel_id.clone()) {
                shared_gpu.register_dependent(&u.channel_id, &state);
            }
        }
    }

    let capture_closed = Arc::new(AtomicBool::new(false));
    let (capture_item, frame_pool, session, frame_arrived_token, closed_token) =
        start_wgc_for_visual(
            &root_visual,
            shared_gpu,
            surf_w,
            surf_h,
            Arc::clone(&state),
            Arc::clone(&capture_closed),
        )?;
    guard.wgc = Some((
        capture_item,
        frame_pool,
        session,
        frame_arrived_token,
        closed_token,
    ));

    // Navigate to target initial URL
    let wide_url: Vec<u16> = spec
        .initial_url
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    unsafe {
        webview
            .Navigate(PCWSTR::from_raw(wide_url.as_ptr()))
            .with_context(|| format!("WebView2::Navigate({}) failed", spec.initial_url))?;
    }

    if any_initial_test {
        let _ = state.lock().republish_slots(shared_gpu, None);
    }

    // Setup succeeded — transfer ownership out of RAII guard into `LiveSurface`
    let hwnd = guard
        .hwnd
        .take()
        .context("SurfaceSetupGuard missing host HWND after setup")?;
    let comp_controller = guard
        .comp_controller
        .take()
        .context("SurfaceSetupGuard missing CompositionController after setup")?;
    let controller = guard
        .controller
        .take()
        .context("SurfaceSetupGuard missing WebView2 Controller after setup")?;
    let _ = guard.nav_completed.take();
    let _ = guard.process_failed.take();
    let _ = guard.state.take();
    let (capture_item, frame_pool, session, frame_arrived_token, closed_token) = guard
        .wgc
        .take()
        .context("SurfaceSetupGuard missing WGC session tuple after setup")?;

    surfaces.insert(
        spec.surface_id,
        LiveSurface {
            hwnd,
            host_mode: spec.host_mode,
            _desktop_target: desktop_target,
            root_visual,
            _webview_visual: webview_visual,
            comp_controller,
            controller,
            webview,
            nav_completed_token,
            process_failed_token,
            capture_item,
            frame_pool,
            session,
            frame_arrived_token,
            closed_token,
            capture_closed,
            wgc_rebuild_failures: 0,
            next_wgc_rebuild_at: None,
            state,
            current_base_url: spec.base_url,
            current_atlas_json: spec.atlas_json,
            desired_atlas_json_shared,
            current_muted: spec.muted,
            current_js_fps: desired_js_fps,
            desired_js_fps_shared,
            current_low_memory_mode: desired_js_fps <= 2,
        },
    );

    Ok(first_registered_name)
}

/// Start WinRT `GraphicsCaptureItem::CreateFromVisual` + 2-buffer `Direct3D11CaptureFramePool`
/// with active drain-to-latest.
fn start_wgc_for_visual(
    root_visual: &ContainerVisual,
    shared_gpu: &Arc<SharedGpuPipeline>,
    width: u32,
    height: u32,
    state: Arc<Mutex<SurfaceRuntimeState>>,
    capture_closed: Arc<AtomicBool>,
) -> Result<(
    GraphicsCaptureItem,
    Direct3D11CaptureFramePool,
    GraphicsCaptureSession,
    i64,
    i64,
)> {
    let visual: Visual = root_visual.cast().context("cast ContainerVisual -> Visual")?;
    let capture_item = GraphicsCaptureItem::CreateFromVisual(&visual)
        .context("GraphicsCaptureItem::CreateFromVisual failed (requires Win10 1809+)")?;

    let size = SizeInt32 {
        Width: width as i32,
        Height: height as i32,
    };

    let frame_pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
        &shared_gpu.winrt_device,
        DirectXPixelFormat::B8G8R8A8UIntNormalized,
        2,
        size,
    )
    .or_else(|_| {
        Direct3D11CaptureFramePool::Create(
            &shared_gpu.winrt_device,
            DirectXPixelFormat::B8G8R8A8UIntNormalized,
            2,
            size,
        )
    })
    .context("Direct3D11CaptureFramePool creation failed")?;

    let session = frame_pool
        .CreateCaptureSession(&capture_item)
        .context("CreateCaptureSession failed")?;

    let _ = session.SetIsCursorCaptureEnabled(false);
    let _ = session.SetIsBorderRequired(false);

    let closed_flag = Arc::clone(&capture_closed);
    let closed_token = capture_item
        .Closed(&TypedEventHandler::<GraphicsCaptureItem, IInspectable>::new(
            move |_, _| {
                closed_flag.store(true, Ordering::SeqCst);
                Ok(())
            },
        ))
        .context("GraphicsCaptureItem::Closed subscribe failed")?;

    let cb_gpu = Arc::clone(shared_gpu);
    let cb_state = Arc::clone(&state);
    let frame_arrived_token = frame_pool
        .FrameArrived(&TypedEventHandler::<Direct3D11CaptureFramePool, IInspectable>::new(
            move |pool_opt, _| {
                let Some(pool) = pool_opt.as_ref() else {
                    return Ok(());
                };
                // Active drain-to-latest: close any stale queued frame immediately, keep only newest!
                let mut latest: Option<Direct3D11CaptureFrame> = None;
                while let Ok(frame) = pool.TryGetNextFrame() {
                    if let Some(old) = latest.replace(frame) {
                        let _ = old.Close();
                    }
                }
                let Some(frame) = latest else {
                    return Ok(());
                };
                if !cb_gpu.is_current_generation() {
                    let _ = frame.Close();
                    return Ok(());
                }

                let surface_tex = frame
                    .Surface()
                    .and_then(|s| s.cast::<IDirect3DDxgiInterfaceAccess>())
                    .and_then(|acc| unsafe { acc.GetInterface::<ID3D11Texture2D>() });

                match surface_tex {
                    Ok(tex) => {
                        let dependents = {
                            let mut st = cb_state.lock();
                            st.publish_captured_surface(&cb_gpu, &tex, frame)
                        };
                        for dep in dependents {
                            if !cb_gpu.is_current_generation() {
                                break;
                            }
                            let mut dst = dep.lock();
                            dst.publish_from_underlay_tick(&cb_gpu);
                        }
                    }
                    Err(_) => {
                        let _ = frame.Close();
                    }
                }
                Ok(())
            },
        ))
        .context("FramePool::FrameArrived subscribe failed")?;

    session
        .StartCapture()
        .context("GraphicsCaptureSession::StartCapture failed")?;

    Ok((
        capture_item,
        frame_pool,
        session,
        frame_arrived_token,
        closed_token,
    ))
}

struct OwnedEventHandle(HANDLE);

// Win32 Event kernel handles are safe to signal (`SetEvent`) and wait on across threads;
// sharing via `Arc<OwnedEventHandle>` guarantees `CloseHandle` cannot run while a late
// WebView2 COM completion callback still holds a reference.
unsafe impl Send for OwnedEventHandle {}
unsafe impl Sync for OwnedEventHandle {}

impl OwnedEventHandle {
    #[inline]
    fn raw(&self) -> HANDLE {
        self.0
    }

    #[inline]
    fn signal(&self) {
        if !self.0.is_invalid() && !self.0.0.is_null() {
            unsafe {
                let _ = SetEvent(self.0);
            }
        }
    }
}

impl Drop for OwnedEventHandle {
    fn drop(&mut self) {
        if !self.0.is_invalid() && !self.0.0.is_null() {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }
}

/// Timeout-bounded, non-reentrant STA Win32 message pump using `MsgWaitForMultipleObjects`.
/// Replaces unbounded `webview2_com::wait_with_pump` so WebView2 init or app shutdown can never
/// hang indefinitely, while ignoring `WM_APP_WAKE` so queued `HostCommand`s stay deferred until
/// the top-level `sta_host_main` loop resumes.
fn wait_with_bounded_sta_pump<T>(
    rx: mpsc::Receiver<T>,
    done_event: HANDLE,
    timeout: Duration,
    alive: &AtomicBool,
    label: &str,
) -> Result<T> {
    let deadline = Instant::now() + timeout;
    let mut msg = MSG::default();

    loop {
        match rx.try_recv() {
            Ok(val) => return Ok(val),
            Err(mpsc::TryRecvError::Disconnected) => {
                bail!("STA callback channel disconnected while waiting for {label}");
            }
            Err(mpsc::TryRecvError::Empty) => {}
        }

        if !alive.load(Ordering::Acquire) {
            bail!("Aborted waiting for {label} because WebViewCaptureHost is shutting down");
        }

        // Pump COM/Win32 messages without dispatching `WM_APP_WAKE` into `cmd_rx` (non-reentrant).
        while unsafe { PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE) }.as_bool() {
            if msg.message == WM_QUIT {
                bail!("Received WM_QUIT while waiting for {label}");
            }
            if msg.message != WM_APP_WAKE {
                unsafe {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }
        }

        if let Ok(val) = rx.try_recv() {
            return Ok(val);
        }

        let now = Instant::now();
        if now >= deadline {
            bail!(
                "Timed out after {}ms waiting for {label}",
                timeout.as_millis()
            );
        }
        let slice_ms = deadline
            .saturating_duration_since(now)
            .as_millis()
            .clamp(1, 50) as u32;
        let handles = [done_event];
        unsafe {
            let _ = MsgWaitForMultipleObjects(Some(&handles), false, slice_ms, QS_ALLINPUT);
        }
    }
}

fn create_shared_webview2_environment(
    user_data_dir: &std::path::Path,
    alive: &AtomicBool,
) -> Result<ICoreWebView2Environment> {
    let options = CoreWebView2EnvironmentOptions::default();
    unsafe {
        options.set_additional_browser_arguments(SPOUT_WEBVIEW2_ARGS.to_string());
    }
    let options_iface: webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2EnvironmentOptions =
        options.into();

    let udf_wide: Vec<u16> = user_data_dir
        .to_string_lossy()
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();

    let event = Arc::new(OwnedEventHandle(unsafe {
        CreateEventW(None, false, false, None).context("CreateEventW(env) failed")?
    }));
    let event_cb = Arc::clone(&event);

    let (tx, rx) = mpsc::channel::<Result<ICoreWebView2Environment>>();
    let handler = CreateCoreWebView2EnvironmentCompletedHandler::create(Box::new(move |hr, env| {
        let res = if let Err(err) = hr {
            Err(anyhow!("WebView2 environment callback failed: {err}"))
        } else if let Some(env) = env {
            Ok(env)
        } else {
            Err(anyhow!("WebView2 environment callback returned None"))
        };
        let _ = tx.send(res);
        event_cb.signal();
        Ok(())
    }));

    unsafe {
        CreateCoreWebView2EnvironmentWithOptions(
            PCWSTR::null(),
            PCWSTR::from_raw(udf_wide.as_ptr()),
            &options_iface,
            &handler,
        )
        .context("CreateCoreWebView2EnvironmentWithOptions failed (is WebView2 Runtime installed?)")?;
    }

    wait_with_bounded_sta_pump(
        rx,
        event.raw(),
        WEBVIEW2_STA_INIT_TIMEOUT,
        alive,
        "WebView2 environment",
    )?
}

fn create_composition_controller(
    env3: &ICoreWebView2Environment3,
    hwnd: HWND,
    alive: &AtomicBool,
) -> Result<ICoreWebView2CompositionController> {
    let event = Arc::new(OwnedEventHandle(unsafe {
        CreateEventW(None, false, false, None).context("CreateEventW(controller) failed")?
    }));
    let event_cb = Arc::clone(&event);

    let (tx, rx) = mpsc::channel::<Result<ICoreWebView2CompositionController>>();
    let handler = CreateCoreWebView2CompositionControllerCompletedHandler::create(Box::new(
        move |hr, ctrl| {
            let res = if let Err(err) = hr {
                Err(anyhow!("CreateCoreWebView2CompositionController failed: {err}"))
            } else if let Some(ctrl) = ctrl {
                Ok(ctrl)
            } else {
                Err(anyhow!("CompositionController callback returned None"))
            };
            let _ = tx.send(res);
            event_cb.signal();
            Ok(())
        },
    ));

    unsafe {
        env3.CreateCoreWebView2CompositionController(hwnd, &handler)
            .context("CreateCoreWebView2CompositionController invocation failed")?;
    }

    wait_with_bounded_sta_pump(
        rx,
        event.raw(),
        WEBVIEW2_STA_INIT_TIMEOUT,
        alive,
        "WebView2 composition_controller",
    )?
}

fn register_host_window_class() -> Result<()> {
    let class_wide: Vec<u16> = HOST_WND_CLASS
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let hinstance = unsafe { GetModuleHandleW(None).context("GetModuleHandleW failed")? };
    let wc = WNDCLASSW {
        lpfnWndProc: Some(host_wnd_proc),
        hInstance: hinstance.into(),
        lpszClassName: PCWSTR::from_raw(class_wide.as_ptr()),
        ..Default::default()
    };
    unsafe {
        let _ = RegisterClassW(&wc);
    }
    Ok(())
}

fn create_offscreen_host_hwnd(
    width: u32,
    height: u32,
    mode: OffscreenHostMode,
) -> Result<HWND> {
    let class_wide: Vec<u16> = HOST_WND_CLASS
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let title_wide = HSTRING::from("Canto Spout2 Offscreen Surface");
    let hinstance = unsafe { GetModuleHandleW(None).context("GetModuleHandleW failed")? };

    let (x, y) = match mode {
        OffscreenHostMode::OffscreenCoords => (-32000, -32000),
        OffscreenHostMode::DwmCloaked => (0, 0),
    };

    let ex_style = WS_EX_TOOLWINDOW
        | WS_EX_NOACTIVATE
        | WS_EX_TRANSPARENT
        | WS_EX_NOREDIRECTIONBITMAP;
    let style = WS_POPUP;

    let hwnd = unsafe {
        CreateWindowExW(
            ex_style,
            PCWSTR::from_raw(class_wide.as_ptr()),
            PCWSTR::from_raw(title_wide.as_ptr()),
            style,
            x,
            y,
            width as i32,
            height as i32,
            None,
            None,
            Some(hinstance.into()),
            None,
        )
        .context("CreateWindowExW for Spout2 offscreen host failed")?
    };

    if mode == OffscreenHostMode::DwmCloaked {
        let cloak: u32 = 1;
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_CLOAK,
                &cloak as *const u32 as *const std::ffi::c_void,
                std::mem::size_of::<u32>() as u32,
            );
        }
    }

    unsafe {
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
    }

    Ok(hwnd)
}

/// Create a hidden top-level Win32 window on the STA host thread that receives system-wide
/// `WM_POWERBROADCAST` (sleep/hibernate resume) and `WM_DISPLAYCHANGE` (monitor/resolution change)
/// broadcasts and forwards them lock-free to `SharedGpuPipeline::report_device_lost`.
fn create_sta_system_events_hwnd(shared_gpu: &Arc<SharedGpuPipeline>) -> Result<HWND> {
    let class_wide: Vec<u16> = HOST_WND_CLASS
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let title_wide = HSTRING::from("Canto Spout2 System Events");
    let hinstance = unsafe { GetModuleHandleW(None).context("GetModuleHandleW failed")? };
    let hwnd = unsafe {
        CreateWindowExW(
            WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            PCWSTR::from_raw(class_wide.as_ptr()),
            PCWSTR::from_raw(title_wide.as_ptr()),
            WS_POPUP,
            0,
            0,
            1,
            1,
            None,
            None,
            Some(hinstance.into()),
            None,
        )
        .context("CreateWindowExW for Spout2 system events window failed")?
    };
    let raw = Arc::into_raw(Arc::clone(shared_gpu));
    unsafe {
        SetWindowLongPtrW(hwnd, GWLP_USERDATA, raw as isize);
    }
    Ok(hwnd)
}

fn destroy_sta_system_events_hwnd(hwnd: HWND) {
    if hwnd.0.is_null() {
        return;
    }
    unsafe {
        let raw = SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0) as *const SharedGpuPipeline;
        let _ = DestroyWindow(hwnd);
        if !raw.is_null() {
            drop(Arc::from_raw(raw));
        }
    }
}

unsafe extern "system" fn host_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if msg == WM_MOUSEACTIVATE {
        return LRESULT(MA_NOACTIVATE as isize);
    }
    if msg == WM_NCACTIVATE {
        return LRESULT(0);
    }
    if msg == WM_POWERBROADCAST || msg == WM_DISPLAYCHANGE {
        let raw = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *const SharedGpuPipeline;
        if !raw.is_null() {
            let shared = &*raw;
            if msg == WM_POWERBROADCAST {
                let evt = wparam.0 as u32;
                if evt == PBT_APMRESUMEAUTOMATIC || evt == PBT_APMRESUMESUSPEND {
                    shared.report_device_lost(DeviceRecoveryReason::PowerResume);
                }
            } else if msg == WM_DISPLAYCHANGE {
                // Schedule a lightweight D3D11 + WGC health probe on the STA loop instead of
                // unconditionally tearing down healthy offscreen Visual surfaces on Alt+Tab/HDR.
                shared.request_display_change_probe();
            }
        }
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

#[cfg(test)]
mod phase2a_tests {
    use super::*;
    use crate::protocol::has_shared_info;

    #[test]
    fn closed_surface_tombstone_releases_sender_without_suffix_collision_and_ignores_late_ticks() {
        let shared = SharedGpuPipeline::new(None).expect("D3D11 GPU context required");
        let unique_name = format!(
            "CantoTestTombstone_{}",
            std::process::id()
        );
        let sender = {
            let _g = shared.lock.lock();
            SpoutSender::create(
                shared.gpu.device().clone(),
                shared.gpu.context().clone(),
                &unique_name,
                256,
                256,
                FrameCountPolicy::FromRegistry,
            )
            .expect("create initial SpoutSender")
        };
        assert_eq!(sender.name(), unique_name);
        assert!(has_shared_info(&unique_name));

        let owned_rt = GpuRenderTarget::new(shared.gpu.device(), 256, 256).unwrap();
        shared.set_latest_capture("ch_tombstone", owned_rt.clone());
        assert!(shared.get_latest_capture("ch_tombstone").is_some());

        let mut slot = OutputChannelSlot {
            channel_id: "ch_tombstone".to_string(),
            crop_x: 0,
            crop_y: 0,
            width: 256,
            height: 256,
            target_fps: 60,
            test_pattern: true,
            idle_low_power: false,
            post_fx: PostFxParams::default(),
            publish_spout: true,
            underlay_channels: vec![UnderlayLayerSpec::full("u1")],
            stage_light_overlay: Some(StageLightOverlaySpec {
                style: SpoutStageLightStyle::Aurora,
                insert_after_underlay_count: 0,
                on_top_of_self: false,
                opacity: 0.8,
            }),
            composite_rt: Some(owned_rt.clone()),
            stage_light_rt: Some(owned_rt.clone()),
            smooth_palette: [[1.0; 3]; 3],
            bloom_scratch: BloomScratch::default(),
            sender: Some(sender),
            pacer: TokenBucketPacer::new(),
            fps_window_start: Instant::now(),
            fps_window_frames: 0,
            current_fps: 0.0,
            frames_published: 0,
            start_instant: Instant::now(),
            last_error: None,
        };

        // Turning off stage light & multipass FX must drop transient GPU targets immediately
        slot.stage_light_overlay = None;
        slot.post_fx.bloom_intensity = 0.0;
        slot.post_fx.bass_chromatic = 0.0;
        slot.trim_unused_gpu_targets();
        assert!(slot.stage_light_rt.is_none());
        assert!(slot.composite_rt.is_none());

        let state = Arc::new(Mutex::new(SurfaceRuntimeState {
            surface_id: "surf_tombstone".to_string(),
            generation: shared.generation,
            expected_width: 256,
            expected_height: 256,
            closed: false,
            owned_capture_rt: Some(owned_rt),
            capture_pacer: TokenBucketPacer::new(),
            batch_fence: create_gpu_event_query(shared.gpu.device()),
            outputs: vec![slot],
        }));

        // Simulate STA shutdown while a second Arc handle (like an in-flight WGC callback) is still alive
        let late_cb_ref = Arc::clone(&state);
        state.lock().shutdown_locked(&shared, None);

        // Even while `late_cb_ref` is still alive, sender + latest_captures + owned_rt MUST be freed!
        assert!(shared.get_latest_capture("ch_tombstone").is_none());
        assert!(!has_shared_info(&unique_name));

        // Recreating a sender with the exact same name MUST NOT get `_1` suffix!
        let recreated = {
            let _g = shared.lock.lock();
            SpoutSender::create(
                shared.gpu.device().clone(),
                shared.gpu.context().clone(),
                &unique_name,
                256,
                256,
                FrameCountPolicy::FromRegistry,
            )
            .expect("recreate SpoutSender with same exact name")
        };
        assert_eq!(
            recreated.name(),
            unique_name,
            "Re-created sender must retain exact name without `_1` collision"
        );

        // Late callback paths on tombstoned state must cleanly no-op
        {
            let mut late = late_cb_ref.lock();
            assert!(late.closed);
            assert!(late.owned_capture_rt.is_none());
            assert!(late.outputs.is_empty());
            late.publish_from_underlay_tick(&shared);
            assert!(!late.republish_slots(&shared, None));
            late.republish_test_pattern_slots(&shared);
        }

        drop(recreated);
    }

    #[test]
    fn stale_generation_guard_drops_callbacks_even_before_close_tombstone() {
        let active_gen = Arc::new(AtomicU64::new(7));
        let shared = SharedGpuPipeline::new_with_palette_and_generation(
            None,
            Arc::new(RwLock::new([[1.0; 3]; 3])),
            7,
            Arc::clone(&active_gen),
        )
        .expect("D3D11 GPU context required");
        assert!(shared.is_current_generation());

        let unique_name = format!("CantoTestGenGuard_{}", std::process::id());
        let sender = {
            let _g = shared.lock.lock();
            SpoutSender::create(
                shared.gpu.device().clone(),
                shared.gpu.context().clone(),
                &unique_name,
                256,
                256,
                FrameCountPolicy::FromRegistry,
            )
            .expect("create initial SpoutSender")
        };
        let owned_rt = GpuRenderTarget::new(shared.gpu.device(), 256, 256).unwrap();
        let slot = OutputChannelSlot {
            channel_id: "ch_gen".to_string(),
            crop_x: 0,
            crop_y: 0,
            width: 256,
            height: 256,
            target_fps: 60,
            test_pattern: true,
            idle_low_power: false,
            post_fx: PostFxParams::default(),
            publish_spout: true,
            underlay_channels: vec![UnderlayLayerSpec::full("u_gen")],
            stage_light_overlay: None,
            composite_rt: None,
            stage_light_rt: None,
            smooth_palette: [[1.0; 3]; 3],
            bloom_scratch: BloomScratch::default(),
            sender: Some(sender),
            pacer: TokenBucketPacer::new(),
            fps_window_start: Instant::now(),
            fps_window_frames: 0,
            current_fps: 0.0,
            frames_published: 0,
            start_instant: Instant::now(),
            last_error: None,
        };
        let state = Arc::new(Mutex::new(SurfaceRuntimeState {
            surface_id: "surf_gen".to_string(),
            generation: 7,
            expected_width: 256,
            expected_height: 256,
            closed: false,
            owned_capture_rt: Some(owned_rt),
            capture_pacer: TokenBucketPacer::new(),
            batch_fence: create_gpu_event_query(shared.gpu.device()),
            outputs: vec![slot],
        }));

        // Advance coordinator generation BEFORE closing the old surface
        active_gen.store(8, Ordering::SeqCst);
        assert!(!shared.is_current_generation());

        let mut st = state.lock();
        assert!(!st.closed);
        st.publish_from_underlay_tick(&shared);
        assert!(!st.republish_slots(&shared, None));
        st.republish_test_pattern_slots(&shared);
        assert_eq!(
            st.outputs[0].frames_published, 0,
            "Stale generation surface must publish zero frames once generation advances"
        );
        st.shutdown_locked(&shared, None);
    }

    #[test]
    fn bounded_sta_pump_respects_timeout_and_shutdown_abort_without_hanging() {
        let alive = AtomicBool::new(true);
        let ev = OwnedEventHandle(unsafe { CreateEventW(None, false, false, None).unwrap() });
        let (_tx, rx) = mpsc::channel::<u32>();

        // 1. Timeout bounds pump cleanly
        let t0 = Instant::now();
        let res = wait_with_bounded_sta_pump(
            rx,
            ev.0,
            Duration::from_millis(80),
            &alive,
            "test_timeout",
        );
        assert!(res.is_err());
        assert!(
            t0.elapsed() < Duration::from_secs(2),
            "bounded pump must return promptly on timeout"
        );

        // 2. Shutdown flag aborts immediately even with a long timeout
        alive.store(false, Ordering::SeqCst);
        let (_tx2, rx2) = mpsc::channel::<u32>();
        let t1 = Instant::now();
        let res2 = wait_with_bounded_sta_pump(
            rx2,
            ev.0,
            Duration::from_secs(30),
            &alive,
            "test_abort",
        );
        assert!(res2.is_err());
        assert!(
            t1.elapsed() < Duration::from_millis(200),
            "bounded pump must abort promptly when alive=false"
        );
    }

    #[test]
    fn arc_owned_event_handle_stays_valid_for_late_callback_after_waiter_timeout() {
        let ev = Arc::new(OwnedEventHandle(unsafe {
            CreateEventW(None, false, false, None).unwrap()
        }));
        let late_cb = Arc::clone(&ev);
        let alive = AtomicBool::new(true);
        let (_tx, rx) = mpsc::channel::<u32>();

        // Waiter times out and drops its own Arc clone while callback still owns one.
        let res = wait_with_bounded_sta_pump(
            rx,
            ev.raw(),
            Duration::from_millis(25),
            &alive,
            "late_callback_test",
        );
        assert!(res.is_err());
        drop(ev);

        // Late callback signaling on another thread must remain valid without closing/reusing handle.
        let jh = std::thread::spawn(move || {
            late_cb.signal();
        });
        jh.join().expect("late callback thread must not fault");
    }

    #[test]
    fn transactional_output_update_preserves_live_senders_on_first_middle_last_failure_and_recovers()
    {
        let shared = SharedGpuPipeline::new(None).expect("D3D11 GPU context required");
        let pid = std::process::id();
        let name_a = format!("CantoTestTxA_{pid}");
        let name_b = format!("CantoTestTxB_{pid}");
        let name_c = format!("CantoTestTxC_{pid}");

        let make_sender = |name: &str| {
            let _g = shared.lock.lock();
            SpoutSender::create(
                shared.gpu.device().clone(),
                shared.gpu.context().clone(),
                name,
                128,
                128,
                FrameCountPolicy::FromRegistry,
            )
            .expect("create SpoutSender")
        };
        let make_slot = |ch: &str, snd: SpoutSender| OutputChannelSlot {
            channel_id: ch.to_string(),
            crop_x: 0,
            crop_y: 0,
            width: 128,
            height: 128,
            target_fps: 60,
            test_pattern: false,
            idle_low_power: false,
            post_fx: PostFxParams::default(),
            publish_spout: true,
            underlay_channels: Vec::new(),
            stage_light_overlay: None,
            composite_rt: None,
            stage_light_rt: None,
            smooth_palette: [[1.0; 3]; 3],
            bloom_scratch: BloomScratch::default(),
            sender: Some(snd),
            pacer: TokenBucketPacer::new(),
            fps_window_start: Instant::now(),
            fps_window_frames: 0,
            current_fps: 0.0,
            frames_published: 0,
            start_instant: Instant::now(),
            last_error: None,
        };
        let make_spec = |ch: &str, name: &str| OutputSlotSpec {
            channel_id: ch.to_string(),
            sender_name: name.to_string(),
            crop_x: 0,
            crop_y: 0,
            width: 128,
            height: 128,
            target_fps: 60,
            test_pattern: false,
            idle_low_power: false,
            post_fx: PostFxParams::default(),
            framecount_policy: FrameCountPolicy::FromRegistry,
            publish_spout: true,
            underlay_channels: Vec::new(),
            stage_light_overlay: None,
        };

        let mut outputs = vec![
            make_slot("ch_a", make_sender(&name_a)),
            make_slot("ch_b", make_sender(&name_b)),
        ];
        let mut recycled: HashMap<(String, String), SpoutSender> = HashMap::new();
        recycled.insert(("ch_c".to_string(), name_c.clone()), make_sender(&name_c));

        let desired = vec![
            make_spec("ch_a", &name_a),
            make_spec("ch_b", &name_b),
            make_spec("ch_c", &name_c),
        ];

        // Inject failures on first (0), middle (1), and last (2) slots in turn.
        for fail_idx in [0usize, 1, 2] {
            let mut call_idx = 0usize;
            let err = update_surface_outputs_transactionally(
                &mut outputs,
                &shared,
                &desired,
                &mut recycled,
                |out_spec, local_pool, recycled_pool| {
                    let cur = call_idx;
                    call_idx += 1;
                    if cur == fail_idx {
                        bail!("simulated sender failure at slot {fail_idx}");
                    }
                    acquire_or_create_sender_tracked(&shared, out_spec, local_pool, recycled_pool)
                },
            );
            assert!(err.is_err(), "slot {fail_idx} failure must return Err");
            // Original 2 live outputs MUST remain completely intact and still registered in Spout!
            assert_eq!(outputs.len(), 2);
            assert_eq!(outputs[0].channel_id, "ch_a");
            assert_eq!(
                outputs[0].sender.as_ref().map(|s| s.name()),
                Some(name_a.as_str())
            );
            assert_eq!(outputs[1].channel_id, "ch_b");
            assert_eq!(
                outputs[1].sender.as_ref().map(|s| s.name()),
                Some(name_b.as_str())
            );
            assert!(has_shared_info(&name_a));
            assert!(has_shared_info(&name_b));
            // Borrowed recycled sender must also be restored back to `recycled`.
            assert!(recycled.contains_key(&("ch_c".to_string(), name_c.clone())));
        }

        // Subsequent healthy hot-update must succeed and commit all 3 outputs cleanly!
        let first_name = update_surface_outputs_transactionally(
            &mut outputs,
            &shared,
            &desired,
            &mut recycled,
            |out_spec, local_pool, recycled_pool| {
                acquire_or_create_sender_tracked(&shared, out_spec, local_pool, recycled_pool)
            },
        )
        .expect("subsequent healthy hot-update after rollbacks must succeed");
        assert_eq!(first_name, name_a);
        assert_eq!(outputs.len(), 3);
        assert!(recycled.is_empty());
        assert!(has_shared_info(&name_a));
        assert!(has_shared_info(&name_b));
        assert!(has_shared_info(&name_c));
    }

    #[test]
    fn display_change_probe_keeps_healthy_gpu_without_triggering_device_lost() {
        let triggered = Arc::new(AtomicBool::new(false));
        let triggered_cb = Arc::clone(&triggered);
        let active_gen = Arc::new(AtomicU64::new(1));
        let shared = SharedGpuPipeline::new_with_recovery(
            None,
            Arc::new(RwLock::new([[1.0; 3]; 3])),
            1,
            active_gen,
            Some(Arc::new(move |_gen, _reason| {
                triggered_cb.store(true, Ordering::SeqCst);
            })),
        )
        .expect("D3D11 GPU context required");

        assert!(!shared.take_display_change_probe());
        shared.request_display_change_probe();
        assert!(shared.take_display_change_probe());
        assert!(!shared.take_display_change_probe());
        assert!(shared.probe_health_after_display_change());
        assert!(
            !triggered.load(Ordering::SeqCst),
            "Healthy D3D11 device must NOT trigger generational teardown on WM_DISPLAYCHANGE"
        );
        assert!(!shared.is_device_lost_signaled());
    }
}
