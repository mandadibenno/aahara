import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, Zap } from "lucide-react";
import { validateRule } from "@core/automation.ts";
import type { Action, Condition, EventType, Purpose, Rule } from "@core/automation.ts";
import { supabase } from "../../lib/supabase.ts";
import { useUserId } from "../../lib/hooks.ts";
import { relativeTime } from "../../lib/format.ts";
import { contextCall, useRules, useRuns } from "../../lib/connected.ts";
import type { RuleRow } from "../../lib/connected.ts";
import { Alert, Button, Card, Field, Segmented, Sheet, Switch, useToast } from "../../components/ui.tsx";

const EVENTS: { value: EventType; label: string }[] = [
  { value: "place.arrive", label: "I arrive at" }, { value: "place.leave", label: "I leave" },
  { value: "camera.person", label: "Someone is seen in" }, { value: "schedule", label: "It's a set time" }, { value: "still.long", label: "I've been still for an hour" },
];
const PLACE_KINDS = ["home", "office", "gym", "supermarket", "custom"] as const;
const ZONES = ["living_room", "kitchen", "dining", "entrance", "workout_area"];
const PURPOSES: { value: Purpose; label: string }[] = [
  { value: "welcome_home", label: "Welcome home" }, { value: "morning_greeting", label: "Morning greeting" }, { value: "evening_walk", label: "Evening walk reminder" },
  { value: "hydration", label: "Water reminder" }, { value: "movement_break", label: "Movement break" }, { value: "dinner_ready", label: "Dinner plan" },
  { value: "gym_start", label: "Workout suggestion" }, { value: "gym_end", label: "Recovery meal" }, { value: "office_end", label: "Evening suggestions" }, { value: "custom", label: "My own words" },
];

export function describe(r: Rule): { when: string; ifs: string; then: string } {
  const t = r.trigger;
  const when = t.event === "schedule" ? `At ${t.at}` : t.event === "camera.person" ? `Someone in ${(t.zone ?? "any area").replace(/_/g, " ")}` : t.event === "still.long" ? "Still for an hour" : `${t.event === "place.arrive" ? "Arrive at" : "Leave"} ${t.place_kind ?? "a place"}`;
  const ifs = (r.conditions ?? []).map((c) => c.type === "time_between" ? `${c.from}–${c.to}` : c.type === "mode_is" ? `in ${c.mode} mode` : c.type === "partner_home" ? (c.value ? "partner home" : "partner out") : c.type === "steps_below" ? `steps < ${c.value}` : c.type === "water_below_pct" ? `water < ${c.value}%` : "on chosen days").join(", ");
  const then = r.actions.map((a) => a.type === "log_water" ? `log ${a.ml} ml` : `${a.type === "announce" ? "Alexa" : "Phone"}: ${a.purpose === "custom" ? `"${a.text}"` : PURPOSES.find((p) => p.value === a.purpose)?.label.toLowerCase()}`).join(" · ");
  return { when, ifs, then };
}

export function RulesTab() {
  const qc = useQueryClient();
  const rules = useRules();
  const runs = useRuns();
  const [edit, setEdit] = useState<RuleRow | "new" | null>(null);
  useEffect(() => { if (rules.data && rules.data.length === 0) void contextCall("seed_rules").then(() => qc.invalidateQueries({ queryKey: ["rules"] })); }, [rules.data, qc]);

  return (
    <div className="stack stack-lg">
      <div className="row between"><h2>Automations</h2><Button size="sm" onClick={() => setEdit("new")}><Plus size={16} aria-hidden /> New</Button></div>
      <div className="stack">
        {(rules.data ?? []).map((r) => {
          const d = describe(r);
          return (
            <Card key={r.id} className="rule">
              <div className="row nowrap" style={{ alignItems: "flex-start", gap: "var(--s-3)" }}>
                <button type="button" className="grow plain" onClick={() => setEdit(r)}>
                  <span className="bold" style={{ display: "block" }}>{r.name}</span>
                  <span className="rule-line"><b>When</b> {d.when}</span>
                  {d.ifs && <span className="rule-line"><b>If</b> {d.ifs}</span>}
                  <span className="rule-line"><b>Then</b> {d.then}</span>
                </button>
                <span className="switch"><input type="checkbox" role="switch" aria-label={`${r.name} on`} checked={r.enabled}
                  onChange={async (e) => { await supabase.from("automation_rules").update({ enabled: e.target.checked }).eq("id", r.id); void qc.invalidateQueries({ queryKey: ["rules"] }); }} /></span>
              </div>
            </Card>
          );
        })}
      </div>

      <Card title="History">
        {runs.data?.length ? (
          <div className="list">
            {runs.data.slice(0, 30).map((x) => (
              <div key={x.id} className="list-item" style={{ alignItems: "flex-start" }}>
                <span className="tile-icon" style={{ ["--c" as string]: x.outcome === "done" ? "var(--good)" : x.outcome === "failed" ? "var(--bad)" : "var(--faint)" }}><Zap size={16} aria-hidden /></span>
                <div className="grow">
                  <div className="small bold">{x.rule_name}</div>
                  <div className="xs muted">{x.outcome === "done" ? (x.details.actions ?? []).join(", ") : x.reason}</div>
                </div>
                <span className="xs muted" style={{ whiteSpace: "nowrap" }}>{relativeTime(x.created_at)}</span>
              </div>
            ))}
          </div>
        ) : <p className="small muted">Rules run when you arrive or leave places, when cameras notice someone, or at set times.</p>}
      </Card>

      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit === "new" ? "New automation" : "Edit automation"}>
        {edit && <RuleEditor rule={edit === "new" ? null : edit} onDone={() => { setEdit(null); void qc.invalidateQueries({ queryKey: ["rules"] }); }} />}
      </Sheet>
    </div>
  );
}

function RuleEditor({ rule, onDone }: { rule: RuleRow | null; onDone: () => void }) {
  const uid = useUserId();
  const toast = useToast();
  const [r, setR] = useState<Rule>(rule ?? { name: "", enabled: true, trigger: { event: "place.arrive", place_kind: "home" }, conditions: [], actions: [{ type: "announce", purpose: "welcome_home" }], priority: "normal", cooldown_minutes: 120 });
  const [error, setError] = useState<string | null>(null);
  const setCond = (i: number, c: Condition | null) => setR({ ...r, conditions: c ? r.conditions.map((x, j) => (j === i ? c : x)) : r.conditions.filter((_, j) => j !== i) });
  const setAct = (i: number, a: Action | null) => setR({ ...r, actions: a ? r.actions.map((x, j) => (j === i ? a : x)) : r.actions.filter((_, j) => j !== i) });

  async function save() {
    const v = validateRule(r);
    if (!v.ok) return setError(v.error);
    const row = { name: v.rule.name, enabled: v.rule.enabled, trigger: v.rule.trigger, conditions: v.rule.conditions, actions: v.rule.actions, priority: v.rule.priority, cooldown_minutes: v.rule.cooldown_minutes };
    const { error: e } = rule ? await supabase.from("automation_rules").update(row).eq("id", rule.id) : await supabase.from("automation_rules").insert({ ...row, user_id: uid });
    if (e) return setError(e.message);
    onDone();
  }
  async function remove() {
    if (!rule || !confirm(`Delete "${rule.name}"?`)) return;
    await supabase.from("automation_rules").delete().eq("id", rule.id);
    toast("Deleted.");
    onDone();
  }

  return (
    <div className="stack stack-lg">
      <Field label="Name">{(id) => <input id={id} className="input" maxLength={60} value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} placeholder="e.g. Chai time" />}</Field>

      <fieldset className="rule-block"><legend>When</legend>
        <select className="input" aria-label="Trigger" value={r.trigger.event} onChange={(e) => setR({ ...r, trigger: { event: e.target.value as EventType, ...(e.target.value.startsWith("place") ? { place_kind: "home" } : e.target.value === "schedule" ? { at: "18:00" } : e.target.value === "camera.person" ? { zone: "living_room" } : {}) } })}>
          {EVENTS.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
        </select>
        {r.trigger.event.startsWith("place") && (
          <select className="input" aria-label="Place" value={r.trigger.place_kind} onChange={(e) => setR({ ...r, trigger: { ...r.trigger, place_kind: e.target.value as typeof PLACE_KINDS[number] } })}>
            {PLACE_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        )}
        {r.trigger.event === "camera.person" && (
          <select className="input" aria-label="Area" value={r.trigger.zone} onChange={(e) => setR({ ...r, trigger: { ...r.trigger, zone: e.target.value } })}>
            {ZONES.map((z) => <option key={z} value={z}>{z.replace(/_/g, " ")}</option>)}
          </select>
        )}
        {r.trigger.event === "schedule" && <input type="time" className="input" aria-label="Time" value={r.trigger.at ?? ""} onChange={(e) => setR({ ...r, trigger: { ...r.trigger, at: e.target.value } })} />}
      </fieldset>

      <fieldset className="rule-block"><legend>If <span className="faint">(optional)</span></legend>
        {r.conditions.map((c, i) => (
          <div key={i} className="row nowrap">
            {c.type === "time_between" && <><input type="time" className="input" aria-label="From" value={c.from} onChange={(e) => setCond(i, { ...c, from: e.target.value })} /><span className="muted">to</span><input type="time" className="input" aria-label="To" value={c.to} onChange={(e) => setCond(i, { ...c, to: e.target.value })} /></>}
            {c.type === "partner_home" && <select className="input" aria-label="Partner" value={String(c.value)} onChange={(e) => setCond(i, { ...c, value: e.target.value === "true" })}><option value="true">Partner is home</option><option value="false">Partner is out</option></select>}
            {c.type === "mode_is" && <select className="input" aria-label="Mode" value={c.mode} onChange={(e) => setCond(i, { ...c, mode: e.target.value as typeof c.mode })}>{["home", "office", "gym", "away"].map((m) => <option key={m} value={m}>In {m} mode</option>)}</select>}
            {c.type === "steps_below" && <><span className="small muted">Steps below</span><input type="number" className="input" aria-label="Steps" value={c.value} onChange={(e) => setCond(i, { ...c, value: Number(e.target.value) })} /></>}
            {c.type === "water_below_pct" && <><span className="small muted">Water below %</span><input type="number" className="input" aria-label="Water percent" value={c.value} onChange={(e) => setCond(i, { ...c, value: Number(e.target.value) })} /></>}
            <button type="button" className="icon-btn" aria-label="Remove condition" onClick={() => setCond(i, null)}><Trash2 size={16} aria-hidden /></button>
          </div>
        ))}
        {r.conditions.length < 6 && (
          <select className="input" aria-label="Add condition" value="" onChange={(e) => {
            const t = e.target.value;
            const c: Condition | null = t === "time" ? { type: "time_between", from: "06:00", to: "22:00" } : t === "partner" ? { type: "partner_home", value: true } : t === "mode" ? { type: "mode_is", mode: "home" } : t === "steps" ? { type: "steps_below", value: 8000 } : t === "water" ? { type: "water_below_pct", value: 60 } : null;
            if (c) setR({ ...r, conditions: [...r.conditions, c] });
          }}>
            <option value="">+ Add a condition</option><option value="time">Between times</option><option value="partner">Partner home / out</option><option value="mode">Current mode</option><option value="steps">Steps below</option><option value="water">Water below goal</option>
          </select>
        )}
      </fieldset>

      <fieldset className="rule-block"><legend>Then</legend>
        {r.actions.map((a, i) => (
          <div key={i} className="stack" style={{ ["--gap" as string]: "var(--s-2)" }}>
            <div className="row nowrap">
              <select className="input" aria-label="Action" value={a.type} onChange={(e) => setAct(i, e.target.value === "log_water" ? { type: "log_water", ml: 250 } : { type: e.target.value as "announce" | "notify", purpose: a.type === "log_water" ? "hydration" : a.purpose, text: a.type === "log_water" ? undefined : a.text })}>
                <option value="announce">Say on Alexa</option><option value="notify">Notify my phone</option><option value="log_water">Log water</option>
              </select>
              {r.actions.length > 1 && <button type="button" className="icon-btn" aria-label="Remove action" onClick={() => setAct(i, null)}><Trash2 size={16} aria-hidden /></button>}
            </div>
            {a.type !== "log_water" ? (
              <>
                <select className="input" aria-label="Message" value={a.purpose} onChange={(e) => setAct(i, { ...a, purpose: e.target.value as Purpose })}>{PURPOSES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</select>
                {a.purpose === "custom" && <input className="input" maxLength={200} value={a.text ?? ""} placeholder="What should be said?" aria-label="Custom message" onChange={(e) => setAct(i, { ...a, text: e.target.value })} />}
              </>
            ) : <input type="number" className="input" aria-label="Millilitres" value={a.ml} onChange={(e) => setAct(i, { ...a, ml: Number(e.target.value) })} />}
          </div>
        ))}
        {r.actions.length < 4 && <Button size="sm" variant="ghost" onClick={() => setR({ ...r, actions: [...r.actions, { type: "notify", purpose: "hydration" }] })}><Plus size={14} aria-hidden /> Another action</Button>}
      </fieldset>

      <div className="grid-2">
        <div><span className="label small bold" style={{ display: "block", marginBottom: "var(--s-2)" }}>Priority</span>
          <Segmented label="Priority" value={r.priority} onChange={(priority) => setR({ ...r, priority })} options={[{ value: "low", label: "Low" }, { value: "normal", label: "Normal" }, { value: "high", label: "High" }]} /></div>
        <Field label="Repeat at most every (minutes)">{(id) => <input id={id} type="number" className="input" min={0} value={r.cooldown_minutes} onChange={(e) => setR({ ...r, cooldown_minutes: Number(e.target.value) })} />}</Field>
      </div>
      <Switch checked={r.enabled} onChange={(enabled) => setR({ ...r, enabled })} label="On" />
      <p className="xs muted">High priority may speak during quiet hours; nothing speaks while paused. Health details are never said aloud.</p>
      {error && <Alert tone="bad">{error}</Alert>}
      <div className="row">
        <Button className="grow" onClick={save}>Save</Button>
        {rule && <Button variant="danger" onClick={remove}>Delete</Button>}
      </div>
    </div>
  );
}
