// Real-world context runner: turns location, camera, schedule and stillness events into
// mode changes, rule runs, phone notifications and spoken announcements. Deterministic;
// AI is used only to word a message, and every spoken message passes speakerSafe().
import { z } from "zod";
import {
  cameraGreeting, conditionsHold, dedupeKey, defaultRules, durationText, fill, gate, matchesTrigger, nextMode, speakerSafe, TEMPLATES, timeBetween,
} from "./core/automation.ts";
import type { Action, ContextEvent, Facts, Mode, Purpose, Rule } from "./core/automation.ts";
import { localDate, localTime, zonedToUtc } from "./core/time.ts";
import { structured } from "./ai.ts";
import { notify } from "./push.ts";
import { hasConsent } from "./supabase.ts";
import { speakNowIfCloud } from "./voice.ts";
import type { Admin } from "./supabase.ts";

const LATE_MS = 20 * 60_000; // events that arrive later than this update history but stay silent

export interface Person {
  id: string;
  name: string;
  tz: string;
  mode: Mode;
  modeSince: string | null;
  announcementsPaused: boolean;
  voiceLanguage: "en" | "hi";
  quiet: { start: string; end: string } | null;
}

export async function loadPerson(a: Admin, userId: string): Promise<Person> {
  const [{ data: p }, { data: s }, { data: c }] = await Promise.all([
    a.from("profiles").select("display_name, timezone").eq("id", userId).single(),
    a.from("user_settings").select("quiet_start, quiet_end").eq("user_id", userId).maybeSingle(),
    a.from("user_context").select("*").eq("user_id", userId).maybeSingle(),
  ]);
  if (!c) await a.from("user_context").insert({ user_id: userId });
  return {
    id: userId,
    name: (p?.display_name ?? "").split(" ")[0] ?? "",
    tz: p?.timezone ?? "Asia/Kolkata",
    mode: (c?.mode ?? "none") as Mode,
    modeSince: c?.mode_since ?? null,
    announcementsPaused: c?.announcements_paused ?? false,
    voiceLanguage: (c?.voice_language ?? "en") as "en" | "hi",
    quiet: s?.quiet_start && s?.quiet_end ? { start: String(s.quiet_start).slice(0, 5), end: String(s.quiet_end).slice(0, 5) } : null,
  };
}

/** The hub that speaks for this person: their own, or one shared with their household. */
export async function hubFor(a: Admin, userId: string) {
  const { data: m } = await a.from("household_members").select("household_id").eq("user_id", userId).maybeSingle();
  const q = a.from("hubs").select("*").or("token_hash.not.is.null,alexa_provider.eq.voicemonkey_cloud");
  const { data } = m?.household_id
    ? await q.or(`owner_id.eq.${userId},household_id.eq.${m.household_id}`).limit(1).maybeSingle()
    : await q.eq("owner_id", userId).limit(1).maybeSingle();
  return data as null | { id: string; alexa_provider: string; announcements_paused: boolean; quiet_start: string; quiet_end: string; last_seen_at: string | null };
}

export async function ensureDefaultRules(a: Admin, userId: string): Promise<void> {
  const { count } = await a.from("automation_rules").select("id", { count: "exact", head: true }).eq("user_id", userId);
  if (count) return;
  await a.from("automation_rules").insert(defaultRules().map((r) => ({ ...r, user_id: userId })));
}

async function facts(a: Admin, p: Person, now: Date): Promise<Facts> {
  const today = localDate(now, p.tz);
  const [{ data: steps }, { data: water }, { data: target }, { data: hm }] = await Promise.all([
    a.from("wearable_daily").select("value").eq("user_id", p.id).eq("date", today).eq("metric", "steps").maybeSingle(),
    a.from("water_logs").select("amount_ml").eq("user_id", p.id).eq("log_date", today),
    a.from("nutrition_targets").select("water_ml").eq("user_id", p.id).lte("effective_date", today).order("effective_date", { ascending: false }).limit(1).maybeSingle(),
    a.from("household_members").select("household_id").eq("user_id", p.id).maybeSingle(),
  ]);
  let partnerHome: boolean | null = null;
  if (hm?.household_id) {
    const { data: others } = await a.from("household_members").select("user_id").eq("household_id", hm.household_id).neq("user_id", p.id);
    if (others?.length) {
      const { data: ctx } = await a.from("user_context").select("mode, location_paused").in("user_id", others.map((o) => o.user_id));
      // Only a yes/no is used internally, and only when the partner shares location-based modes (not paused).
      const live = (ctx ?? []).filter((c) => !c.location_paused);
      partnerHome = live.length ? live.some((c) => c.mode === "home") : null;
    }
  }
  const waterMl = (water ?? []).reduce((s, w) => s + w.amount_ml, 0);
  return {
    localTime: localTime(now, p.tz),
    weekday: new Date(`${today}T12:00:00Z`).getUTCDay(),
    mode: p.mode,
    partnerHome,
    stepsToday: steps ? Number(steps.value) : null,
    waterPct: Math.round((waterMl / (target?.water_ml ?? 2500)) * 100),
  };
}

// ---------- Message wording ----------
const Msg = z.object({ message: z.string() });

interface Wording { purpose: Purpose; person: Person; event: ContextEvent; spoken: boolean; extra: Record<string, string> }

async function word(a: Admin, w: Wording): Promise<{ text: string; ai: boolean }> {
  const lang = w.spoken ? w.person.voiceLanguage : "en";
  // Someone just walked in: speak within seconds, so no AI call (it took 2-5 s).
  if (w.spoken && w.event.type === "camera.person") return { text: cameraGreeting(w.purpose, lang, w.extra, w.event.at), ai: false };
  const fallback = fill(TEMPLATES[w.purpose][lang], { name: w.person.name, ...w.extra });
  const aiPurposes: Purpose[] = ["welcome_home", "morning_greeting", "office_end", "gym_start", "gym_end"];
  if (!aiPurposes.includes(w.purpose) || !(await hasConsent(a, w.person.id, "ai_processing"))) return { text: fallback, ai: false };
  try {
    // Spoken greetings are time-critical: a fast model, and the template if Gemini takes over 6 s.
    const WORDING_LIMIT_MS = 6_000;
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("wording took too long")), WORDING_LIMIT_MS));
    const { data } = await Promise.race([timeout, structured({
      fast: w.spoken,
      admin: a,
      task: `context_${w.purpose}`,
      billTo: [w.person.id],
      system: w.spoken
        ? `You write one short, warm sentence that a smart speaker will say aloud in a shared home (max 25 words, ${lang === "hi" ? "Hindi in Devanagari" : "Indian English"}). Never mention weight, calories, food amounts, medical results, medicines, health conditions or anything private. No emojis. Mention the person's first name at most once.`
        : `You write a short, friendly phone notification for a personal health app (max 45 words, Indian English). Be specific and practical. Never diagnose or mention medicines. Suggest Indian home food that fits the person's diet when food is relevant.`,
      content: JSON.stringify({ purpose: w.purpose, name: w.person.name, local_time: localTime(new Date(w.event.at), w.person.tz), ...w.extra }),
      schema: Msg,
      effort: "low",
      maxTokens: 2000,
    })]);
    const text = data.message.trim().replace(/\s+/g, " ").slice(0, 300);
    if (!text || (w.spoken && !speakerSafe(text).ok)) return { text: fallback, ai: false };
    return { text, ai: true };
  } catch (e) {
    console.error("wording failed, using template", e instanceof Error ? e.message : e);
    return { text: fallback, ai: false };
  }
}

/** Extra facts for the message: work time, workout data, tonight's dinner. Only real records. */
async function extraFor(a: Admin, p: Person, e: ContextEvent, purpose: Purpose): Promise<Record<string, string>> {
  const x: Record<string, string> = {};
  if (e.minutes != null) x.duration = durationText(e.minutes);
  const today = localDate(new Date(e.at), p.tz);
  if (purpose === "gym_end" || purpose === "gym_start") {
    const since = new Date(Date.parse(e.at) - Math.max(e.minutes ?? 120, 30) * 60_000).toISOString();
    const [{ data: ex }, { data: prof }] = await Promise.all([
      a.from("exercise_sessions").select("exercise_type, title, duration_min, kcal, avg_hr").eq("user_id", p.id).gte("end_at", since).limit(3),
      a.from("profiles").select("diet_type, allergies").eq("id", p.id).single(),
    ]);
    x.workout_records = ex?.length ? JSON.stringify(ex) : "no watch workout synced yet";
    x.diet = prof?.diet_type ?? "unknown";
    if (prof?.allergies?.length) x.avoid = prof.allergies.join(", ");
  }
  if (purpose === "welcome_home" || purpose === "office_end" || purpose === "morning_greeting") {
    const { data: plan } = await a.from("meal_plans").select("content").contains("member_ids", [p.id]).eq("plan_date", today).eq("status", "ready").order("created_at", { ascending: false }).limit(1).maybeSingle();
    const meal = (slot: string) => (plan?.content?.meals?.find((m: { slot: string }) => m.slot === slot) as { title: string } | undefined)?.title;
    const dinner = meal("dinner"), breakfast = meal("breakfast");
    if (dinner && purpose !== "morning_greeting") x.dinner = dinner;
    if (breakfast && purpose === "morning_greeting") x.breakfast = breakfast;
  }
  return x;
}

// ---------- The runner ----------
export async function handleEvent(a: Admin, userId: string, e: ContextEvent, now = new Date()): Promise<{ mode: Mode; ran: number }> {
  const p = await loadPerson(a, userId);
  const newMode = nextMode(p.mode, e);
  if (newMode !== p.mode) {
    await a.from("user_context").update({ mode: newMode, mode_since: e.at, place_id: e.type === "place.arrive" ? e.placeId ?? null : null, updated_at: now.toISOString() }).eq("user_id", userId);
    p.mode = newMode;
  }
  const late = now.getTime() - Date.parse(e.at) > LATE_MS;
  await ensureDefaultRules(a, userId);
  const { data: rules } = await a.from("automation_rules").select("*").eq("user_id", userId).eq("enabled", true);
  const matching = (rules ?? []).filter((r) => matchesTrigger(r.trigger, e)) as (Rule & { id: string })[];
  if (!matching.length) return { mode: p.mode, ran: 0 };

  const [f, hub] = await Promise.all([facts(a, p, now), hubFor(a, userId)]);
  let ran = 0;
  for (const rule of matching) {
    const record = (outcome: "done" | "skipped" | "failed", reason?: string, details: Record<string, unknown> = {}) =>
      a.from("automation_runs").insert({ user_id: userId, rule_id: rule.id, rule_name: rule.name, trigger_event: e.type, outcome, reason: reason ?? null, details: e.type === "schedule" ? { ...details, at: e.time } : details });
    // A scheduled rule runs once per scheduled moment, however many ticks see it.
    if (e.type === "schedule" && rule.last_run_at && Date.parse(rule.last_run_at) >= Date.parse(e.at)) continue;
    if (late) { await record("skipped", "event arrived late, history updated silently"); continue; }
    const cond = conditionsHold(rule.conditions ?? [], f);
    if (!cond.ok) { await record("skipped", cond.failed); continue; }
    const speaks = rule.actions.some((x: Action) => x.type === "announce");
    const quietHours = hub && speaks ? { start: String(hub.quiet_start).slice(0, 5), end: String(hub.quiet_end).slice(0, 5) } : p.quiet;
    const since = new Date(now.getTime() - 3_600_000).toISOString();
    const { count: sentLastHour } = hub ? await a.from("announcements").select("id", { count: "exact", head: true }).eq("hub_id", hub.id).eq("status", "sent").gte("sent_at", since) : { count: 0 };
    const g = gate({
      paused: speaks && (p.announcementsPaused || !!hub?.announcements_paused),
      quiet: !!quietHours && timeBetween(f.localTime, quietHours.start, quietHours.end),
      lastRunAt: rule.last_run_at ?? null,
      cooldownMinutes: rule.cooldown_minutes,
      sentLastHour: sentLastHour ?? 0,
      now: now.toISOString(),
      priority: rule.priority,
    });
    if (!g.ok) { await record("skipped", g.reason); continue; }
    if (speaks && hub?.alexa_provider === "voicemonkey" && rule.priority !== "high") {
      // Voice Monkey's free plan allows 200 announcements a month: keep to 6 a day so it lasts.
      const dayStart = new Date(now.getTime() - 24 * 3_600_000).toISOString();
      const { count: today } = await a.from("announcements").select("id", { count: "exact", head: true }).eq("hub_id", hub.id).in("status", ["sent", "sending", "queued"]).gte("created_at", dayStart);
      if ((today ?? 0) >= 6) { await record("skipped", "daily Alexa limit reached (Voice Monkey free plan)"); continue; }
    }

    const done: string[] = [];
    try {
      for (const act of rule.actions as Action[]) {
        if (act.type === "log_water") {
          await a.from("water_logs").insert({ user_id: userId, amount_ml: act.ml, log_date: localDate(now, p.tz) });
          done.push(`logged ${act.ml} ml water`);
          continue;
        }
        const extra = act.purpose === "custom" ? { text: act.text ?? "" } : await extraFor(a, p, e, act.purpose);
        if (act.type === "notify") {
          const { text } = act.text ? { text: act.text } : await word(a, { purpose: act.purpose, person: p, event: e, spoken: false, extra });
          await notify(a, userId, "automation", { title: rule.name, body: text, url: "/connected", tag: `auto-${rule.id}` });
          done.push("phone notification");
        } else if (act.type === "announce") {
          if (!hub || hub.alexa_provider === "none") { done.push("no Alexa connected, skipped speaking"); continue; }
          // A camera cannot tell who it saw (no face recognition), so camera greetings use no name.
          const speaker = e.type === "camera.person" && !e.person ? { ...p, name: "" } : p;
          const { text, ai } = act.text ? { text: act.text, ai: false } : await word(a, { purpose: act.purpose, person: speaker, event: e, spoken: true, extra });
          if (!speakerSafe(text).ok) { done.push("message not safe for a shared speaker, not spoken"); continue; }
          const { error } = await a.from("announcements").insert({
            hub_id: hub.id, user_id: userId, text, lang: p.voiceLanguage, priority: rule.priority, source: rule.name.slice(0, 60), ai_generated: ai,
            // Camera moments are household-wide: one arrival (same moment) is greeted once even if both of you
            // have the rule. Repeats while someone stays in the room are stopped earlier, by isArrival().
            dedupe_key: e.type === "camera.person" ? `cam:${act.purpose}:${e.zone ?? ""}:${e.at.slice(0, 16)}` : dedupeKey(rule.id, e), expires_at: new Date(now.getTime() + 10 * 60_000).toISOString(),
          });
          done.push(error && /duplicate/i.test(error.message) ? "already announced" : error ? `announce failed: ${error.message}` : "queued for Alexa");
        }
      }
      await a.from("automation_rules").update({ last_run_at: now.toISOString() }).eq("id", rule.id);
      await record("done", undefined, { actions: done });
      ran++;
    } catch (err) {
      await record("failed", err instanceof Error ? err.message.slice(0, 280) : "error", { actions: done });
    }
  }
  if (ran && matching.some((r) => r.actions.some((x: Action) => x.type === "announce"))) await speakNowIfCloud(a, hub);
  return { mode: p.mode, ran };
}

// ---------- Visits from geofence transitions ----------
export async function applyTransition(a: Admin, userId: string, t: { place_id: string; kind: "enter" | "exit" | "dwell"; occurred_at: string; device_id?: string; accuracy_m?: number }) {
  const { data: place } = await a.from("places").select("id, name, kind, active").eq("id", t.place_id).eq("user_id", userId).maybeSingle();
  if (!place || !place.active) return { ignored: "unknown or inactive place" };
  // Ignore an identical transition within two minutes (phones sometimes repeat them).
  const { data: recent } = await a.from("location_events").select("id").eq("user_id", userId).eq("place_id", t.place_id).eq("kind", t.kind)
    .gte("occurred_at", new Date(Date.parse(t.occurred_at) - 120_000).toISOString()).lte("occurred_at", new Date(Date.parse(t.occurred_at) + 120_000).toISOString()).limit(1);
  if (recent?.length) return { ignored: "duplicate" };
  await a.from("location_events").insert({ user_id: userId, place_id: t.place_id, kind: t.kind, occurred_at: t.occurred_at, device_id: t.device_id ?? null, accuracy_m: t.accuracy_m ?? null });

  const { data: open } = await a.from("place_visits").select("*").eq("user_id", userId).eq("place_id", t.place_id).is("departed_at", null).maybeSingle();
  if (t.kind === "enter" || t.kind === "dwell") {
    if (open) return { visit: open.id, note: "already inside" };
    const { data: v } = await a.from("place_visits").insert({ user_id: userId, place_id: t.place_id, arrived_at: t.occurred_at, source: "geofence" }).select("id").single();
    const r = await handleEvent(a, userId, { type: "place.arrive", at: t.occurred_at, placeId: place.id, placeKind: place.kind, placeName: place.name });
    return { visit: v?.id, ...r };
  }
  if (!open) return { note: "exit without a recorded arrival" };
  if (Date.parse(t.occurred_at) < Date.parse(open.arrived_at)) return { ignored: "exit before arrival" };
  await a.from("place_visits").update({ departed_at: t.occurred_at }).eq("id", open.id);
  const minutes = (Date.parse(t.occurred_at) - Date.parse(open.arrived_at)) / 60_000;
  const r = await handleEvent(a, userId, { type: "place.leave", at: t.occurred_at, placeId: place.id, placeKind: place.kind, placeName: place.name, minutes });
  return { visit: open.id, minutes: Math.round(minutes), ...r };
}

// ---------- Every minute from agent-tick ----------
export async function contextTick(a: Admin, now = new Date()): Promise<Record<string, number>> {
  const out = { schedule: 0, still: 0, autoclosed: 0, expired: 0 };
  // Scheduled rules: fire once in the 5-minute window that contains their time.
  const { data: sched } = await a.from("automation_rules").select("user_id, trigger").eq("enabled", true).eq("trigger->>event", "schedule");
  const users = [...new Set((sched ?? []).map((r) => r.user_id))];
  for (const uid of users) {
    const { data: prof } = await a.from("profiles").select("timezone").eq("id", uid).maybeSingle();
    const tz = prof?.timezone ?? "Asia/Kolkata";
    const times = new Set((sched ?? []).filter((r) => r.user_id === uid).map((r) => r.trigger.at as string));
    for (const at of times) {
      const t = localTime(now, tz);
      const nowMin = Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
      const atMin = Number(at.slice(0, 2)) * 60 + Number(at.slice(3, 5));
      if (nowMin >= atMin && nowMin - atMin < 5) {
        // The event time is the scheduled moment itself (not "now"), so the 1-minute tick finds the
        // same event up to 5 times and handleEvent runs each rule only once for it.
        const scheduled = zonedToUtc(localDate(now, tz), at, tz).toISOString();
        const { count: handled } = await a.from("automation_runs").select("id", { count: "exact", head: true })
          .eq("user_id", uid).eq("trigger_event", "schedule").gte("created_at", scheduled).contains("details", { at });
        if (handled) continue;
        await handleEvent(a, uid, { type: "schedule", at: scheduled, time: at }, now);
        out.schedule++;
      }
    }
  }
  // Still for an hour or more in Office Mode → movement break (cooldown stops repeats).
  const hourAgo = new Date(now.getTime() - 60 * 60_000).toISOString();
  const { data: still } = await a.from("user_context").select("user_id, still_since").eq("mode", "office").lte("still_since", hourAgo);
  for (const s of still ?? []) {
    await handleEvent(a, s.user_id, { type: "still.long", at: now.toISOString(), minutes: (now.getTime() - Date.parse(s.still_since)) / 60_000 }, now);
    out.still++;
  }
  // A visit still open after 16 hours almost certainly missed its exit: close it and flag for review.
  const { data: stale } = await a.from("place_visits").select("id, arrived_at").is("departed_at", null).lt("arrived_at", new Date(now.getTime() - 16 * 3_600_000).toISOString());
  for (const v of stale ?? []) {
    await a.from("place_visits").update({ departed_at: new Date(Date.parse(v.arrived_at) + 16 * 3_600_000).toISOString(), note: "Closed automatically: no exit was received. Please check." }).eq("id", v.id);
    out.autoclosed++;
  }
  const { count } = await a.from("announcements").update({ status: "expired", reason: "hub did not collect it in time" }, { count: "exact" })
    .eq("status", "queued").lt("expires_at", now.toISOString());
  out.expired = count ?? 0;
  return out;
}
