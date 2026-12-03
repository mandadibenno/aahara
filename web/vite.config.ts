import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { fileURLToPath } from "node:url";

// VITE_BASE is "/" for a custom domain or "/<repo>/" for https://<user>.github.io/<repo>/.
const base = process.env.VITE_BASE || "/";

// "design-preview" mode (npm run dev:preview) swaps the Supabase client for an in-memory
// sample-data stand-in so every screen can be reviewed. It can never be built for production.
export default defineConfig(({ mode, command }) => {
  const preview = mode === "design-preview";
  if (preview && command === "build") throw new Error("The design preview is for local development only.");
  return {
  base,
  resolve: {
    alias: [
      { find: "@core", replacement: fileURLToPath(new URL("../supabase/functions/_shared/core", import.meta.url)) },
      ...(preview ? [{ find: /^(?:\.\.?\/)+(?:lib\/)?supabase\.ts$/, replacement: fileURLToPath(new URL("./src/dev/fakeSupabase.ts", import.meta.url)) }] : []),
    ],
  },
  define: preview
    ? { "import.meta.env.VITE_SUPABASE_URL": JSON.stringify("http://design-preview.invalid"), "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify("design-preview") }
    : {},
  plugins: [
    react(),
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "prompt",
      injectRegister: false,
      manifest: {
        name: "Ojas: vitality, in rhythm",
        short_name: "Ojas",
        description: "Your AI health companion for two: meal plans, food logging, reports, wearable insights and wellness rituals.",
        theme_color: "#000000",
        background_color: "#000000",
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
  build: {
    sourcemap: true,
    chunkSizeWarningLimit: 900,
    // Libraries rarely change: keeping them in their own chunks means an app update only
    // re-downloads the small app chunk, and the phone keeps React and Supabase cached.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules[\\/](react|react-dom|scheduler|react-router)[\\/]/, priority: 20 },
            { name: "supabase", test: /node_modules[\\/](@supabase|iceberg-js|tslib)[\\/]/, priority: 20 },
            { name: "query", test: /node_modules[\\/]@tanstack[\\/]/, priority: 20 },
          ],
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
  },
  };
});
