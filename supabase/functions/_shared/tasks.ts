// Executes one background agent task. Called by agent-worker.
import { generateDayPlan } from "./plan.ts";
import { analyzeDocument } from "./report.ts";
import { dailySummary, weeklyReport } from "./summary.ts";
import { notify } from "./push.ts";
import { background, env, HttpError } from "./http.ts";
import type { MealSlot } from "./core/planner.ts";
import { agentLog } from "./supabase.ts";
import type { Admin } from "./supabase.ts";

export interface AgentTask {
  id: string;
  kind: "daily_plan" | "daily_summary" | "weekly_report" | "analyze_document";
  user_id: string | null;
  household_id: string | null;
  target_date: string | null;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
}

export async function runTask(a: Admin, t: AgentTask): Promise<Record<string, unknown>> {
  switch (t.kind) {
    case "daily_plan": {
      if (!t.target_date) throw new HttpError(400, "daily_plan needs a target date");
      let memberIds = (t.payload.member_ids as string[] | undefined) ?? [];
      let ownerId = t.user_id;
      if (t.household_id) {
        const { data: members } = await a.from("household_members").select("user_id").eq("household_id", t.household_id).order("joined_at");
        const current = (members ?? []).map((m) => m.user_id);
        memberIds = memberIds.length ? memberIds.filter((m) => current.includes(m)) : current;
        ownerId ??= current[0];
      } else if (t.user_id) {
        memberIds = [t.user_id];
      }
      if (!ownerId || !memberIds.length) return { skipped: "no members" };
      const res = await generateDayPlan(a, {
        memberIds,
        ownerId,
        householdId: t.household_id,
        date: t.target_date,
        origin: (t.payload.origin as "agent" | "user") ?? "agent",
        notes: (t.payload.notes as string) ?? null,
        availableIngredients: (t.payload.available_ingredients as string) ?? null,
        onlySlot: (t.payload.only_slot as MealSlot) ?? null,
      });
      // A week is planned one day at a time, in order, so each day can vary from the days before it.
      const next = ((t.payload.then_dates as string[] | undefined) ?? []).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
      if (next.length) {
        const { data: queued, error } = await a.from("agent_tasks").insert({
          kind: "daily_plan", user_id: t.user_id, household_id: t.household_id, target_date: next[0],
          idempotency_key: `week:${t.id}:${next[0]}`,
          payload: { ...t.payload, then_dates: next.slice(1), week_start: t.payload.week_start ?? t.target_date },
        }).select("id").single();
        // Already queued by an earlier attempt of this task: nothing more to do.
        if (error && error.code !== "23505") throw error;
        if (queued) background(fetch(`${env("SUPABASE_URL")}/functions/v1/agent-worker`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-cron-secret": env("CRON_SECRET") },
          body: JSON.stringify({ task_id: queued.id }),
        }));
      } else {
        const week = t.payload.week_start as string | undefined;
        const changed = t.payload.only_slot as string | undefined;
        for (const m of res.members) {
          await notify(a, m, "plan", {
            title: week ? "Your week's meal plans are ready" : changed ? "Your new meal is ready" : t.payload.origin === "user" ? "Your meal plan is ready" : "Tomorrow's meal plan is ready",
            body: week ? "Open Ojas to see each day's meals and the grocery list for the week." : "Open Ojas to see your meals and portions.",
            url: `/food/plan/${week ?? t.target_date}`,
            tag: `plan-${week ?? t.target_date}`,
          });
        }
      }
      if (res.warnings.length) await agentLog(a, t.id, ownerId, "warn", "plan adjusted", res.warnings);
      return { plan_id: res.planId, members: res.members, warnings: res.warnings };
    }
    case "daily_summary":
      if (!t.user_id || !t.target_date) throw new HttpError(400, "daily_summary needs user and date");
      // Nothing logged or synced that day: no AI call, no note.
      if (!(await dailySummary(a, t.user_id, t.target_date))) return { skipped: "nothing logged" };
      await notify(a, t.user_id, "daily_summary", { title: "Your day in Ojas", body: "Tonight's summary is ready: what went well and one thing for tomorrow.", url: "/health/summary", tag: `summary-${t.target_date}` });
      return { ok: true };
    case "weekly_report":
      if (!t.user_id || !t.target_date) throw new HttpError(400, "weekly_report needs user and date");
      if (!(await weeklyReport(a, t.user_id, t.target_date))) return { skipped: "nothing logged this week" };
      await notify(a, t.user_id, "weekly_report", { title: "Your weekly report is ready", body: "See how the week went and what to focus on next.", url: "/health/weight", tag: "weekly" });
      return { ok: true };
    case "analyze_document": {
      const id = t.payload.document_id as string;
      const r = await analyzeDocument(a, id, t.user_id);
      return { document_id: id, max_severity: r.maxSeverity };
    }
  }
}

/** Errors that will not get better with a retry. */
export function isPermanent(e: unknown): boolean {
  return e instanceof HttpError && [400, 402, 403, 404, 409, 422].includes(e.status);
}
