// Data hooks (TanStack Query). Every query runs as the signed-in user, so
// Row Level Security decides what comes back. Cache lives in memory only.
import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabase.ts";
import { callFunction } from "./api.ts";
import { useAuth } from "../auth/AuthProvider.tsx";
import type { JournalEntry, Vital } from "./logs.ts";
import type {
  ConsentKind, DocumentAnalysis, FoodLog, Goal, HouseholdMember, LabResult, MealPlanRow, MedicalDocument, Profile, Reminder, Settings, TargetsResult,
} from "./types.ts";

async function rows<T>(q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data as T;
}

export function useUserId(): string {
  const { session } = useAuth();
  return session?.user.id ?? "";
}

export function useProfile() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["profile", uid],
    enabled: !!uid,
    queryFn: () => rows<Profile>(supabase.from("profiles").select("*").eq("id", uid).single()),
  });
}

export function useSettings() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["settings", uid],
    enabled: !!uid,
    queryFn: () => rows<Settings>(supabase.from("user_settings").select("*").eq("user_id", uid).single()),
  });
}

export function useGoal() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["goal", uid],
    enabled: !!uid,
    queryFn: () => rows<Goal | null>(supabase.from("goals").select("*").eq("user_id", uid).eq("active", true).maybeSingle()),
  });
}

export function useConsents() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["consents", uid],
    enabled: !!uid,
    queryFn: async () => {
      const data = await rows<{ kind: ConsentKind; granted: boolean; created_at: string }[]>(
        supabase.from("consents").select("kind, granted, created_at").eq("user_id", uid).order("created_at", { ascending: false }),
      );
      const latest: Partial<Record<ConsentKind, boolean>> = {};
      for (const c of data) if (!(c.kind in latest)) latest[c.kind] = c.granted;
      return latest;
    },
  });
}

export function useTargets(date: string, enabled = true) {
  const uid = useUserId();
  return useQuery({
    queryKey: ["targets", uid, date],
    enabled: !!uid && enabled,
    staleTime: 10 * 60_000,
    retry: false,
    queryFn: () => callFunction<TargetsResult>("targets", { date }),
  });
}

export function useFoodLogs(date: string) {
  const uid = useUserId();
  return useQuery({
    queryKey: ["food_logs", uid, date],
    enabled: !!uid,
    queryFn: () => rows<FoodLog[]>(supabase.from("food_logs").select("*").eq("user_id", uid).eq("log_date", date).order("eaten_at")),
  });
}

export function useIntakeRange(from: string, to: string) {
  const uid = useUserId();
  return useQuery({
    queryKey: ["intake_range", uid, from, to],
    enabled: !!uid,
    queryFn: () => rows<{ log_date: string; kcal: number; protein_g: number; fibre_g: number }[]>(
      supabase.from("food_logs").select("log_date, kcal, protein_g, fibre_g").eq("user_id", uid).gte("log_date", from).lte("log_date", to),
    ),
  });
}

export function useWater(date: string) {
  const uid = useUserId();
  return useQuery({
    queryKey: ["water", uid, date],
    enabled: !!uid,
    queryFn: () => rows<{ id: string; amount_ml: number; logged_at: string }[]>(
      supabase.from("water_logs").select("id, amount_ml, logged_at").eq("user_id", uid).eq("log_date", date).order("logged_at"),
    ),
  });
}

export function usePlan(date: string) {
  const uid = useUserId();
  return useQuery({
    queryKey: ["plan", uid, date],
    enabled: !!uid,
    queryFn: () => rows<MealPlanRow | null>(
      supabase.from("meal_plans").select("*").contains("member_ids", [uid]).eq("plan_date", date).eq("status", "ready").order("created_at", { ascending: false }).limit(1).maybeSingle(),
    ),
  });
}

export function usePlans(from: string, to: string) {
  const uid = useUserId();
  return useQuery({
    queryKey: ["plans", uid, from, to],
    enabled: !!uid,
    queryFn: () => rows<MealPlanRow[]>(
      supabase.from("meal_plans").select("*").contains("member_ids", [uid]).gte("plan_date", from).lte("plan_date", to).eq("status", "ready").order("plan_date"),
    ),
  });
}

export function useWeights(days = 120, userId?: string) {
  const uid = useUserId();
  const who = userId ?? uid;
  return useQuery({
    queryKey: ["weights", who, days],
    enabled: !!who,
    queryFn: () => rows<{ id: string; measured_at: string; weight_kg: number; body_fat_pct: number | null; provenance: string; source_app: string | null }[]>(
      supabase.from("weight_logs").select("id, measured_at, weight_kg, body_fat_pct, provenance, source_app").eq("user_id", who)
        .gte("measured_at", new Date(Date.now() - days * 86_400_000).toISOString()).order("measured_at"),
    ),
  });
}

export function useWearableDaily(from: string, to: string, userId?: string) {
  const uid = useUserId();
  const who = userId ?? uid;
  return useQuery({
    queryKey: ["wearable_daily", who, from, to],
    enabled: !!who,
    queryFn: () => rows<{ date: string; metric: string; value: number; source_apps: string[]; synced_at: string }[]>(
      supabase.from("wearable_daily").select("date, metric, value, source_apps, synced_at").eq("user_id", who).gte("date", from).lte("date", to).order("date"),
    ),
  });
}

export function useSleep(from: string, to: string) {
  const uid = useUserId();
  return useQuery({
    queryKey: ["sleep", uid, from, to],
    enabled: !!uid,
    queryFn: () => rows<{ id: string; sleep_date: string; asleep_minutes: number; stages: Record<string, number>; source_app: string | null; start_at: string; end_at: string }[]>(
      supabase.from("sleep_sessions").select("*").eq("user_id", uid).gte("sleep_date", from).lte("sleep_date", to).order("sleep_date"),
    ),
  });
}

export function useExercise(from: string, to: string) {
  const uid = useUserId();
  return useQuery({
    queryKey: ["exercise", uid, from, to],
    enabled: !!uid,
    queryFn: () => rows<{ id: string; session_date: string; exercise_type: string; title: string | null; duration_min: number; kcal: number | null; distance_m: number | null; provenance: string; source_app: string | null }[]>(
      supabase.from("exercise_sessions").select("*").eq("user_id", uid).gte("session_date", from).lte("session_date", to).order("start_at", { ascending: false }),
    ),
  });
}

export function useSyncStatus() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["sync_status", uid],
    enabled: !!uid,
    queryFn: () => rows<{ last_sync_at: string | null; granted: string[]; denied: string[]; records_last_sync: number; duplicates_skipped: number; last_error: string | null } | null>(
      supabase.from("wearable_sync_status").select("*").eq("user_id", uid).maybeSingle(),
    ),
  });
}

export function useDevices() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["devices", uid],
    enabled: !!uid,
    queryFn: () => rows<{ id: string; label: string; created_at: string; last_seen_at: string | null; revoked_at: string | null; app_version: string | null }[]>(
      supabase.from("device_links").select("id, label, created_at, last_seen_at, revoked_at, app_version").eq("user_id", uid).order("created_at", { ascending: false }),
    ),
  });
}

export function useDocuments() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["documents", uid],
    enabled: !!uid,
    refetchInterval: (q) => ((q.state.data as MedicalDocument[] | undefined)?.some((d) => d.status === "processing") ? 4000 : false),
    queryFn: () => rows<MedicalDocument[]>(supabase.from("medical_documents").select("*").eq("user_id", uid).order("created_at", { ascending: false })),
  });
}

export function useAnalysis(documentId: string) {
  return useQuery({
    queryKey: ["analysis", documentId],
    enabled: !!documentId,
    queryFn: () => rows<DocumentAnalysis | null>(supabase.from("document_analyses").select("*").eq("document_id", documentId).maybeSingle()),
  });
}

/** Every analysis of your reports (summary, findings, questions), for the records views. */
export function useAnalyses() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["analysis", "all", uid],
    enabled: !!uid,
    queryFn: () => rows<DocumentAnalysis[]>(supabase.from("document_analyses").select("*").eq("user_id", uid)),
  });
}

export function useLabResults(documentId?: string) {
  const uid = useUserId();
  return useQuery({
    queryKey: ["labs", uid, documentId ?? "all"],
    enabled: !!uid,
    queryFn: () => {
      let q = supabase.from("lab_results").select("*").eq("user_id", uid);
      if (documentId) q = q.eq("document_id", documentId);
      return rows<LabResult[]>(q.order("collected_on", { ascending: false }));
    },
  });
}

/** Date of the newest result for one test, or null. Light enough for Today. */
export function useLatestLabDate(code: string, enabled = true) {
  const uid = useUserId();
  return useQuery({
    queryKey: ["labs", uid, "latest", code],
    enabled: !!uid && enabled,
    queryFn: async () => {
      const r = await supabase.from("lab_results").select("collected_on").eq("user_id", uid).eq("test_code", code).order("collected_on", { ascending: false }).limit(1);
      if (r.error) throw r.error;
      return (r.data?.[0]?.collected_on as string | undefined) ?? null;
    },
  });
}

export function useConditions() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["conditions", uid],
    enabled: !!uid,
    queryFn: () => rows<{ id: string; name: string; status: string; provenance: string; notes: string | null; created_at: string; updated_at: string; source_document_id: string | null }[]>(
      supabase.from("health_conditions").select("*").eq("user_id", uid).order("created_at"),
    ),
  });
}

export function useMedications() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["medications", uid],
    enabled: !!uid,
    queryFn: () => rows<{ id: string; name: string; dose: string | null; frequency: string | null; times: string[]; instructions: string | null; active: boolean; provenance: string; start_date: string | null; end_date: string | null; created_at: string; source_document_id: string | null }[]>(
      supabase.from("medications").select("*").eq("user_id", uid).order("created_at"),
    ),
  });
}

export function useReminders() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["reminders", uid],
    enabled: !!uid,
    queryFn: () => rows<Reminder[]>(supabase.from("reminders").select("*").eq("user_id", uid).order("kind")),
  });
}

export function useHousehold() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["household", uid],
    enabled: !!uid,
    queryFn: () => rows<HouseholdMember[]>(supabase.rpc("my_household")),
  });
}

export function useMemories() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["memories", uid],
    enabled: !!uid,
    queryFn: () => rows<{ id: string; kind: string; content: string; source: string; created_at: string; active: boolean }[]>(
      supabase.from("ai_memories").select("id, kind, content, source, created_at, active").eq("user_id", uid).order("created_at", { ascending: false }),
    ),
  });
}

export function useNotifications() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["notifications", uid],
    enabled: !!uid,
    queryFn: () => rows<{ id: string; kind: string; title: string; body: string | null; url: string | null; status: string; read_at: string | null; created_at: string; skip_reason: string | null }[]>(
      supabase.from("notifications").select("*").eq("user_id", uid).order("created_at", { ascending: false }).limit(60),
    ),
  });
}

export function useDailySummary(date: string) {
  const uid = useUserId();
  return useQuery({
    queryKey: ["daily_summary", uid, date],
    enabled: !!uid,
    queryFn: () => rows<{ content: { note: { headline: string; went_well: string[]; to_improve: string[]; tomorrow_focus: string[] } } } | null>(
      supabase.from("daily_summaries").select("content").eq("user_id", uid).eq("summary_date", date).maybeSingle(),
    ),
  });
}

export function useWeeklyReports() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["weekly_reports", uid],
    enabled: !!uid,
    queryFn: () => rows<{ id: string; week_start: string; content: { metrics: Record<string, unknown>; note: { headline: string; highlights: string[]; concerns: string[]; adjustments: string[]; next_week_focus: string[]; encouragement: string } } }[]>(
      supabase.from("weekly_reports").select("*").eq("user_id", uid).order("week_start", { ascending: false }).limit(12),
    ),
  });
}

export function useAiUsage() {
  const uid = useUserId();
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();
  return useQuery({
    queryKey: ["ai_usage", uid, monthStart],
    enabled: !!uid,
    queryFn: async () => {
      const data = await rows<{ task: string; cost_usd: number }[]>(supabase.from("ai_usage").select("task, cost_usd").eq("user_id", uid).gte("created_at", monthStart));
      const byTask: Record<string, number> = {};
      let total = 0;
      for (const r of data) {
        byTask[r.task] = (byTask[r.task] ?? 0) + Number(r.cost_usd);
        total += Number(r.cost_usd);
      }
      return { total, byTask, calls: data.length };
    },
  });
}

export function useAgentTask(taskId: string | null) {
  return useQuery({
    queryKey: ["agent_task", taskId],
    enabled: !!taskId,
    refetchInterval: (q) => {
      const s = (q.state.data as { status: string } | null | undefined)?.status;
      return s === "succeeded" || s === "dead" || s === "cancelled" ? false : 3000;
    },
    queryFn: () => rows<{ id: string; status: string; last_error: string | null; result: Record<string, unknown> | null } | null>(
      supabase.from("agent_tasks").select("id, status, last_error, result").eq("id", taskId!).maybeSingle(),
    ),
  });
}

export function useConversations() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["conversations", uid],
    enabled: !!uid,
    queryFn: () => rows<{ id: string; title: string; updated_at: string }[]>(
      supabase.from("ai_conversations").select("id, title, updated_at").eq("user_id", uid).order("updated_at", { ascending: false }).limit(30),
    ),
  });
}

export function useMessages(conversationId: string | null) {
  return useQuery({
    queryKey: ["messages", conversationId],
    enabled: !!conversationId,
    queryFn: () => rows<{ id: string; role: "user" | "assistant"; content: string; created_at: string }[]>(
      supabase.from("ai_messages").select("id, role, content, created_at").eq("conversation_id", conversationId!).order("created_at"),
    ),
  });
}

/** Your own home readings (vitals) from the last `days` days, newest first. Shared readings from a partner are excluded. */
export function useVitals(days = 30) {
  const uid = useUserId();
  return useQuery({
    queryKey: ["vitals", uid, days],
    enabled: !!uid,
    queryFn: async () => (await rows<Vital[]>(
      supabase.from("vitals").select("*").eq("user_id", uid).gte("measured_at", new Date(Date.now() - days * 86_400_000).toISOString()).order("measured_at", { ascending: false }).limit(2000),
    )).sort((a, b) => b.measured_at.localeCompare(a.measured_at)),
  });
}

/** Your private journal (symptoms, mood, digestion, cycle, notes) from the last `days` days, newest first. */
export function useJournal(days = 30) {
  const uid = useUserId();
  return useQuery({
    queryKey: ["journal", uid, days],
    enabled: !!uid,
    queryFn: async () => (await rows<JournalEntry[]>(
      supabase.from("journal_entries").select("*").eq("user_id", uid).gte("logged_at", new Date(Date.now() - days * 86_400_000).toISOString()).order("logged_at", { ascending: false }).limit(2000),
    )).sort((a, b) => b.logged_at.localeCompare(a.logged_at)),
  });
}
