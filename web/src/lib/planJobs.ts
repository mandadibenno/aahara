// Meal-plan generation status, read from the server's job queue (agent_tasks) rather than kept in
// screen state, so it survives leaving the screen, reloading, reopening the app or another device
// starting the job. Each date gets its own status.
import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { MealSlot } from "@core/planner.ts";
import { supabase } from "./supabase.ts";
import { useUserId } from "./hooks.ts";

async function rows<T>(q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data as T;
}

export interface PlanJob {
  id: string;
  status: "queued" | "running" | "succeeded" | "failed" | "dead" | "cancelled";
  target_date: string | null;
  household_id: string | null;
  payload: { only_slot?: MealSlot | null; then_dates?: string[]; week_start?: string | null; notes?: string | null; available_ingredients?: string | null } | null;
  last_error: string | null;
  created_at: string;
  finished_at: string | null;
}

/** Still on its way. "failed" is a retry waiting for its turn. */
export const isActive = (j: Pick<PlanJob, "status">) => j.status === "queued" || j.status === "running" || j.status === "failed";

/** Every date a job will still produce: its own day plus the days queued after it (a week plan). */
export const jobDates = (j: Pick<PlanJob, "target_date" | "payload">) =>
  [j.target_date, ...(j.payload?.then_dates ?? [])].filter((d): d is string => !!d);

export interface DateStatus {
  /** The job producing this date's plan, if one is on its way. */
  active: PlanJob | null;
  kind: "day" | "week" | "meal";
  slot: MealSlot | null;
  /** True when this date waits behind earlier days of a week plan. */
  waiting: boolean;
  /** The latest attempt for this date failed (and no newer plan replaced it). */
  failed: PlanJob | null;
}

const DAY = 86_400_000;

/** Status for one date. `jobs` is newest first; `planCreatedAt` is the date's current plan, if any. */
export function statusForDate(jobs: PlanJob[], date: string, planCreatedAt: string | null, now = Date.now()): DateStatus {
  const touching = jobs.filter((j) => jobDates(j).includes(date));
  const active = touching.find(isActive) ?? null;
  const latest = touching[0] ?? null;
  const failed = !active && latest && (latest.status === "dead" || latest.status === "cancelled")
    && now - Date.parse(latest.finished_at ?? latest.created_at) < DAY
    && (!planCreatedAt || Date.parse(latest.finished_at ?? latest.created_at) > Date.parse(planCreatedAt))
    ? latest : null;
  const job = active ?? failed;
  return {
    active,
    kind: job?.payload?.only_slot ? "meal" : job?.payload?.week_start ? "week" : "day",
    slot: job?.payload?.only_slot ?? null,
    waiting: !!active && active.target_date !== date,
    failed,
  };
}

/** The request that repeats a failed job: same date(s), people, meal and notes. */
export function retryRequest(j: PlanJob) {
  const days = jobDates(j).length;
  return {
    date: j.target_date!,
    ...(j.payload?.only_slot ? { slot: j.payload.only_slot } : { scope: j.household_id ? "household" as const : "me" as const, days }),
    notes: j.payload?.notes ?? undefined,
    available_ingredients: j.payload?.only_slot ? undefined : j.payload?.available_ingredients ?? undefined,
  };
}

/**
 * Recent plan jobs for me and my household. Polls while any is active (realtime also pushes
 * changes) and refetches whenever the app comes back to the foreground.
 */
export function usePlanJobs() {
  const uid = useUserId();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["plan_jobs", uid],
    enabled: !!uid,
    staleTime: 0,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    refetchInterval: (q) => ((q.state.data as PlanJob[] | undefined)?.some(isActive) ? 3000 : false),
    queryFn: () => rows<PlanJob[]>(
      supabase.from("agent_tasks").select("id, status, target_date, household_id, payload, last_error, created_at, finished_at")
        .eq("kind", "daily_plan").gte("created_at", new Date(Date.now() - 2 * DAY).toISOString())
        .order("created_at", { ascending: false }).limit(50),
    ),
  });

  // When a job finishes, load the new plan straight away.
  const seen = useRef(new Map<string, PlanJob["status"]>());
  useEffect(() => {
    let finished = false;
    for (const j of query.data ?? []) {
      const before = seen.current.get(j.id);
      if (before && isActive({ status: before }) && !isActive(j)) finished = true;
      seen.current.set(j.id, j.status);
    }
    if (finished) {
      void qc.invalidateQueries({ queryKey: ["plan"] });
      void qc.invalidateQueries({ queryKey: ["plans"] });
    }
  }, [query.data, qc]);
  return query;
}
