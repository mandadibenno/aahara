import { lazy, Suspense, useEffect } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "./auth/AuthProvider.tsx";
import { isConfigured } from "./env.ts";
import { Layout } from "./components/Layout.tsx";
import { Loading } from "./components/ui.tsx";
import { Mark } from "./components/brand.tsx";
import { useProfile } from "./lib/hooks.ts";
import { supabase } from "./lib/supabase.ts";
import { resyncPush } from "./lib/push.ts";
import { AuthPage } from "./pages/Auth.tsx";
import { NotConfigured } from "./pages/NotConfigured.tsx";
import { Today } from "./pages/Today.tsx";

// Less-used screens load on demand to keep the first load small.
const Onboarding = lazy(() => import("./pages/Onboarding.tsx").then((m) => ({ default: m.Onboarding })));
const PlanPage = lazy(() => import("./pages/Plan.tsx").then((m) => ({ default: m.PlanPage })));
const Grocery = lazy(() => import("./pages/Grocery.tsx").then((m) => ({ default: m.Grocery })));
const LogPage = lazy(() => import("./pages/Log.tsx").then((m) => ({ default: m.LogPage })));
const Progress = lazy(() => import("./pages/Progress.tsx").then((m) => ({ default: m.Progress })));
const ActivityPage = lazy(() => import("./pages/Activity.tsx").then((m) => ({ default: m.ActivityPage })));
const Reports = lazy(() => import("./pages/Reports.tsx").then((m) => ({ default: m.Reports })));
const ReportDetail = lazy(() => import("./pages/ReportDetail.tsx").then((m) => ({ default: m.ReportDetail })));
const Assistant = lazy(() => import("./pages/Assistant.tsx").then((m) => ({ default: m.Assistant })));
const Reminders = lazy(() => import("./pages/Reminders.tsx").then((m) => ({ default: m.Reminders })));
const Household = lazy(() => import("./pages/Household.tsx").then((m) => ({ default: m.Household })));
const SettingsPage = lazy(() => import("./pages/Settings.tsx").then((m) => ({ default: m.SettingsPage })));
const More = lazy(() => import("./pages/More.tsx").then((m) => ({ default: m.More })));
const Wellness = lazy(() => import("./pages/Wellness.tsx").then((m) => ({ default: m.Wellness })));
const Together = lazy(() => import("./pages/Together.tsx").then((m) => ({ default: m.Together })));
const Connected = lazy(() => import("./pages/Connected.tsx").then((m) => ({ default: m.Connected })));
const Coach = lazy(() => import("./pages/Coach.tsx").then((m) => ({ default: m.Coach })));
const Inbox = lazy(() => import("./pages/Inbox.tsx").then((m) => ({ default: m.Inbox })));

/** Keeps screens fresh when the background agent writes plans, analyses or notifications. */
function useRealtime(userId: string | undefined) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!userId) return;
    const channel = supabase
      .channel(`user-${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "meal_plans" }, () => {
        void qc.invalidateQueries({ queryKey: ["plan"] });
        void qc.invalidateQueries({ queryKey: ["plans"] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "medical_documents", filter: `user_id=eq.${userId}` }, () => {
        void qc.invalidateQueries({ queryKey: ["documents"] });
        void qc.invalidateQueries({ queryKey: ["analysis"] });
        void qc.invalidateQueries({ queryKey: ["labs"] });
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` }, () => {
        void qc.invalidateQueries({ queryKey: ["notifications"] });
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId, qc]);
}

function SignedIn() {
  const { data: profile, isLoading, error } = useProfile();
  const { session } = useAuth();
  const loc = useLocation();
  useRealtime(session?.user.id);
  const uid = session?.user.id;
  useEffect(() => { if (uid) void resyncPush(uid); }, [uid]);
  if (isLoading) return <div className="main"><Loading /></div>;
  if (error || !profile) return <div className="main"><p role="alert">Could not load your profile. Check your connection and refresh.</p></div>;
  const onboarding = !profile.onboarded_at;
  if (onboarding && !loc.pathname.startsWith("/onboarding") && !loc.pathname.startsWith("/auth")) return <Navigate to="/onboarding" replace />;

  return (
    <Suspense fallback={<div className="main"><Loading /></div>}>
      <Routes>
        <Route path="/onboarding" element={<div className="main"><Onboarding /></div>} />
        <Route path="/auth/*" element={<AuthPage />} />
        <Route element={<Layout />}>
          <Route index element={<Today />} />
          <Route path="plan" element={<PlanPage />} />
          <Route path="plan/:date" element={<PlanPage />} />
          <Route path="grocery" element={<Grocery />} />
          <Route path="log" element={<LogPage />} />
          <Route path="progress" element={<Progress />} />
          <Route path="activity" element={<ActivityPage />} />
          <Route path="reports" element={<Reports />} />
          <Route path="reports/:id" element={<ReportDetail />} />
          <Route path="assistant" element={<Assistant />} />
          <Route path="reminders" element={<Reminders />} />
          <Route path="household" element={<Household />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="inbox" element={<Inbox />} />
          <Route path="wellness" element={<Wellness />} />
          <Route path="together" element={<Together />} />
          <Route path="connected" element={<Connected />} />
          <Route path="coach" element={<Coach />} />
          <Route path="more" element={<More />} />
          <Route path="today" element={<Navigate to="/" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
}

export function App() {
  const { session, loading, recovering } = useAuth();
  if (!isConfigured) return <NotConfigured />;
  if (loading) return <div className="splash" aria-busy="true" aria-label="Starting Ojas"><span className="mark"><Mark size={64} /></span></div>;
  if (!session || recovering) {
    return (
      <Routes>
        <Route path="/auth/*" element={<AuthPage />} />
        <Route path="*" element={<Navigate to={recovering ? "/auth/reset" : "/auth"} replace />} />
      </Routes>
    );
  }
  return <SignedIn />;
}
