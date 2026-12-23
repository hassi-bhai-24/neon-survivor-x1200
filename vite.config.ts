import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// Relative base so the same build works on GitHub Pages (sub-path),
// any static host, and bundled inside the Android APK (file:// assets).
export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  server: {
    // Dev only: squadron API lives in server/index.mjs (`npm run server`).
    proxy: { "/actions": "http://localhost:8787" },
  },
});
