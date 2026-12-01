import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { fileURLToPath } from "node:url";

// VITE_BASE is "/" for a custom domain or "/<repo>/" for https://<user>.github.io/<repo>/.
const base = process.env.VITE_BASE || "/";

export default defineConfig({
  base,
  resolve: {
    alias: { "@core": fileURLToPath(new URL("../supabase/functions/_shared/core", import.meta.url)) },
  },
  plugins: [
    react(),
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "prompt",
      injectRegister: false,
      manifest: {
        name: "Aahara: personal health agent",
        short_name: "Aahara",
        description: "Meal plans, food logging, reports and wearable insights for you and your partner.",
        theme_color: "#0f766e",
        background_color: "#faf9f6",
        display: "standalone",
        orientation: "portrait",
        start_url: base,
        scope: base,
        categories: ["health", "food", "lifestyle"],
        icons: [
          { src: "pwa-64x64.png", sizes: "64x64", type: "image/png" },
          { src: "pwa-192x192.png", sizes: "192x192", type: "image/png" },
          { src: "pwa-512x512.png", sizes: "512x512", type: "image/png" },
          { src: "maskable-icon-512x512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      injectManifest: { globPatterns: ["**/*.{js,css,html,svg,png,ico,webmanifest}"], rollupFormat: "iife" },
      devOptions: { enabled: false },
    }),
  ],
  server: { port: 5173 },
  build: { sourcemap: true, chunkSizeWarningLimit: 900 },
  test: {
    environment: "jsdom",
    setupFiles: ["src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
