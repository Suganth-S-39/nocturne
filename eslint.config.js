// ESLint flat config: recommended JS + TypeScript rules and the React hooks
// rules. Formatting is Prettier's job, so eslint-config-prettier switches off
// any rule that would fight it. `no-explicit-any` is an error everywhere,
// which covers the "no `any` in engine code" rule (PROMPT.md §15).
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import prettier from "eslint-config-prettier";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

export default defineConfig([
  globalIgnores(["dist", "src-tauri", "reference", "scripts"]),
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
    ],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
    },
  },
  prettier,
]);
