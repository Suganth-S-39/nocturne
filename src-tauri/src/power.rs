//! "Keep the display on while music plays" (Screen panel). Windows ties this
//! request to the thread that makes it, so one small thread owns it and
//! switches it on and off when asked. Windows drops the request by itself if
//! the app exits.

use std::sync::mpsc::{Sender, channel};

use tauri::State;
use windows::Win32::System::Power::{
    ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED, SetThreadExecutionState,
};

pub struct KeepAwake(Sender<bool>);

impl KeepAwake {
    pub fn start() -> Self {
        let (tx, rx) = channel::<bool>();
        let spawned = std::thread::Builder::new()
            .name("keep-awake".into())
            .spawn(move || {
                for on in rx {
                    let flags = if on {
                        ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED
                    } else {
                        ES_CONTINUOUS
                    };
                    // SAFETY: plain Win32 call affecting only this thread's request.
                    unsafe {
                        SetThreadExecutionState(flags);
                    }
                }
            });
        if let Err(error) = spawned {
            eprintln!("[power] keep-awake thread failed to start: {error}");
        }
        Self(tx)
    }

    pub fn set(&self, on: bool) {
        let _ = self.0.send(on);
    }
}

/// The frontend turns this on while music plays and the setting is on.
#[tauri::command]
pub fn power_set_keep_awake(keep_awake: State<'_, KeepAwake>, enabled: bool) {
    keep_awake.set(enabled);
}
