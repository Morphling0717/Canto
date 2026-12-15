//! Windows Core Audio (`IMMNotificationClient`) default render endpoint watcher.
//!
//! Fires a lightweight non-blocking callback whenever Windows changes the default
//! playback (render + console) audio device — e.g. plugging in/unplugging headphones,
//! switching speakers in the Windows taskbar mixer, or reconnecting a Bluetooth/USB DAC.
//! On non-Windows platforms this compiles to a zero-cost no-op handle.

use std::sync::Arc;

/// Callback invoked with the new default render endpoint ID (or `None` if all render
/// endpoints were temporarily removed). Must remain fast and non-blocking because it
/// executes on the Windows Core Audio notification callback thread.
pub type DefaultEndpointCallback = Arc<dyn Fn(Option<String>) + Send + Sync + 'static>;

#[cfg(target_os = "windows")]
mod imp {
    use super::DefaultEndpointCallback;
    use std::sync::Arc;
    use std::thread::JoinHandle;
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::Media::Audio::{
        eConsole, eRender, EDataFlow, ERole, IMMDeviceEnumerator, IMMNotificationClient,
        IMMNotificationClient_Impl, MMDeviceEnumerator, DEVICE_STATE,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, IAgileObject, IAgileObject_Impl,
        CLSCTX_ALL, COINIT_MULTITHREADED,
    };
    use windows::Win32::System::Threading::{
        CreateEventW, SetEvent, WaitForSingleObject, INFINITE,
    };
    use windows::Win32::UI::Shell::PropertiesSystem::PROPERTYKEY;
    use windows_core::{implement, Result as WinResult, PCWSTR};

    struct OwnedEventHandle(HANDLE);
    unsafe impl Send for OwnedEventHandle {}
    unsafe impl Sync for OwnedEventHandle {}

    impl Drop for OwnedEventHandle {
        fn drop(&mut self) {
            if !self.0.is_invalid() {
                unsafe {
                    let _ = CloseHandle(self.0);
                }
            }
        }
    }

    #[implement(IMMNotificationClient, IAgileObject)]
    struct EndpointNotifyCallback {
        on_default_changed: DefaultEndpointCallback,
    }

    impl IAgileObject_Impl for EndpointNotifyCallback_Impl {}

    impl IMMNotificationClient_Impl for EndpointNotifyCallback_Impl {
        fn OnDeviceStateChanged(
            &self,
            _pwstrdeviceid: &PCWSTR,
            _dwnewstate: DEVICE_STATE,
        ) -> WinResult<()> {
            Ok(())
        }

        fn OnDeviceAdded(&self, _pwstrdeviceid: &PCWSTR) -> WinResult<()> {
            Ok(())
        }

        fn OnDeviceRemoved(&self, _pwstrdeviceid: &PCWSTR) -> WinResult<()> {
            Ok(())
        }

        fn OnDefaultDeviceChanged(
            &self,
            flow: EDataFlow,
            role: ERole,
            pwstrdefaultdeviceid: &PCWSTR,
        ) -> WinResult<()> {
            if flow == eRender && role == eConsole {
                let device_id = if pwstrdefaultdeviceid.is_null() {
                    None
                } else {
                    unsafe { pwstrdefaultdeviceid.to_string().ok() }
                        .filter(|s| !s.trim().is_empty())
                };
                (self.on_default_changed)(device_id);
            }
            Ok(())
        }

        fn OnPropertyValueChanged(
            &self,
            _pwstrdeviceid: &PCWSTR,
            _key: &PROPERTYKEY,
        ) -> WinResult<()> {
            Ok(())
        }
    }

    pub struct DefaultRenderEndpointWatcher {
        stop_event: Option<Arc<OwnedEventHandle>>,
        thread: Option<JoinHandle<()>>,
    }

    impl DefaultRenderEndpointWatcher {
        pub fn start(on_default_changed: DefaultEndpointCallback) -> Self {
            let stop_event = match unsafe { CreateEventW(None, true, false, None) } {
                Ok(h) => Arc::new(OwnedEventHandle(h)),
                Err(err) => {
                    tracing::warn!(%err, "Failed to create stop event for WASAPI endpoint watcher");
                    return Self {
                        stop_event: None,
                        thread: None,
                    };
                }
            };

            let thread_stop = Arc::clone(&stop_event);
            let thread = match std::thread::Builder::new()
                .name("firefly-audio-endpoint-watch".into())
                .spawn(move || watcher_thread_main(thread_stop, on_default_changed))
            {
                Ok(jh) => Some(jh),
                Err(err) => {
                    tracing::warn!(%err, "Failed to spawn WASAPI endpoint watcher thread");
                    None
                }
            };

            Self {
                stop_event: Some(stop_event),
                thread,
            }
        }
    }

    fn watcher_thread_main(
        stop_event: Arc<OwnedEventHandle>,
        on_default_changed: DefaultEndpointCallback,
    ) {
        let com_hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        let should_uninit = com_hr.is_ok();

        let register_res: WinResult<()> = (|| unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let callback: IMMNotificationClient = EndpointNotifyCallback {
                on_default_changed,
            }
            .into();
            enumerator.RegisterEndpointNotificationCallback(&callback)?;
            tracing::info!("WASAPI default render endpoint watcher registered");

            let _ = WaitForSingleObject(stop_event.0, INFINITE);

            let _ = enumerator.UnregisterEndpointNotificationCallback(&callback);
            // Explicitly drop COM objects BEFORE CoUninitialize()
            drop(callback);
            drop(enumerator);
            Ok(())
        })();

        if let Err(err) = register_res {
            tracing::warn!(%err, "WASAPI default render endpoint watcher failed to register");
        }

        if should_uninit {
            unsafe {
                CoUninitialize();
            }
        }
    }

    impl Drop for DefaultRenderEndpointWatcher {
        fn drop(&mut self) {
            if let Some(ev) = self.stop_event.as_ref() {
                unsafe {
                    let _ = SetEvent(ev.0);
                }
            }
            if let Some(jh) = self.thread.take() {
                let _ = jh.join();
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod imp {
    use super::DefaultEndpointCallback;

    pub struct DefaultRenderEndpointWatcher;

    impl DefaultRenderEndpointWatcher {
        pub fn start(_on_default_changed: DefaultEndpointCallback) -> Self {
            Self
        }
    }

    impl Drop for DefaultRenderEndpointWatcher {
        fn drop(&mut self) {}
    }
}

pub use imp::DefaultRenderEndpointWatcher;
