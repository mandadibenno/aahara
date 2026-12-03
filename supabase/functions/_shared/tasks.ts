// Executes one background agent task. Called by agent-worker.
import { generateDayPlan } from "./plan.ts";
import { analyzeDocument } from "./report.ts";
import { dailySummary, weeklyReport } from "./summary.ts";
import { notify } from "./push.ts";
import { HttpError } from "./http.ts";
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
      });
      for (const m of res.members) {
        await notify(a, m, "plan", {
          title: t.payload.origin === "user" ? "Your meal plan is ready" : "Tomorrow's meal plan is ready",
          body: "Open Ojas to see your meals and portions.",
          url: `/food/plan/${t.target_date}`,
          tag: `plan-${t.target_date}`,
        });
      }
      if (res.warnings.length) await agentLog(a, t.id, ownerId, "warn", "plan adjusted", res.warnings);
      return { plan_id: res.planId, members: res.members, warnings: res.warnings };
    }
    case "daily_summary":
      if (!t.user_id || !t.target_date) throw new HttpError(400, "daily_summary needs user and date");
      await dailySummary(a, t.user_id, t.target_date);
      return { ok: true };
    case "weekly_report":
      if (!t.user_id || !t.target_date) throw new HttpError(400, "weekly_report needs user and date");
      await weeklyReport(a, t.user_id, t.target_date);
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
