// Vite config for the Nocturne frontend (React UI chrome + imperative scene engine).
// The Tauri-specific server settings come from the create-tauri-app template.
// `define` injects the product name/version from src-tauri/tauri.conf.json, so
// the app's name is defined in exactly one place (see src/meta.ts).
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error process is a Node global and @types/node isn't installed
import process from "node:process";
import tauriConfig from "./src-tauri/tauri.conf.json" with { type: "json" };

const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react()],

  define: {
    __APP_NAME__: JSON.stringify(tauriConfig.productName),
    __APP_VERSION__: JSON.stringify(tauriConfig.version),
  },

  // Options tailored for Tauri development, only applied in `tauri dev` / `tauri build`:
  // 1. keep Rust errors visible instead of clearing the terminal
  clearScreen: false,
  // 2. Tauri expects a fixed port, so fail if it's taken
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. don't watch the Rust side; Tauri rebuilds it
      ignored: ["**/src-tauri/**"],
    },
  },
}));
