import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "./auth/AuthProvider.tsx";
import { ToastProvider } from "./components/ui.tsx";
import { CelebrateProvider } from "./components/brand.tsx";
import { App } from "./App.tsx";
import { applyTheme, watchSystemTheme } from "./lib/theme.ts";
import { registerServiceWorker } from "./lib/sw-register.ts";
import { captureAndroidAppVersion } from "./lib/androidApp.ts";
import "./styles.css";

captureAndroidAppVersion();
applyTheme();
watchSystemTheme();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, refetchOnWindowFocus: true, retry: 1 },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, "") || "/"}>
        <ToastProvider>
          <CelebrateProvider>
            <AuthProvider>
              <App />
            </AuthProvider>
          </CelebrateProvider>
        </ToastProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);

if (import.meta.env.PROD) registerServiceWorker();

// Fade out the instant splash from index.html once React has painted.
setTimeout(() => {
  const boot = document.getElementById("boot");
  if (!boot) return;
  boot.style.opacity = "0";
  setTimeout(() => boot.remove(), 320);
});
