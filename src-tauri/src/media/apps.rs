//! The name Windows shows for an app id (AUMID), resolved through the Start
//! menu's apps folder (`shell:AppsFolder\<AUMID>`). Works for Store apps and
//! installed web apps; plain `.exe` ids usually have no entry. Phase 4 will
//! take the apps' icons from the same place, so no brand logos are bundled.
//!
//! Needs COM initialised on the calling thread.

use windows::Win32::System::Com::{CoTaskMemFree, IBindCtx};
use windows::Win32::UI::Shell::{IShellItem, SHCreateItemFromParsingName, SIGDN_NORMALDISPLAY};
use windows::core::HSTRING;

pub fn display_name(aumid: &str) -> Option<String> {
    if aumid.is_empty() {
        return None;
    }
    let path = HSTRING::from(format!("shell:AppsFolder\\{aumid}"));
    // SAFETY: plain COM calls; the returned string is freed exactly once.
    unsafe {
        let item: IShellItem = SHCreateItemFromParsingName(&path, None::<&IBindCtx>).ok()?;
        let raw = item.GetDisplayName(SIGDN_NORMALDISPLAY).ok()?;
        let name = raw.to_string().ok();
        CoTaskMemFree(Some(raw.0 as *const _));
        name
    }
}
