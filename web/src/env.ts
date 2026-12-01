// Public build-time configuration. These values are safe to ship to the
// browser: the publishable key only allows what Row Level Security permits.
// Secret keys never belong here.
export const config = {
  supabaseUrl: (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/$/, "") ?? "",
  supabaseKey: (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ?? "",
  vapidPublicKey: (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined) ?? "",
  base: import.meta.env.BASE_URL,
};

export const isConfigured = Boolean(config.supabaseUrl && config.supabaseKey);

/** Absolute URL inside the app (respects the GitHub Pages base path). */
export function appUrl(path = ""): string {
  return new URL(`${config.base}${path.replace(/^\//, "")}`, window.location.origin).toString();
}
