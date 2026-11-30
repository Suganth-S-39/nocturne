//! Global hotkeys (PROMPT.md §11.5): they work while another app has focus.
//! Your bindings come from the frontend (`hotkeys_set`, rebindable in the
//! Screen panel); each is registered with Windows, and the answer per binding
//! goes back so a key another app already holds shows as taken. Show/hide is
//! handled here; the rest become `shell://action` events for the frontend.

use std::collections::HashMap;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutEvent, ShortcutState};

use super::send_action;

/// Which action each registered shortcut (by id) triggers.
#[derive(Default)]
pub struct Bindings(Mutex<HashMap<u32, String>>);

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Binding {
    pub action: String,
    /// "ctrl+alt+KeyL" style (the browser's key codes); none = off.
    pub keys: Option<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BindingResult {
    pub action: String,
    pub keys: Option<String>,
    pub ok: bool,
    /// Why it couldn't be registered, in plain words.
    pub problem: Option<String>,
}

/// The plugin's handler: runs the action bound to the pressed shortcut.
pub fn on_shortcut(app: &AppHandle, shortcut: &Shortcut, event: ShortcutEvent) {
    if event.state() != ShortcutState::Pressed {
        return;
    }
    let action = app
        .state::<Bindings>()
        .0
        .lock()
        .ok()
        .and_then(|map| map.get(&shortcut.id()).cloned());
    match action.as_deref() {
        Some("toggleVisible") => super::toggle_visible(app),
        Some(action) => send_action(app, action, None),
        None => {}
    }
}

/// Replaces every binding. Returns, per binding, whether Windows accepted it.
#[tauri::command]
pub fn hotkeys_set(app: AppHandle, bindings: Vec<Binding>) -> Vec<BindingResult> {
    let manager = app.global_shortcut();
    let _ = manager.unregister_all();
    let mut map = HashMap::new();
    let results = bindings
        .into_iter()
        .map(|binding| {
            let result = |ok: bool, problem: Option<&str>| BindingResult {
                action: binding.action.clone(),
                keys: binding.keys.clone(),
                ok,
                problem: problem.map(str::to_owned),
            };
            let Some(keys) = binding.keys.as_deref() else {
                return result(true, None);
            };
            let Ok(shortcut) = keys.parse::<Shortcut>() else {
                return result(false, Some("Not a key combination Windows can use."));
            };
            if map.contains_key(&shortcut.id()) {
                return result(false, Some("Already used for another action."));
            }
            match manager.register(shortcut) {
                Ok(()) => {
                    map.insert(shortcut.id(), binding.action.clone());
                    result(true, None)
                }
                Err(_) => result(false, Some("Another app is already using these keys.")),
            }
        })
        .collect();
    if let Ok(mut current) = app.state::<Bindings>().0.lock() {
        *current = map;
    }
    results
}
