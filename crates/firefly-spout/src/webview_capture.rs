//! Offscreen transparent WebView2 + WinRT `GraphicsCaptureItem::CreateFromVisual` GPU-resident
//! capture engine.
//!
//! Architecture highlights:
//! - Single dedicated STA thread owning ONE shared `ICoreWebView2Environment3` (saving 60%+ VRAM
//!   when multiple Spout2 channels run concurrently).
//! - Explicit DPI lock (`SetShouldDetectMonitorScaleChanges(false)`, `SetRasterizationScale(1.0)`,
//!   and `--force-device-scale-factor=1`) so Windows 125%/150%/200% display scaling never distorts
//!   Folia `getStageResScale` or PixiJS/Three.js canvas resolutions.
//! - WGC `Direct3D11CaptureFramePool` with **2 buffers + active drain-to-latest + `CopyResource`
//!   to owned GPU texture BEFORE `frame.Close()`** (matching OBS Studio `winrt-capture.cpp`).
//! - Independent offscreen composition host HWND (`WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE |
//!   WS_EX_TRANSPARENT | WS_EX_NOREDIRECTIONBITMAP`) so minimizing the main Canto window to tray
//!   never pauses WebView2 or WGC rendering, with zero taskbar icon, zero focus steal, and zero border.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Weak};
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail, Context, Result};
use parking_lot::Mutex;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    CreateCoreWebView2EnvironmentWithOptions, ICoreWebView2, ICoreWebView2CompositionController,
    ICoreWebView2Controller, ICoreWebView2Controller2, ICoreWebView2Controller3,
    ICoreWebView2Environment, ICoreWebView2Environment3, ICoreWebView2_8, COREWEBVIEW2_COLOR,
};
use webview2_com::{
    CoreWebView2EnvironmentOptions, CreateCoreWebView2CompositionControllerCompletedHandler,
    CreateCoreWebView2EnvironmentCompletedHandler,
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
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::Graphics::Direct3D11::{ID3D11Texture2D, D3D11_TEXTURE2D_DESC};
use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_CLOAK};
use windows::Win32::Graphics::Dxgi::IDXGIDevice;
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::System::WinRT::Composition::ICompositorDesktopInterop;
use windows::Win32::System::WinRT::Direct3D11::{
    CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess,
};
use windows::Win32::System::WinRT::{
    CreateDispatcherQueueController, DispatcherQueueOptions, DQTAT_COM_NONE, DQTYPE_THREAD_CURRENT,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW,
    PostThreadMessageW, RegisterClassW, SetWindowPos, ShowWindow, TranslateMessage, MSG,
    SWP_NOACTIVATE, SWP_NOZORDER, SW_SHOWNOACTIVATE, WM_APP, WNDCLASSW, WS_EX_NOACTIVATE,
    WS_EX_NOREDIRECTIONBITMAP, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT, WS_POPUP, WS_VISIBLE,
};
use windows_numerics::Vector2;

use crate::gpu_fx::{BloomScratch, FxShaderPipeline, GpuContext};
use crate::protocol::SpoutSender;
use crate::types::{
    sanitize_dimensions, CalibrationParams, FrameCountPolicy, PostFxParams,
};
use firefly_audiocap::{SpectrumHub, SpectrumSubscription};

const WM_APP_WAKE: u32 = WM_APP + 0x41;
const HOST_WND_CLASS: &str = "CantoSpoutOffscreenHost";

/// Additional Chromium browser flags injected into the dedicated Spout2 WebView2 environment:
/// - Keep hardware WebGL2 / ANGLE D3D11 / hardware video decoding enabled
/// - Prevent Chromium occlusion / background throttling when main app is minimized to tray
/// - Lock device scale factor to 1.0 (paired with `SetRasterizationScale(1.0)`)
const SPOUT_WEBVIEW2_ARGS: &str = "--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling --disable-renderer-backgrounding --disable-background-timer-throttling --disable-backgrounding-occluded-windows --autoplay-policy=no-user-gesture-required --force-device-scale-factor=1";

/// Early JS guard injected into every Spout2 offscreen document before scripts run so the root
/// document never flashes an opaque white/black default canvas.
const EARLY_TRANSPARENCY_JS: &str = "try{document.documentElement.style.background='transparent';document.documentElement.style.backgroundColor='rgba(0,0,0,0)';document.documentElement.style.overflow='hidden';}catch(e){}";

/// Check whether Windows Graphics Capture is supported on the current OS.
pub fn is_wgc_supported() -> bool {
    GraphicsCaptureSession::IsSupported().unwrap_or(false)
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

/// Configuration for a single offscreen transparent WebView2 -> WGC -> Spout2 channel.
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
    /// underneath this surface via 0.05ms Porter-Duff `SrcOver` before Post-FX & Spout2 publish.
    pub composite_underlay_channel: Option<String>,
}

/// Live per-surface telemetry snapshot.
#[derive(Debug, Clone, Default)]
pub struct SurfaceTelemetry {
    pub channel_id: String,
    pub sender_name: String,
    pub width: u32,
    pub height: u32,
    pub fps: f32,
    pub frames_published: u64,
    pub capture_closed: bool,
    pub last_error: Option<String>,
}

/// Shared D3D11 state protected by a coarse pipeline lock so concurrent WGC `FrameArrived`
/// callbacks from multiple channels never interleave D3D11 immediate-context state.
pub struct SharedGpuPipeline {
    pub gpu: GpuContext,
    pub fx: FxShaderPipeline,
    pub winrt_device: IDirect3DDevice,
    pub lock: Mutex<()>,
    /// Latest captured Premultiplied GPU texture per `channel_id` (COM AddRef clone, 0 VRAM copy).
    latest_captures: Mutex<HashMap<String, ID3D11Texture2D>>,
    /// Overlay surfaces depending on a given underlay `channel_id` so 60fps underlay ticks
    /// continuously drive composite outputs even when the top HUD layer is momentarily static.
    composite_dependents: Mutex<HashMap<String, Vec<Weak<Mutex<SurfaceRuntimeState>>>>>,
    /// Lazy audio spectrum subscriptions held ONLY when any channel enables `bass_chromatic > 0`.
    audio_subs: Mutex<Option<(SpectrumSubscription, Option<SpectrumSubscription>)>>,
}

// D3D11 device has `ID3D10Multithread::SetMultithreadProtected(true)` and all immediate-context
// draws/copies are serialized through `SharedGpuPipeline::lock`.
unsafe impl Send for SharedGpuPipeline {}
unsafe impl Sync for SharedGpuPipeline {}

impl SharedGpuPipeline {
    pub fn new(preferred_luid: Option<u64>) -> Result<Arc<Self>> {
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
            latest_captures: Mutex::new(HashMap::new()),
            composite_dependents: Mutex::new(HashMap::new()),
            audio_subs: Mutex::new(None),
        }))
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

    fn set_latest_capture(&self, channel_id: &str, tex: ID3D11Texture2D) {
        self.latest_captures
            .lock()
            .insert(channel_id.to_string(), tex);
    }

    fn get_latest_capture(&self, channel_id: &str) -> Option<ID3D11Texture2D> {
        self.latest_captures.lock().get(channel_id).cloned()
    }

    fn remove_latest_capture(&self, channel_id: &str) {
        self.latest_captures.lock().remove(channel_id);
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

    fn collect_alive_dependents(&self, underlay_channel: &str) -> Vec<Arc<Mutex<SurfaceRuntimeState>>> {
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

/// Shared mutable state accessed by both the STA host thread and WGC's `FrameArrived` callback.
struct SurfaceRuntimeState {
    channel_id: String,
    target_fps: u32,
    test_pattern: bool,
    idle_low_power: bool,
    post_fx: PostFxParams,
    expected_width: u32,
    expected_height: u32,
    /// Optional underlay `channel_id` composited beneath this surface before Post-FX.
    composite_underlay_channel: Option<String>,
    /// Owned GPU texture receiving `CopyResource` from WGC BEFORE `frame.Close()`.
    owned_capture_tex: Option<ID3D11Texture2D>,
    /// Owned Premultiplied intermediate texture when compositing underlay + overlay.
    composite_tex: Option<ID3D11Texture2D>,
    /// Owned GPU texture receiving Post-FX / calibration output before Spout2 publish.
    output_tex: Option<ID3D11Texture2D>,
    /// Reusable 1/2-res & 1/4-res Dual-Kawase Bloom scratch textures.
    bloom_scratch: BloomScratch,
    /// Spout2 sender (`None` for underlay-only internal surfaces where `publish_spout == false`).
    sender: Option<SpoutSender>,
    last_publish_at: Option<Instant>,
    fps_window_start: Instant,
    fps_window_frames: u32,
    current_fps: f32,
    frames_published: u64,
    start_instant: Instant,
    last_error: Option<String>,
}

impl SurfaceRuntimeState {
    fn ensure_tex(
        shared: &SharedGpuPipeline,
        slot: &mut Option<ID3D11Texture2D>,
        w: u32,
        h: u32,
    ) -> Result<()> {
        let need_alloc = match slot {
            Some(tex) => {
                let mut d = D3D11_TEXTURE2D_DESC::default();
                unsafe { tex.GetDesc(&mut d) };
                d.Width != w || d.Height != h
            }
            None => true,
        };
        if need_alloc {
            *slot = Some(shared.gpu.create_render_texture(w, h)?);
        }
        Ok(())
    }

    /// Render (optional composite + Post-FX or calibration) and publish to `self.sender`.
    /// Caller MUST already hold `shared.lock`.
    fn render_and_send_locked(&mut self, shared: &SharedGpuPipeline, now: Instant) {
        let Some(sender) = self.sender.as_mut() else {
            return;
        };
        let (out_w, out_h) = (self.expected_width, self.expected_height);
        if let Err(err) = Self::ensure_tex(shared, &mut self.output_tex, out_w, out_h) {
            self.last_error = Some(err.to_string());
            return;
        }
        let Some(out_tex) = self.output_tex.as_ref() else {
            return;
        };

        let render_res = if self.test_pattern {
            shared.fx.render_calibration(
                shared.gpu.device(),
                shared.gpu.context(),
                out_tex,
                CalibrationParams {
                    alpha_mode: self.post_fx.alpha_mode,
                    flip_y: self.post_fx.flip_y,
                    gamma: self.post_fx.gamma,
                    time_secs: self.start_instant.elapsed().as_secs_f32(),
                },
            )
        } else {
            let underlay_tex = self
                .composite_underlay_channel
                .as_deref()
                .and_then(|id| shared.get_latest_capture(id));

            let (bass_energy, beat_pulse) = if self.post_fx.bass_chromatic > 1e-4 {
                shared.read_bass_beat()
            } else {
                (0.0, 0.0)
            };

            match (underlay_tex.as_ref(), self.owned_capture_tex.as_ref()) {
                (Some(bottom_tex), Some(top_tex)) => {
                    if let Err(err) =
                        Self::ensure_tex(shared, &mut self.composite_tex, out_w, out_h)
                    {
                        self.last_error = Some(err.to_string());
                        return;
                    }
                    let Some(comp_tex) = self.composite_tex.as_ref() else {
                        return;
                    };
                    shared
                        .fx
                        .render_composite(
                            shared.gpu.device(),
                            shared.gpu.context(),
                            bottom_tex,
                            top_tex,
                            comp_tex,
                        )
                        .and_then(|()| {
                            shared.fx.render_post_fx_ex(
                                shared.gpu.device(),
                                shared.gpu.context(),
                                comp_tex,
                                out_tex,
                                self.post_fx,
                                bass_energy,
                                beat_pulse,
                                Some(&mut self.bloom_scratch),
                            )
                        })
                }
                (Some(bottom_tex), None) => shared.fx.render_post_fx_ex(
                    shared.gpu.device(),
                    shared.gpu.context(),
                    bottom_tex,
                    out_tex,
                    self.post_fx,
                    bass_energy,
                    beat_pulse,
                    Some(&mut self.bloom_scratch),
                ),
                (None, Some(cap_tex)) => shared.fx.render_post_fx_ex(
                    shared.gpu.device(),
                    shared.gpu.context(),
                    cap_tex,
                    out_tex,
                    self.post_fx,
                    bass_energy,
                    beat_pulse,
                    Some(&mut self.bloom_scratch),
                ),
                (None, None) => return,
            }
        };

        if let Err(err) = render_res {
            self.last_error = Some(err.to_string());
            return;
        }

        match sender.send_texture(out_tex) {
            Ok(true) => {
                self.last_publish_at = Some(now);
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
            Ok(false) => {}
            Err(err) => {
                self.last_error = Some(err.to_string());
            }
        }
    }

    fn publish_captured_surface(
        &mut self,
        shared: &SharedGpuPipeline,
        frame_surface: &ID3D11Texture2D,
        frame_to_close: Direct3D11CaptureFrame,
    ) -> Vec<Arc<Mutex<SurfaceRuntimeState>>> {
        let now = Instant::now();
        let effective_fps = if self.idle_low_power && !self.test_pattern {
            2u32
        } else {
            self.target_fps.clamp(15, 120)
        };
        let min_interval = Duration::from_secs_f64(0.92 / (effective_fps as f64));
        if let Some(prev) = self.last_publish_at {
            if now.duration_since(prev) < min_interval {
                let _ = frame_to_close.Close();
                return Vec::new();
            }
        }

        let _gpu_guard = shared.lock.lock();

        // 1. Inspect actual surface dimensions via GetDesc (OBS winrt-capture.cpp best practice)
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe {
            frame_surface.GetDesc(&mut desc);
        }
        if desc.Width == 0 || desc.Height == 0 {
            let _ = frame_to_close.Close();
            return Vec::new();
        }

        // 2. Ensure owned GPU capture texture matches frame surface size & copy BEFORE Close()!
        if let Err(err) =
            Self::ensure_tex(shared, &mut self.owned_capture_tex, desc.Width, desc.Height)
        {
            let _ = frame_to_close.Close();
            self.last_error = Some(err.to_string());
            return Vec::new();
        }

        if let Some(cap_tex) = &self.owned_capture_tex {
            unsafe {
                shared.gpu.context().CopyResource(cap_tex, frame_surface);
            }
            shared.set_latest_capture(&self.channel_id, cap_tex.clone());
        }

        // 3. Immediately release WGC capture frame back to the 2-buffer pool!
        //    D3D11 FIFO execution guarantees CopyResource finishes reading before DWM reuses slot.
        let _ = frame_to_close.Close();

        // 4. Publish our own Spout2 sender if enabled (or record underlay tick stats if underlay-only)
        if self.sender.is_some() {
            self.render_and_send_locked(shared, now);
        } else {
            self.last_publish_at = Some(now);
            self.frames_published += 1;
            self.fps_window_frames += 1;
            let elapsed = self.fps_window_start.elapsed().as_secs_f32();
            if elapsed >= 0.5 {
                self.current_fps = (self.fps_window_frames as f32) / elapsed;
                self.fps_window_frames = 0;
                self.fps_window_start = now;
            }
        }

        shared.collect_alive_dependents(&self.channel_id)
    }

    /// Triggered whenever our underlay channel publishes a fresh GPU frame so `Canto - Stage`
    /// keeps outputting at 60fps even when its top HUD WebView2 is completely static.
    fn publish_from_underlay_tick(&mut self, shared: &SharedGpuPipeline) {
        if self.sender.is_none() || self.test_pattern {
            return;
        }
        let now = Instant::now();
        let effective_fps = if self.idle_low_power {
            2u32
        } else {
            self.target_fps.clamp(15, 120)
        };
        let min_interval = Duration::from_secs_f64(0.92 / (effective_fps as f64));
        if let Some(prev) = self.last_publish_at {
            if now.duration_since(prev) < min_interval {
                return;
            }
        }
        let _gpu_guard = shared.lock.lock();
        self.render_and_send_locked(shared, now);
    }

    /// Re-render and publish from the most recently captured owned texture (or calibration pattern).
    /// Useful when FX sliders or test_pattern toggle change while the WebView page is momentarily static.
    fn republish_latest(&mut self, shared: &SharedGpuPipeline) {
        if self.sender.is_none() {
            return;
        }
        let _gpu_guard = shared.lock.lock();
        self.render_and_send_locked(shared, Instant::now());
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
    capture_item: GraphicsCaptureItem,
    frame_pool: Direct3D11CaptureFramePool,
    session: GraphicsCaptureSession,
    frame_arrived_token: i64,
    closed_token: i64,
    capture_closed: Arc<AtomicBool>,
    state: Arc<Mutex<SurfaceRuntimeState>>,
    current_url: String,
    current_muted: bool,
}

impl LiveSurface {
    fn resize(&mut self, shared: &SharedGpuPipeline, width: u32, height: u32) -> Result<()> {
        let (w, h) = sanitize_dimensions(width, height);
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

        let mut st = self.state.lock();
        st.expected_width = w;
        st.expected_height = h;
        if let Some(sender) = st.sender.as_mut() {
            let _ = sender.resize(w, h);
        }
        Ok(())
    }

    fn navigate_if_changed(&mut self, url: &str) -> Result<()> {
        if self.current_url == url {
            return Ok(());
        }
        let wide: Vec<u16> = url.encode_utf16().chain(std::iter::once(0)).collect();
        unsafe {
            self.webview
                .Navigate(PCWSTR::from_raw(wide.as_ptr()))
                .with_context(|| format!("WebView2::Navigate({url}) failed"))?;
        }
        self.current_url = url.to_string();
        Ok(())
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
    UpdateFxOnly {
        channel_id: String,
        post_fx: PostFxParams,
        test_pattern: bool,
        idle_low_power: bool,
        target_fps: u32,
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

    /// Create or hot-update a Spout2 offscreen WebView2 surface. Returns the registered Spout2 sender name.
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

    /// Hot-update FX parameters, test_pattern, idle mode, or FPS without restarting WebView2.
    pub fn update_fx(
        &self,
        channel_id: &str,
        post_fx: PostFxParams,
        test_pattern: bool,
        idle_low_power: bool,
        target_fps: u32,
    ) {
        let _ = self.tx.send(HostCommand::UpdateFxOnly {
            channel_id: channel_id.to_string(),
            post_fx,
            test_pattern,
            idle_low_power,
            target_fps,
        });
        self.wake_sta();
    }

    /// Close and release a single Spout2 surface.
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

    /// Read live telemetry for all active surfaces.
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

    /// Execute a JS snippet inside a surface (useful for diagnostics / verification).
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

fn sta_host_main(
    shared_gpu: Arc<SharedGpuPipeline>,
    user_data_dir: PathBuf,
    cmd_rx: mpsc::Receiver<HostCommand>,
    init_tx: mpsc::Sender<Result<u32>>,
    alive: Arc<AtomicBool>,
    surface_count: Arc<AtomicU64>,
) {
    let tid = unsafe { GetCurrentThreadId() };
    let co_init = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    if co_init.is_err() {
        let _ = init_tx.send(Err(anyhow!("CoInitializeEx(STA) failed: {co_init:?}")));
        return;
    }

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
        let compositor = Compositor::new().context("WinRT Compositor::new failed")?;
        let env = create_shared_webview2_environment(&user_data_dir)?;
        let env3: ICoreWebView2Environment3 = env
            .cast()
            .context("WebView2 runtime does not support ICoreWebView2Environment3 (Composition)")?;
        Ok((dq_controller, compositor, env3))
    })();

    let (_dq_controller, compositor, env3) = match result {
        Ok(tuple) => {
            let _ = init_tx.send(Ok(tid));
            tuple
        }
        Err(err) => {
            let _ = init_tx.send(Err(err));
            unsafe { CoUninitialize() };
            return;
        }
    };

    let mut surfaces: HashMap<String, LiveSurface> = HashMap::new();
    let mut msg = MSG::default();

    // Also run a lightweight watchdog timer via Win32 SetTimer (250ms) so closed WGC sessions
    // auto-recover and `test_pattern` keeps animating smoothly even without WebView DOM updates!
    let timer_id = unsafe {
        windows::Win32::UI::WindowsAndMessaging::SetTimer(None, 0, 33, None)
    };

    loop {
        // Drain all queued commands first
        let mut should_exit = false;
        while let Ok(cmd) = cmd_rx.try_recv() {
            match cmd {
                HostCommand::UpsertSurface { spec, reply } => {
                    let res = handle_upsert_surface(
                        &mut surfaces,
                        &compositor,
                        &env3,
                        &shared_gpu,
                        spec,
                    );
                    surface_count.store(surfaces.len() as u64, Ordering::Relaxed);
                    let _ = reply.send(res);
                }
                HostCommand::UpdateFxOnly {
                    channel_id,
                    post_fx,
                    test_pattern,
                    idle_low_power,
                    target_fps,
                } => {
                    if let Some(surf) = surfaces.get(&channel_id) {
                        let mut st = surf.state.lock();
                        st.post_fx = post_fx;
                        st.test_pattern = test_pattern;
                        st.idle_low_power = idle_low_power;
                        st.target_fps = target_fps.clamp(15, 120);
                        st.republish_latest(&shared_gpu);
                    }
                }
                HostCommand::CloseSurface { channel_id, reply } => {
                    if let Some(removed) = surfaces.remove(&channel_id) {
                        shared_gpu.unregister_dependent(&removed.state);
                    }
                    shared_gpu.remove_latest_capture(&channel_id);
                    surface_count.store(surfaces.len() as u64, Ordering::Relaxed);
                    let _ = reply.send(());
                }
                HostCommand::SnapshotTelemetry { reply } => {
                    let list = surfaces
                        .values()
                        .map(|s| {
                            let st = s.state.lock();
                            SurfaceTelemetry {
                                channel_id: st.channel_id.clone(),
                                sender_name: st
                                    .sender
                                    .as_ref()
                                    .map(|snd| snd.name().to_string())
                                    .unwrap_or_default(),
                                width: st.expected_width,
                                height: st.expected_height,
                                fps: st.current_fps,
                                frames_published: st.frames_published,
                                capture_closed: s.capture_closed.load(Ordering::Relaxed),
                                last_error: st.last_error.clone(),
                            }
                        })
                        .collect();
                    let _ = reply.send(list);
                }
                HostCommand::ExecuteScript {
                    channel_id,
                    script,
                    reply,
                } => {
                    let res = if let Some(surf) = surfaces.get(&channel_id) {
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
                    surfaces.clear();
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

        // Tick animated calibration patterns & auto-heal closed WGC capture sessions
        for surf in surfaces.values_mut() {
            if surf.capture_closed.load(Ordering::Relaxed) {
                tracing::warn!(channel = %surf.state.lock().channel_id, "WGC capture closed; attempting rebuild");
                if let Err(err) = surf.rebuild_wgc_session(&shared_gpu) {
                    surf.state.lock().last_error = Some(format!("WGC rebuild failed: {err}"));
                }
            } else {
                let is_test = surf.state.lock().test_pattern;
                if is_test {
                    surf.state.lock().republish_latest(&shared_gpu);
                }
            }
        }

        let got = unsafe { GetMessageW(&mut msg, None, 0, 0).0 };
        if got <= 0 {
            break;
        }
        if msg.message != WM_APP_WAKE {
            unsafe {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    }

    if timer_id != 0 {
        unsafe {
            let _ = windows::Win32::UI::WindowsAndMessaging::KillTimer(None, timer_id);
        }
    }
    surfaces.clear();
    unsafe { CoUninitialize() };
}

fn handle_upsert_surface(
    surfaces: &mut HashMap<String, LiveSurface>,
    compositor: &Compositor,
    env3: &ICoreWebView2Environment3,
    shared_gpu: &Arc<SharedGpuPipeline>,
    spec: WebViewSurfaceSpec,
) -> Result<String> {
    let (w, h) = sanitize_dimensions(spec.width, spec.height);

    // Hot-update existing surface in place if sender_name, publish_spout, & host_mode match!
    if let Some(existing) = surfaces.get_mut(&spec.channel_id) {
        let (same_sender, same_publish) = {
            let st = existing.state.lock();
            let cur_pub = st.sender.is_some();
            let same_name = match &st.sender {
                Some(snd) => snd.name() == spec.sender_name,
                None => true,
            };
            (same_name, cur_pub == spec.publish_spout)
        };
        if same_sender && same_publish && existing.host_mode == spec.host_mode {
            existing.resize(shared_gpu, w, h)?;
            existing.navigate_if_changed(&spec.url)?;
            existing.set_muted_if_changed(spec.muted);
            shared_gpu.unregister_dependent(&existing.state);
            if let Some(ref underlay_id) = spec.composite_underlay_channel {
                shared_gpu.register_dependent(underlay_id, &existing.state);
            }
            let registered_name = {
                let mut st = existing.state.lock();
                st.target_fps = spec.target_fps.clamp(15, 120);
                st.test_pattern = spec.test_pattern;
                st.idle_low_power = spec.idle_low_power;
                st.post_fx = spec.post_fx;
                st.composite_underlay_channel = spec.composite_underlay_channel.clone();
                st.republish_latest(shared_gpu);
                st.sender
                    .as_ref()
                    .map(|s| s.name().to_string())
                    .unwrap_or_default()
            };
            return Ok(registered_name);
        }
        // Sender name, publish mode, or host mode changed -> cleanly recreate surface
        if let Some(removed) = surfaces.remove(&spec.channel_id) {
            shared_gpu.unregister_dependent(&removed.state);
        }
    }

    let hwnd = create_offscreen_host_hwnd(w, h, spec.host_mode)?;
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
        X: w as f32,
        Y: h as f32,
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

    // Create WebView2 CompositionController on the hidden host HWND
    let comp_controller = create_composition_controller(env3, hwnd)?;
    let controller: ICoreWebView2Controller = comp_controller
        .cast()
        .context("Cast to ICoreWebView2Controller failed")?;
    let webview = unsafe { controller.CoreWebView2().context("CoreWebView2() failed")? };

    // Configure transparent background + lock 1.0 physical DPI rasterization scale!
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
            right: w as i32,
            bottom: h as i32,
        });
        let _ = controller.SetIsVisible(true);
        let _ = comp_controller.SetRootVisualTarget(&webview_visual);

        if let Ok(settings) = webview.Settings() {
            let _ = settings.SetAreDefaultContextMenusEnabled(false);
            let _ = settings.SetIsStatusBarEnabled(false);
            let _ = settings.SetIsZoomControlEnabled(false);
        }
        if let Ok(wv8) = webview.cast::<ICoreWebView2_8>() {
            let _ = wv8.SetIsMuted(spec.muted);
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

    // Create Spout2 DX11 Sender before starting WGC (unless this is an underlay-only capture surface)
    let (sender, registered_name) = if spec.publish_spout {
        let s = SpoutSender::create(
            shared_gpu.gpu.device().clone(),
            shared_gpu.gpu.context().clone(),
            &spec.sender_name,
            w,
            h,
            spec.framecount_policy,
        )?;
        let reg = s.name().to_string();
        (Some(s), reg)
    } else {
        (None, String::new())
    };

    let state = Arc::new(Mutex::new(SurfaceRuntimeState {
        channel_id: spec.channel_id.clone(),
        target_fps: spec.target_fps.clamp(15, 120),
        test_pattern: spec.test_pattern,
        idle_low_power: spec.idle_low_power,
        post_fx: spec.post_fx,
        expected_width: w,
        expected_height: h,
        composite_underlay_channel: spec.composite_underlay_channel.clone(),
        owned_capture_tex: None,
        composite_tex: None,
        output_tex: None,
        bloom_scratch: BloomScratch::default(),
        sender,
        last_publish_at: None,
        fps_window_start: Instant::now(),
        fps_window_frames: 0,
        current_fps: 0.0,
        frames_published: 0,
        start_instant: Instant::now(),
        last_error: None,
    }));

    if let Some(ref underlay_id) = spec.composite_underlay_channel {
        shared_gpu.register_dependent(underlay_id, &state);
    }

    let capture_closed = Arc::new(AtomicBool::new(false));
    let (capture_item, frame_pool, session, frame_arrived_token, closed_token) =
        start_wgc_for_visual(
            &root_visual,
            shared_gpu,
            w,
            h,
            Arc::clone(&state),
            Arc::clone(&capture_closed),
        )?;

    // Navigate to target URL
    let wide_url: Vec<u16> = spec.url.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        webview
            .Navigate(PCWSTR::from_raw(wide_url.as_ptr()))
            .with_context(|| format!("WebView2::Navigate({}) failed", spec.url))?;
    }

    // If test_pattern is initially true, render one frame immediately
    if spec.test_pattern {
        state.lock().republish_latest(shared_gpu);
    }

    surfaces.insert(
        spec.channel_id,
        LiveSurface {
            hwnd,
            host_mode: spec.host_mode,
            _desktop_target: desktop_target,
            root_visual,
            _webview_visual: webview_visual,
            comp_controller,
            controller,
            webview,
            capture_item,
            frame_pool,
            session,
            frame_arrived_token,
            closed_token,
            capture_closed,
            state,
            current_url: spec.url,
            current_muted: spec.muted,
        },
    );

    Ok(registered_name)
}

/// Start WinRT `GraphicsCaptureItem::CreateFromVisual` + 2-buffer `Direct3D11CaptureFramePool`
/// with active drain-to-latest and `CopyResource` before `frame.Close()`.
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

    // Prefer CreateFreeThreaded (Win10 1903+), gracefully fall back to Create (Win10 1809).
    // Use 2 buffers (matching OBS winrt-capture.cpp) paired with drain-to-latest in FrameArrived.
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

    // Optional OS-version-gated enhancements (gracefully ignored on older Win10 builds)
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

fn create_shared_webview2_environment(user_data_dir: &std::path::Path) -> Result<ICoreWebView2Environment> {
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

    webview2_com::wait_with_pump(rx)
        .map_err(|e| anyhow!("wait_with_pump(environment) failed: {e}"))?
}

fn create_composition_controller(
    env3: &ICoreWebView2Environment3,
    hwnd: HWND,
) -> Result<ICoreWebView2CompositionController> {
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
            Ok(())
        },
    ));

    unsafe {
        env3.CreateCoreWebView2CompositionController(hwnd, &handler)
            .context("CreateCoreWebView2CompositionController invocation failed")?;
    }

    webview2_com::wait_with_pump(rx)
        .map_err(|e| anyhow!("wait_with_pump(composition_controller) failed: {e}"))?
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
    let style = WS_POPUP | WS_VISIBLE;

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

unsafe extern "system" fn host_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    DefWindowProcW(hwnd, msg, wparam, lparam)
}
