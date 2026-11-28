// App identity for the frontend. Both values are injected at build time from
// src-tauri/tauri.conf.json (`productName`, `version`), which is the single
// place to rename the app. The Rust side reads the same fields.

export const APP_NAME: string = __APP_NAME__;
export const APP_VERSION: string = __APP_VERSION__;
