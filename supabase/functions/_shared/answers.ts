// Answers to "What happened today?", "How long was I at the office?" and similar, for the app and Alexa.
// Facts come only from recorded data. AI may add one clearly labelled interpretation, never new events.
import { z } from "zod";
import { durationText, parseQuestion, speakerSafe } from "./core/automation.ts";
import type { Intent } from "./core/automation.ts";
import { addDays, localDate, weekStart, zonedToUtc } from "./core/time.ts";
import { structured } from "./ai.ts";
import { matchDataQuestion } from "./core/dataAnswers.ts";
import { answerIntent } from "./dataAnswers.ts";
import { hasConsent } from "./supabase.ts";
import type { Admin } from "./supabase.ts";

export interface Answer {
  intent: Intent;
  range: { from: string; to: string; label: string };
  confirmed: string[]; // facts straight from records
  interpretation: string | null; // AI reading of those facts, labelled as such
  speech: string; // safe to say on a shared speaker
}

const Interp = z.object({ interpretation: z.string() });

export async function answer(a: Admin, userId: string, question: string, opts: { allowAi: boolean; forSpeaker: boolean }): Promise<Answer> {
  const { intent, range } = parseQuestion(question);
  const { data: prof } = await a.from("profiles").select("display_name, timezone").eq("id", userId).single();
  const tz = prof?.timezone ?? "Asia/Kolkata";
  // Meals, cooking steps, prep, groceries and reminders come straight from saved data (no AI).
  const lookup = matchDataQuestion(question);
  if (lookup && !(opts.forSpeaker && lookup.kind === "reminders")) {
    const text = await answerIntent(a, userId, lookup, tz);
    const now = new Date().toISOString();
    return { intent, range: { from: now, to: now, label: "saved data" }, confirmed: text.split("\n"), interpretation: null, speech: opts.forSpeaker ? text.split("\n").filter((s) => speakerSafe(s).ok).join(" ").replace(/^- /gm, "").slice(0, 900) : text };
  }
  const today = localDate(new Date(), tz);
  const fromDate = range === "today" ? today : range === "week" ? weekStart(today) : `${today.slice(0, 8)}01`;
  const from = zonedToUtc(fromDate, "00:00", tz).toISOString();
  const to = new Date().toISOString();
  const label = range === "today" ? "today" : range === "week" ? "this week" : "this month";
  const confirmed: string[] = [];

  const visitsQ = () => a.from("place_visits").select("arrived_at, departed_at, places(name, kind)").eq("user_id", userId).lt("arrived_at", to).or(`departed_at.is.null,departed_at.gt.${from}`);
  const minutesIn = (v: { arrived_at: string; departed_at: string | null }) =>
    (Math.min(Date.parse(v.departed_at ?? to), Date.parse(to)) - Math.max(Date.parse(v.arrived_at), Date.parse(from))) / 60_000;
  type V = { arrived_at: string; departed_at: string | null; places: { name: string; kind: string } | null };

  if (intent === "tomorrow_plan") {
    const { data: plan } = await a.from("meal_plans").select("content").contains("member_ids", [userId]).eq("plan_date", addDays(today, 1)).eq("status", "ready").order("created_at", { ascending: false }).limit(1).maybeSingle();
    const meals = (plan?.content?.meals ?? []) as { slot: string; title: string; time: string }[];
    if (meals.length) confirmed.push(`Tomorrow's plan: ${meals.map((m) => `${m.slot.replace("_", " ")} at ${m.time}, ${m.title}`).join("; ")}.`);
    else confirmed.push("Tomorrow's plan isn't ready yet. It's prepared automatically in the evening.");
  }

  if (intent === "office_time" || intent === "gym_visits" || intent === "today" || intent === "week") {
    const { data } = await visitsQ();
    const visits = (data ?? []) as unknown as V[];
    const byKind = (k: string) => visits.filter((v) => v.places?.kind === k);
    if (intent === "office_time" || intent === "today" || intent === "week") {
      const office = byKind("office");
      const mins = office.reduce((s, v) => s + minutesIn(v), 0);
      if (office.length) confirmed.push(`At the office ${label}: ${durationText(mins)}${range !== "today" ? ` across ${office.length} visit${office.length === 1 ? "" : "s"}` : ""}.`);
      else if (intent === "office_time") confirmed.push(`No office visits recorded ${label}.`);
    }
    if (intent === "gym_visits" || intent === "today" || intent === "week") {
      const gym = byKind("gym");
      const mins = gym.reduce((s, v) => s + minutesIn(v), 0);
      if (gym.length) confirmed.push(`Gym visits ${label}: ${gym.length}, ${durationText(mins)} in total.`);
      else if (intent === "gym_visits") confirmed.push(`No gym visits recorded ${label}.`);
    }
    if (intent === "today" || intent === "week") {
      const other = visits.filter((v) => v.places && !["office", "gym"].includes(v.places.kind));
      const names = [...new Set(other.map((v) => v.places!.name))];
      if (names.length) confirmed.push(`Also visited: ${names.join(", ")}.`);
    }
  }

  if (intent === "today" || intent === "week" || intent === "gym_visits") {
    const [{ data: ex }, { data: steps }] = await Promise.all([
      a.from("exercise_sessions").select("title, exercise_type, duration_min").eq("user_id", userId).gte("start_at", from),
      a.from("wearable_daily").select("date, value").eq("user_id", userId).eq("metric", "steps").gte("date", fromDate),
    ]);
    if (ex?.length) confirmed.push(`Workouts from your watch: ${ex.map((x) => `${x.title || x.exercise_type} ${Math.round(x.duration_min)} min`).join(", ")}.`);
    const { data: reps } = await a.from("rep_sessions").select("exercise, reps").eq("user_id", userId).gte("started_at", from);
    if (reps?.length) confirmed.push(`Camera-counted reps: ${reps.map((r) => `${r.reps} ${r.exercise.replace("_", " ")}s`).join(", ")}.`);
    if (steps?.length && intent !== "gym_visits") {
      const total = steps.reduce((s, x) => s + Number(x.value), 0);
      confirmed.push(range === "today" ? `Steps: ${Math.round(total).toLocaleString("en-IN")}.` : `Steps: ${Math.round(total / steps.length).toLocaleString("en-IN")} a day on average.`);
    }
  }

  if (intent === "today" || intent === "week") {
    const [{ data: logs }, { data: water }] = await Promise.all([
      a.from("food_logs").select("meal_slot").eq("user_id", userId).gte("log_date", fromDate),
      a.from("water_logs").select("amount_ml").eq("user_id", userId).gte("log_date", fromDate),
    ]);
    if (logs?.length) confirmed.push(`Meals logged: ${logs.length}.`);
    const ml = (water ?? []).reduce((s, w) => s + w.amount_ml, 0);
    if (ml) confirmed.push(`Water logged: ${(ml / 1000).toFixed(1)} litres.`);
    const { data: hub } = await a.from("hubs").select("id").or(`owner_id.eq.${userId}`).limit(1).maybeSingle();
    if (hub) {
      const { count } = await a.from("home_events").select("id", { count: "exact", head: true }).eq("hub_id", hub.id).eq("label", "person").gte("started_at", from);
      if (count) confirmed.push(`Home cameras noticed someone ${count} time${count === 1 ? "" : "s"} in approved areas.`);
    }
  }

  if (intent === "wellness_week" || intent === "week") {
    const [{ data: habits }, { count: breathing }] = await Promise.all([
      a.from("habit_checkins").select("checkin_date").eq("user_id", userId).gte("checkin_date", fromDate),
      a.from("mindful_sessions").select("id", { count: "exact", head: true }).eq("user_id", userId).gte("completed_at", from),
    ]);
    const days = new Set((habits ?? []).map((h) => h.checkin_date)).size;
    confirmed.push(`Wellness ${label}: ${habits?.length ?? 0} habits done on ${days} day${days === 1 ? "" : "s"}${breathing ? `, ${breathing} breathing session${breathing === 1 ? "" : "s"}` : ""}.`);
    const { data: entries } = await a.from("couple_challenge_entries").select("id").eq("user_id", userId).gte("entry_date", fromDate);
    if (entries?.length) confirmed.push(`Shared challenge check-ins: ${entries.length}.`);
  }

  if (intent === "unknown") confirmed.push("I can tell you what happened today or this week, your office time, gym visits, wellness activities, or tomorrow's plan.");
  if (!confirmed.length) confirmed.push(`Nothing has been recorded ${label} yet.`);

  let interpretation: string | null = null;
  if (opts.allowAi && (intent === "today" || intent === "week") && confirmed.length >= 2 && (await hasConsent(a, userId, "ai_processing"))) {
    try {
      const { data } = await structured({
        admin: a, task: "context_summary", billTo: [userId],
        system: "Given only these recorded facts, write one encouraging sentence (max 30 words) noticing a pattern or suggesting one small next step. Do not add any event, number or detail that is not in the facts. No medical advice.",
        content: confirmed.join("\n"), schema: Interp, effort: "low", maxTokens: 1500, timeoutMs: 8_000,
      });
      interpretation = data.interpretation.trim().slice(0, 240) || null;
    } catch { /* facts alone are fine */ }
  }

  const speechParts = [...confirmed, ...(interpretation ? [interpretation] : [])].filter((s) => !opts.forSpeaker || speakerSafe(s).ok);
  return { intent, range: { from, to, label }, confirmed, interpretation, speech: speechParts.join(" ").slice(0, 900) || "I don't have anything I can share here yet." };
}
