import { defineConfig } from "vitest/config";

// Root test runner: shared health logic (used by both the web app and the
// Edge Functions) and database / Row Level Security tests (PGlite).
export default defineConfig({
  test: {
    include: [
      "supabase/functions/_shared/core/**/*.test.ts",
      "tests/**/*.test.ts",
    ],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
