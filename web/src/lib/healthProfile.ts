// Saving the health profile: conditions and medicines, with their reminders kept in step.
import { supabase } from "./supabase.ts";
import { todayLocal } from "./format.ts";
import { parseTimes } from "../components/HealthProfileFields.tsx";
import type { MedDraft } from "../components/HealthProfileFields.tsx";

export interface ConditionRow { id: string; name: string; status: string; provenance: string }
export interface MedicationRow { id: string; name: string; dose: string | null; frequency: string | null; times: string[]; active: boolean; provenance: string }

const must = <T,>(r: { error: { message: string } | null; data?: T | null }) => {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
};

/** What to change so the saved conditions match the chosen names. Pure, for testing. */
export function conditionChanges(saved: ConditionRow[], chosen: string[]) {
  const key = (s: string) => s.trim().toLowerCase();
  const open = saved.filter((c) => c.status !== "resolved");
  const want = new Set(chosen.map(key));
  return {
    add: chosen.filter((c) => !open.some((o) => key(o.name) === key(c))),
    // Your own entries are deleted; ones read from a report are kept as history, marked resolved.
    remove: open.filter((o) => !want.has(key(o.name)) && o.provenance === "self_reported").map((o) => o.id),
    resolve: open.filter((o) => !want.has(key(o.name)) && o.provenance !== "self_reported").map((o) => o.id),
  };
}

export async function saveConditions(uid: string, saved: ConditionRow[], chosen: string[]): Promise<void> {
  const c = conditionChanges(saved, chosen);
  if (c.add.length) must(await supabase.from("health_conditions").insert(c.add.map((name) => ({ user_id: uid, name, provenance: "self_reported" }))));
  if (c.remove.length) must(await supabase.from("health_conditions").delete().in("id", c.remove));
  if (c.resolve.length) must(await supabase.from("health_conditions").update({ status: "resolved" }).in("id", c.resolve));
}

const reminderBody = (m: MedDraft) => (m.dose.trim() ? `Take ${m.dose.trim()} as prescribed.` : "Take as prescribed.");

/**
 * Saves medicines: new ones are added with a reminder at their times; edited ones update their reminder;
 * removed ones are marked no longer taken (kept for your history) and their reminders switched off.
 */
export async function saveMedications(uid: string, saved: MedicationRow[], drafts: MedDraft[]): Promise<void> {
  const keep = drafts.filter((d) => d.name.trim());
  for (const d of keep) {
    const times = parseTimes(d.times);
    const fields = { name: d.name.trim().slice(0, 120), dose: d.dose.trim().slice(0, 80) || null, frequency: d.frequency.trim().slice(0, 120) || null, times };
    if (!d.id) {
      const med = must<{ id: string }>(await supabase.from("medications").insert({ user_id: uid, ...fields }).select("id").single());
      if (times.length) {
        must(await supabase.from("reminders").insert({ user_id: uid, kind: "medication", title: `Medicine: ${fields.name}`.slice(0, 80), body: reminderBody(d), schedule: { times }, medication_id: med.id }));
      }
      continue;
    }
    const before = saved.find((s) => s.id === d.id);
    if (before && before.name === fields.name && (before.dose ?? null) === fields.dose && (before.frequency ?? null) === fields.frequency && before.times.join() === times.join()) continue;
    must(await supabase.from("medications").update(fields).eq("id", d.id));
    const existing = must<{ id: string }[]>(await supabase.from("reminders").select("id").eq("medication_id", d.id));
    if (existing.length) {
      must(await supabase.from("reminders").update({ title: `Medicine: ${fields.name}`.slice(0, 80), body: reminderBody(d), schedule: { times }, enabled: times.length > 0 }).eq("medication_id", d.id));
    } else if (times.length) {
      must(await supabase.from("reminders").insert({ user_id: uid, kind: "medication", title: `Medicine: ${fields.name}`.slice(0, 80), body: reminderBody(d), schedule: { times }, medication_id: d.id }));
    }
  }
  const stopped = saved.filter((s) => s.active && !keep.some((d) => d.id === s.id)).map((s) => s.id);
  if (stopped.length) {
    must(await supabase.from("medications").update({ active: false, end_date: todayLocal() }).in("id", stopped));
    must(await supabase.from("reminders").update({ enabled: false }).in("medication_id", stopped));
  }
}

export const medDraft = (m: MedicationRow): MedDraft => ({ id: m.id, name: m.name, dose: m.dose ?? "", frequency: m.frequency ?? "", times: (m.times ?? []).map((t) => t.slice(0, 5)).join(", ") });
