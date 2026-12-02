import { defineConfig, minimal2023Preset } from "@vite-pwa/assets-generator/config";

// Regenerate icons: npx pwa-assets-generator (from web/). Source: public/logo.svg.
export default defineConfig({
  headLinkOptions: { preset: "2023" },
  preset: {
    ...minimal2023Preset,
    maskable: { ...minimal2023Preset.maskable, padding: 0, resizeOptions: { background: "#1d5545" } },
    apple: { ...minimal2023Preset.apple, padding: 0, resizeOptions: { background: "#1d5545" } },
  },
  images: ["public/logo.svg"],
});
