import { lazy, Suspense, useEffect } from "react";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router";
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
// The tabs people open most, fetched quietly once the first screen is up, so switching is instant.
const loadPlan = () => import("./pages/Plan.tsx");
const loadLog = () => import("./pages/Log.tsx");
const loadActivity = () => import("./pages/Activity.tsx");
const loadHealth = () => import("./pages/Health.tsx");
const loadMe = () => import("./pages/Me.tsx");
const loadAssistant = () => import("./pages/Assistant.tsx");
const loadWellness = () => import("./pages/Wellness.tsx");
const PREFETCH = [loadPlan, loadActivity, loadHealth, loadMe, loadLog, loadAssistant, loadWellness];
function usePrefetchTabs() {
  useEffect(() => {
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;
    const idle = (cb: () => void) => (typeof window.requestIdleCallback === "function" ? window.requestIdleCallback(cb, { timeout: 4000 }) : setTimeout(cb, 2500));
    let i = 0;
    const next = () => { const load = PREFETCH[i++]; if (load) void load().catch(() => {}).then(() => idle(next)); };
    const t = window.setTimeout(() => idle(next), 1200);
    return () => { window.clearTimeout(t); i = PREFETCH.length; };
  }, []);
}

const Onboarding = lazy(() => import("./pages/Onboarding.tsx").then((m) => ({ default: m.Onboarding })));
const PlanPage = lazy(() => loadPlan().then((m) => ({ default: m.PlanPage })));
const Grocery = lazy(() => import("./pages/Grocery.tsx").then((m) => ({ default: m.Grocery })));
const Kitchen = lazy(() => import("./pages/Kitchen.tsx").then((m) => ({ default: m.Kitchen })));
const LogPage = lazy(() => loadLog().then((m) => ({ default: m.LogPage })));
const Progress = lazy(() => import("./pages/Progress.tsx").then((m) => ({ default: m.Progress })));
const ActivityPage = lazy(() => loadActivity().then((m) => ({ default: m.ActivityPage })));
const Reports = lazy(() => import("./pages/Reports.tsx").then((m) => ({ default: m.Reports })));
const ReportDetail = lazy(() => import("./pages/ReportDetail.tsx").then((m) => ({ default: m.ReportDetail })));
const TestHistory = lazy(() => import("./pages/TestHistory.tsx").then((m) => ({ default: m.TestHistory })));
const DoctorSummary = lazy(() => import("./pages/DoctorSummary.tsx").then((m) => ({ default: m.DoctorSummary })));
const Assistant = lazy(() => loadAssistant().then((m) => ({ default: m.Assistant })));
const Reminders = lazy(() => import("./pages/Reminders.tsx").then((m) => ({ default: m.Reminders })));
const Household = lazy(() => import("./pages/Household.tsx").then((m) => ({ default: m.Household })));
const SettingsPage = lazy(() => import("./pages/Settings.tsx").then((m) => ({ default: m.SettingsPage })));
const Me = lazy(() => loadMe().then((m) => ({ default: m.Me })));
const Health = lazy(() => loadHealth().then((m) => ({ default: m.Health })));
const HealthProfile = lazy(() => import("./pages/HealthProfile.tsx").then((m) => ({ default: m.HealthProfile })));
const Logs = lazy(() => import("./pages/Logs.tsx").then((m) => ({ default: m.Logs })));
const Alexa = lazy(() => import("./pages/Alexa.tsx").then((m) => ({ default: m.Alexa })));
const Connections = lazy(() => import("./pages/Connections.tsx").then((m) => ({ default: m.Connections })));
const AdminAI = lazy(() => import("./pages/AdminAI.tsx").then((m) => ({ default: m.AdminAI })));
const Wellness = lazy(() => loadWellness().then((m) => ({ default: m.Wellness })));
const Workouts = lazy(() => import("./pages/Workouts.tsx").then((m) => ({ default: m.Workouts })));
const Coach = lazy(() => import("./pages/Coach.tsx").then((m) => ({ default: m.Coach })));
const Inbox = lazy(() => import("./pages/Inbox.tsx").then((m) => ({ default: m.Inbox })));
const Recipes = lazy(() => import("./pages/Recipes.tsx").then((m) => ({ default: m.Recipes })));

/** Old addresses (bookmarks, notifications already sent) keep working. */
function Moved({ to }: { to: string }) {
  const p = useParams();
  return <Navigate to={to.replace(/:(\w+)/g, (_, k: string) => p[k] ?? "")} replace />;
}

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
      // Background jobs (meal plans): row-level security limits this to my own and my household's.
      .on("postgres_changes", { event: "*", schema: "public", table: "agent_tasks" }, () => {
        void qc.invalidateQueries({ queryKey: ["plan_jobs"] });
        void qc.invalidateQueries({ queryKey: ["agent_task"] });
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
  usePrefetchTabs();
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
          {/* Food */}
          <Route path="food" element={<PlanPage />} />
          <Route path="food/plan/:date" element={<PlanPage />} />
          <Route path="food/log" element={<LogPage />} />
          <Route path="food/grocery" element={<Grocery />} />
          <Route path="food/kitchen" element={<Kitchen />} />
          <Route path="food/recipes" element={<Recipes />} />
          {/* Ask Ojas */}
          <Route path="ask" element={<Assistant />} />
          {/* Move & recover */}
          <Route path="move" element={<ActivityPage />} />
          <Route path="move/workouts" element={<Workouts />} />
          <Route path="move/coach" element={<Coach />} />
          <Route path="move/mind" element={<Wellness />} />
          {/* Health */}
          <Route path="health" element={<Health />} />
          <Route path="health/records" element={<Reports />} />
          <Route path="health/records/test/:key" element={<TestHistory />} />
          <Route path="health/records/:id" element={<ReportDetail />} />
          <Route path="health/summary" element={<DoctorSummary />} />
          <Route path="health/weight" element={<Progress />} />
          <Route path="health/logs" element={<Logs />} />
          {/* Me */}
          <Route path="me" element={<Me />} />
          <Route path="me/health-profile" element={<HealthProfile />} />
          <Route path="me/family" element={<Household />} />
          <Route path="me/reminders" element={<Reminders />} />
          <Route path="me/alexa" element={<Alexa />} />
          <Route path="me/connections" element={<Connections />} />
          <Route path="admin/ai" element={<AdminAI />} />
          <Route path="me/settings" element={<SettingsPage />} />
          <Route path="inbox" element={<Inbox />} />
          {/* Earlier addresses */}
          <Route path="plan" element={<Moved to="/food" />} />
          <Route path="plan/:date" element={<Moved to="/food/plan/:date" />} />
          <Route path="log" element={<Moved to="/food/log" />} />
          <Route path="grocery" element={<Moved to="/food/grocery" />} />
          <Route path="assistant" element={<Moved to="/ask" />} />
          <Route path="activity" element={<Moved to="/move" />} />
          <Route path="coach" element={<Moved to="/move/coach" />} />
          <Route path="wellness" element={<Moved to="/move/mind" />} />
          <Route path="progress" element={<Moved to="/health/weight" />} />
          <Route path="reports" element={<Moved to="/health/records" />} />
          <Route path="reports/:id" element={<Moved to="/health/records/:id" />} />
          <Route path="reminders" element={<Moved to="/me/reminders" />} />
          <Route path="household" element={<Moved to="/me/family" />} />
          <Route path="settings" element={<Moved to="/me/settings" />} />
          <Route path="more" element={<Moved to="/me" />} />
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
