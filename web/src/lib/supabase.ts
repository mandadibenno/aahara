import { createClient } from "@supabase/supabase-js";
import { config, isConfigured } from "../env.ts";

// PKCE auth flow; the session is kept in localStorage by supabase-js and
// refreshed automatically. Nothing else about the user is persisted locally.
export const supabase = createClient(
  isConfigured ? config.supabaseUrl : "http://localhost:54321",
  isConfigured ? config.supabaseKey : "not-configured",
  { auth: { flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } },
);
