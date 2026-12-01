import { Workbox } from "workbox-window";

/** Registers the service worker; a new version activates after the user agrees. */
export function registerServiceWorker(): void {
  if (!("serviceWorker" in navigator)) return;
  const wb = new Workbox(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL });
  wb.addEventListener("waiting", () => {
    if (window.confirm("A new version of Aahara is ready. Reload now?")) {
      wb.addEventListener("controlling", () => window.location.reload());
      wb.messageSkipWaiting();
    }
  });
  void wb.register();
}
