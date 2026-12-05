import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BellRing, Plus, Send, Trash2 } from "../components/icons.tsx";
import { useReminders, useSettings, useUserId } from "../lib/hooks.ts";
import { supabase } from "../lib/supabase.ts";
import { callFunction } from "../lib/api.ts";
import { currentPushPermission, PUSH_HELP, pushBlocker, turnOnNotifications } from "../lib/push.ts";
import type { Reminder } from "../lib/types.ts";
import { reminderCanSpeak, reminderSpoken } from "@core/briefing.ts";
import { Alert, Button, Card, Field, Sheet, Switch, useToast } from "../components/ui.tsx";
import { PageHeader } from "../components/brand.tsx";

const KIND_LABEL: Record<string, string> = {
  briefing: "Morning briefing", meal: "Meals", water: "Water", walk: "Walks", medication: "Medicines", sleep: "Sleep", weigh_in: "Weigh-ins",
  checkup: "Check-ups", grocery: "Groceries", meal_prep: "Meal prep", food_log: "Food log", workout: "Workouts", custom: "Other",
};
const SMART: Record<string, string> = {
  briefing: "Today's planned meals and reminders, in one notification.",
  grocery: "Lists what tomorrow's plan still needs; skipped when there's nothing to buy.",
  workout: "Skipped if you've already logged a workout today.",
  water: "Sent only when you're behind your water pace.",
  walk: "Sent only when your steps are behind for the time of day.",
  meal: "Skipped if you've already logged that meal; shows your planned dish.",
  weigh_in: "Skipped if you've weighed in today.",
  food_log: "Skipped if you've logged three or more items today.",
  medication: "Always sent on time, even in quiet hours.",
};
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function Reminders() {
  const uid = useUserId();
  const qc = useQueryClient();
  const toast = useToast();
  const reminders = useReminders();
  const settings = useSettings();
  const [edit, setEdit] = useState<Reminder | null>(null);
  const [times, setTimes] = useState("");
  const [days, setDays] = useState<number[]>([]);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState("custom");
  const [date, setDate] = useState("");
  const [perm, setPerm] = useState(currentPushPermission);
  const blocker = pushBlocker();
  const [enabling, setEnabling] = useState(false);
  async function turnOn() {
    if (enabling) return;
    setEnabling(true);
    const r = await turnOnNotifications(uid);
    setEnabling(false);
    setPerm(currentPushPermission());
    toast(r.message);
    void qc.invalidateQueries({ queryKey: ["consents"] });
  }

  const refresh = () => qc.invalidateQueries({ queryKey: ["reminders"] });
  const [testing, setTesting] = useState(false);
  const [toggling, setToggling] = useState<string | null>(null);
  async function sendTest() {
    setTesting(true);
    try {
      const r = await callFunction<{ devices: number; sent: number; push_configured: boolean; withdrawn?: boolean }>("account", { action: "test_push" });
      toast(r.withdrawn ? "Notifications are turned off in Settings → Privacy & Consent. The test is in your inbox."
        : !r.push_configured ? "Phone notifications aren't set up on the server yet. The test is in your inbox."
        : r.sent ? `Sent to ${r.sent} ${r.sent === 1 ? "device" : "devices"}. It should arrive in a few seconds.`
        : r.devices ? "Couldn't reach this device. Turn notifications off and on again." : "No device has notifications turned on yet.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't send the test.");
    } finally {
      setTesting(false);
    }
  }

  async function toggle(r: Reminder, enabled: boolean) {
    if (toggling) return;
    setToggling(r.id);
    const { error } = await supabase.from("reminders").update({ enabled }).eq("id", r.id);
    if (error) toast(`Couldn't save: ${error.message}`);
    else toast(`${r.title}: ${enabled ? "on" : "off"}.`);
    await refresh();
    setToggling(null);
  }

  function open(r: Reminder | null) {
    setEdit(r ?? ({ id: "", kind: "custom", title: "", body: null, meal_slot: null, schedule: { times: ["09:00"] }, enabled: true, next_fire_at: null, medication_id: null }));
    setTimes((r?.schedule.times ?? ["09:00"]).join(", "));
    setDays(r?.schedule.days ?? []);
    setTitle(r?.title ?? "");
    setKind(r?.kind ?? "custom");
    setDate(r?.schedule.date ?? "");
  }

  async function save() {
    if (!edit) return;
    const list = times.split(",").map((t) => t.trim()).filter((t) => /^\d{1,2}:\d{2}$/.test(t)).map((t) => t.padStart(5, "0"));
    if (!list.length) return toast("Add at least one time, like 08:30.");
    if (!title.trim()) return toast("Give the reminder a name.");
    const schedule = { times: list, ...(days.length ? { days } : {}), ...(date ? { date } : {}) };
    const announce = edit.announce ?? null;
    const res = edit?.id
      ? await supabase.from("reminders").update({ title: title.trim(), schedule, enabled: edit.enabled, announce }).eq("id", edit.id)
      : await supabase.from("reminders").insert({ user_id: uid, kind, title: title.trim(), schedule, enabled: edit.enabled, announce });
    if (res.error) return toast(res.error.message);
    setEdit(null);
    void refresh();
    toast("Reminder saved.");
  }

  async function remove(r: Reminder) {
    await supabase.from("reminders").delete().eq("id", r.id);
    setEdit(null);
    void refresh();
  }

  async function quiet(field: "quiet_start" | "quiet_end", v: string) {
    await supabase.from("user_settings").update({ [field]: v || null }).eq("user_id", uid);
    void qc.invalidateQueries({ queryKey: ["settings"] });
  }

  const groups = Object.keys(KIND_LABEL).filter((k) => reminders.data?.some((r) => r.kind === k));

  return (
    <div className="stack stack-lg">
      <PageHeader eyebrow="Rhythm" title="Reminders" sub="Quiet hours are always respected." actions={<Button size="sm" onClick={() => open(null)}><Plus size={16} aria-hidden /> Add</Button>} />

      {perm !== "granted" && (
        <Alert tone="warn" title="Notifications are off on this device">
          <div className="stack">
            <span>Reminders still appear in your notifications inbox in the app.</span>
            {blocker ? <span className="small muted">{PUSH_HELP[blocker]}</span>
              : <Button size="sm" variant="secondary" onClick={turnOn} disabled={enabling}><BellRing size={16} aria-hidden /> {enabling ? "Turning on…" : "Turn on"}</Button>}
          </div>
        </Alert>
      )}

      {perm === "granted" && (
        <Card title="Notifications on this device">
          <div className="row">
            <span className="small muted grow">Check that reminders reach this phone or browser.</span>
            <Button size="sm" variant="secondary" onClick={sendTest} disabled={testing}><Send size={16} aria-hidden /> {testing ? "Sending…" : "Send test notification"}</Button>
          </div>
        </Card>
      )}

      {groups.map((k) => (
        <Card key={k} title={KIND_LABEL[k]}>
          {SMART[k] && <p className="xs muted" style={{ marginBottom: 6 }}>{SMART[k]}</p>}
          <div className="list">
            {reminders.data!.filter((r) => r.kind === k).map((r) => (
              <div key={r.id} className="list-item">
                <button className="grow" style={{ background: "none", border: 0, textAlign: "left", cursor: "pointer", padding: 0 }} onClick={() => open(r)}>
                  <span className="title">{r.title}</span><br />
                  <span className="small muted tnum">{r.schedule.times.join(", ")}{r.schedule.days?.length ? ` · ${r.schedule.days.map((d) => DAYS[d]).join(" ")}` : ""}{r.schedule.date ? ` · ${r.schedule.date}` : ""}</span>
                </button>
                <label className="switch" style={{ padding: 7, margin: -7, boxSizing: "content-box" }}><input type="checkbox" role="switch" aria-label={`${r.title} on`} checked={r.enabled} disabled={toggling === r.id} aria-busy={toggling === r.id || undefined} onChange={(e) => void toggle(r, e.target.checked)} /></label>
              </div>
            ))}
          </div>
        </Card>
      ))}

      {settings.data && (
        <Card title="Quiet hours">
          <p className="small muted">No reminders during these hours, except medicines.</p>
          <div className="grid-2">
            <Field label="From">{(id) => <input id={id} className="input" type="time" defaultValue={settings.data.quiet_start?.slice(0, 5) ?? ""} onBlur={(e) => quiet("quiet_start", e.target.value)} />}</Field>
            <Field label="Until">{(id) => <input id={id} className="input" type="time" defaultValue={settings.data.quiet_end?.slice(0, 5) ?? ""} onBlur={(e) => quiet("quiet_end", e.target.value)} />}</Field>
          </div>
        </Card>
      )}

      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? "Edit reminder" : "New reminder"}>
        {edit && (
          <div className="stack">
            {!edit.id && (
              <Field label="Type">{(id) => (
                <select id={id} className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
                  {["custom", "checkup", "medication", "water", "walk", "workout", "meal_prep", "grocery", "briefing"].map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                </select>
              )}</Field>
            )}
            <Field label="Name">{(id) => <input id={id} className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Thyroid check-up" />}</Field>
            <Field label="Times" hint="24-hour, separated by commas, e.g. 07:00, 21:00">{(id) => <input id={id} className="input" value={times} onChange={(e) => setTimes(e.target.value)} />}</Field>
            {(kind === "checkup" || edit.schedule.date) ? (
              <Field label="Date (one-off)">{(id) => <input id={id} className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
            ) : (
              <div className="field"><span className="label">Days</span>
                <div className="row">{DAYS.map((d, i) => <button key={d} type="button" className="pill" aria-pressed={days.includes(i)} onClick={() => setDays((x) => (x.includes(i) ? x.filter((y) => y !== i) : [...x, i]))}>{d}</button>)}</div>
                <span className="hint">None selected = every day.</span>
              </div>
            )}
            {edit.kind === "medication" && <Alert tone="info">Medicine reminders follow your prescription. Change the schedule only as your doctor advised.</Alert>}
            <Switch checked={edit.enabled} onChange={(v) => setEdit({ ...edit, enabled: v })} label="Enabled" />
            {reminderCanSpeak(edit.id ? edit.kind : kind, edit.medication_id) && (
              <Switch checked={reminderSpoken({ ...edit, kind: edit.id ? edit.kind : kind })} onChange={(v) => setEdit({ ...edit, announce: v })}
                label="Say it in the Alexa morning update" description="Read out on the shared Echo with the day's meals. Medicines, weigh-ins, sleep and check-ups are never read out." />
            )}
            <Button block onClick={save}>Save</Button>
            {edit.id && <Button block variant="danger" onClick={() => remove(edit)}><Trash2 size={16} aria-hidden /> Delete</Button>}
          </div>
        )}
      </Sheet>
    </div>
  );
}
