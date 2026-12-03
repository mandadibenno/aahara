// Morning and evening Alexa updates for the household (runs every minute from agent-tick).
// Plays once per hub, kind and day: the announcement's unique (hub_id, dedupe_key) makes a second
// copy impossible, and the hub marks it "sending" when it collects it, so a hub restart never
// replays it. Quiet hours and the hub's pause are respected and recorded in the history.
import { briefingDue, briefingKey, buildBriefing, remindersOn, reminderSpoken } from "./core/briefing.ts";
import type { BriefingKind, PlanForBriefing } from "./core/briefing.ts";
import type { ReminderSchedule } from "./core/reminders.ts";
import { addDays, localDate, localTime, minutesOfDay, weekdayOf } from "./core/time.ts";
import { timeBetween } from "./core/automation.ts";
import { currentPlan } from "./plans.ts";
import type { Admin } from "./supabase.ts";
import { speakNowIfCloud } from "./voice.ts";

/** How long Alexa may still collect an update after its time (a late update is dropped, not played hours later). */
const COLLECT_MINUTES = 20;

interface HubRow {
  id: string; owner_id: string; household_id: string | null; alexa_provider: string; announcements_paused: boolean;
  quiet_start: string; quiet_end: string;
  brief_morning_enabled: boolean; brief_morning_at: string; brief_evening_enabled: boolean; brief_evening_at: string;
}

async function householdOf(a: Admin, hub: HubRow): Promise<{ id: string; name: string }[]> {
  const ids = hub.household_id
    ? [...new Set([hub.owner_id, ...((await a.from("household_members").select("user_id").eq("household_id", hub.household_id)).data ?? []).map((m) => m.user_id)])]
    : [hub.owner_id];
  const { data } = await a.from("profiles").select("id, display_name").in("id", ids);
  return ids.map((id) => ({ id, name: (data ?? []).find((p) => p.id === id)?.display_name?.split(" ")[0] ?? "" }));
}

/** Builds the words for one update from the household's saved plans and shared reminders. */
export async function briefingText(a: Admin, hub: HubRow, kind: BriefingKind, today: string): Promise<{ text: string; waitForPlan: boolean }> {
  const people = await householdOf(a, hub);
  const date = kind === "morning" ? today : addDays(today, 1);
  const seen = new Map<string, { plan: PlanForBriefing["plan"]; members: string[] }>();
  for (const p of people) {
    const row = await currentPlan(a, p.id, date);
    if (row && !seen.has(row.id)) seen.set(row.id, { plan: row.content, members: row.member_ids });
  }
  const plans: PlanForBriefing[] = [...seen.values()].map((x) => ({
    // One shared plan needs no names; separate plans say whose meals they are.
    who: seen.size > 1 ? people.filter((p) => x.members.includes(p.id)).map((p) => p.name).filter(Boolean).join(" and ") || null : null,
    plan: x.plan,
  }));

  let reminders: { title: string; time: string }[] = [];
  if (kind === "morning") {
    const { data: rows } = await a.from("reminders").select("kind, title, schedule, announce, medication_id").in("user_id", people.map((p) => p.id)).eq("enabled", true);
    const shared = (rows ?? []).filter((r) => reminderSpoken(r));
    const seenR = new Set<string>();
    reminders = remindersOn(shared as { title: string; schedule: ReminderSchedule }[], date, weekdayOf(date)).filter((r) => {
      const k = `${r.title.toLowerCase()}@${r.time}`;
      if (seenR.has(k)) return false;
      seenR.add(k);
      return true;
    });
  }

  // Evening: if tomorrow's plan is being made right now, wait a little for it rather than saying "no plan".
  let planPending = false;
  if (kind === "evening" && !plans.length) {
    const ids = people.map((p) => p.id);
    const { count } = await a.from("agent_tasks").select("id", { count: "exact", head: true }).eq("kind", "daily_plan").eq("target_date", date)
      .in("status", ["queued", "running"]).or(`user_id.in.(${ids.join(",")})${hub.household_id ? `,household_id.eq.${hub.household_id}` : ""}`);
    planPending = (count ?? 0) > 0;
  }
  return { text: buildBriefing({ kind, plans, reminders, planPending }), waitForPlan: planPending };
}

export async function briefingTick(a: Admin, now = new Date()): Promise<{ queued: number; skipped: number; waiting: number }> {
  const out = { queued: 0, skipped: 0, waiting: 0 };
  const { data: hubs } = await a.from("hubs")
    .select("id, owner_id, household_id, alexa_provider, announcements_paused, quiet_start, quiet_end, brief_morning_enabled, brief_morning_at, brief_evening_enabled, brief_evening_at")
    .neq("alexa_provider", "none").or("token_hash.not.is.null,alexa_provider.eq.voicemonkey_cloud")
    .or("brief_morning_enabled.eq.true,brief_evening_enabled.eq.true");
  for (const hub of (hubs ?? []) as HubRow[]) {
    const { data: prof } = await a.from("profiles").select("timezone").eq("id", hub.owner_id).maybeSingle();
    const tz = prof?.timezone ?? "Asia/Kolkata";
    const t = localTime(now, tz), today = localDate(now, tz);
    for (const kind of ["morning", "evening"] as const) {
      const enabled = kind === "morning" ? hub.brief_morning_enabled : hub.brief_evening_enabled;
      const at = String(kind === "morning" ? hub.brief_morning_at : hub.brief_evening_at).slice(0, 5);
      if (!enabled || !briefingDue(t, at)) continue;
      const key = briefingKey(kind, today);
      const { data: existing } = await a.from("announcements").select("id").eq("hub_id", hub.id).eq("dedupe_key", key).maybeSingle();
      if (existing) continue;
      const source = kind === "morning" ? "Morning update" : "Evening update";
      const quiet = timeBetween(at, String(hub.quiet_start).slice(0, 5), String(hub.quiet_end).slice(0, 5));
      if (quiet || hub.announcements_paused) {
        // Recorded once so the history explains why it stayed silent; never played later.
        await a.from("announcements").insert({ hub_id: hub.id, user_id: hub.owner_id, text: `${source} not played.`, source, dedupe_key: key, status: "skipped", reason: quiet ? "its time is inside quiet hours" : "announcements are paused" });
        out.skipped++;
        continue;
      }
      const { text, waitForPlan } = await briefingText(a, hub, kind, today);
      // Give a plan that is being made up to 10 minutes; then speak whatever is there.
      if (waitForPlan && (minutesOfDay(t) - minutesOfDay(at) + 1440) % 1440 < 10) {
        out.waiting++;
        continue;
      }
      const { error } = await a.from("announcements").insert({
        hub_id: hub.id, user_id: hub.owner_id, text, source, dedupe_key: key, priority: "normal",
        expires_at: new Date(now.getTime() + COLLECT_MINUTES * 60_000).toISOString(),
      });
      if (!error) { out.queued++; await speakNowIfCloud(a, hub); }
      else if (!/duplicate/i.test(error.message)) console.error("briefing insert failed", error.message);
    }
  }
  return out;
}
