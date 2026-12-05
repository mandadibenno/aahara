import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, LogOut, Smartphone, Trash2 } from "../components/icons.tsx";
import { useAiUsage, useConsents, useDevices, useGoal, useMemories, useProfile, useSettings, useUserId } from "../lib/hooks.ts";
import { supabase } from "../lib/supabase.ts";
import { callFunction } from "../lib/api.ts";
import { config } from "../env.ts";
import { currentPushPermission, PUSH_HELP, pushBlocker, turnOffNotifications, turnOnNotifications } from "../lib/push.ts";
import { fmt, relativeTime } from "../lib/format.ts";
import { getTheme, setTheme } from "../lib/theme.ts";
import type { ThemeChoice } from "../lib/theme.ts";
import type { ConsentKind, Profile } from "../lib/types.ts";
import { Alert, Button, Card, Chip, Field, Segmented, Switch, useToast } from "../components/ui.tsx";
import { PageHeader } from "../components/brand.tsx";

const CONSENTS: { kind: ConsentKind; label: string; help: string }[] = [
  { kind: "health_data", label: "Store my health information", help: "Required for the app to work. Turning it off stops new data being stored; delete your account to remove existing data." },
  { kind: "ai_processing", label: "Let AI analyse my data", help: "Meal plans, food photos, report explanations, summaries and the assistant. Each request goes over an encrypted connection to OpenAI or Google Gemini. Your health details (profile, conditions, reports, logs) only go to a service approved for health data. Food descriptions and photos of food, labels and your kitchen may go to Gemini's free tier, where Google may use them to improve its products and human reviewers may see them." },
  { kind: "wearable_sync", label: "Sync wearable data", help: "Lets the Ojas Android app upload your watch data (Galaxy Watch, Pixel Watch, Fitbit) from Health Connect. Turning it off stops uploads at once." },
  { kind: "partner_sharing", label: "Share with my partner", help: "Required before sharing any category. Turning it off stops all sharing immediately." },
  { kind: "notifications", label: "Notifications", help: "Reminders, plan updates and summaries on this phone. Off: they stay in your in-app inbox only." },
  { kind: "location_tracking", label: "Place tracking", help: "Arrivals and departures at your saved places, from the Android app. Private to you." },
  { kind: "voice_assistant", label: "Alexa voice access", help: "Ask Ojas questions on your Echo." },
];

const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

export function SettingsPage() {
  const uid = useUserId();
  const qc = useQueryClient();
  const toast = useToast();
  const loc = useLocation();
  const { data: profile } = useProfile();
  const { data: goal } = useGoal();
  const settings = useSettings();
  const consents = useConsents();
  const usage = useAiUsage();
  const memories = useMemories();
  const devices = useDevices();
  const audit = useQuery({
    queryKey: ["audit", uid],
    enabled: !!uid,
    queryFn: async () => (await supabase.from("audit_log").select("action, entity, created_at").eq("user_id", uid).order("created_at", { ascending: false }).limit(12)).data ?? [],
  });
  const [p, setP] = useState<Partial<Profile> & { allergiesText?: string; likesText?: string; dislikesText?: string }>({});
  const [target, setTarget] = useState("");
  const [pair, setPair] = useState<{ code: string; expires_at: string } | null>(null);
  const [newMemory, setNewMemory] = useState("");
  const [confirmText, setConfirmText] = useState("");
  const [theme, setThemeState] = useState<ThemeChoice>(getTheme());
  const [busy, setBusy] = useState<string | null>(null);
  const [savingConsent, setSavingConsent] = useState<ConsentKind | null>(null);
  const [savingSetting, setSavingSetting] = useState<string | null>(null);
  const [pushPerm, setPushPerm] = useState(currentPushPermission);
  const blocker = pushBlocker();

  const [seededProfile, setSeededProfile] = useState<unknown>(null);
  if (profile && seededProfile !== profile) {
    setSeededProfile(profile);
    setP({ ...profile, allergiesText: profile.allergies.join(", "), likesText: profile.likes.join(", "), dislikesText: profile.dislikes.join(", ") });
  }
  const [seededGoal, setSeededGoal] = useState<unknown>(null);
  if (goal && seededGoal !== goal) {
    setSeededGoal(goal);
    setTarget(String(goal.target_weight_kg));
  }
  useEffect(() => {
    if (loc.hash) document.getElementById(loc.hash.slice(1))?.scrollIntoView({ behavior: "smooth" });
  }, [loc.hash]);

  async function saveProfile() {
    setBusy("profile");
    const { error } = await supabase.from("profiles").update({
      display_name: p.display_name, height_cm: p.height_cm, activity_level: p.activity_level, diet_type: p.diet_type,
      allergies: list(p.allergiesText ?? ""), likes: list(p.likesText ?? ""), dislikes: list(p.dislikesText ?? ""),
      wake_time: p.wake_time, sleep_time: p.sleep_time, work_start: p.work_start || null, work_end: p.work_end || null,
      lunch_at_work: p.lunch_at_work, steps_target: p.steps_target, cooking_notes: p.cooking_notes, budget_notes: p.budget_notes, cuisine_notes: p.cuisine_notes,
    }).eq("id", uid);
    if (!error && goal && Number(target) !== Number(goal.target_weight_kg) && Number(target) > 25) {
      await supabase.from("goals").update({ target_weight_kg: Number(target) }).eq("id", goal.id);
    }
    setBusy(null);
    if (error) return toast(error.message);
    void qc.invalidateQueries({ queryKey: ["profile"] });
    void qc.invalidateQueries({ queryKey: ["goal"] });
    void qc.invalidateQueries({ queryKey: ["targets"] });
    toast("Profile saved.");
  }

  // Settings switch at once (optimistic), save in the background, and go back with a message if saving fails.
  async function updateSettings(patch: Record<string, unknown>, label = "Setting") {
    const key = Object.keys(patch).join(",");
    if (savingSetting === key) return;
    setSavingSetting(key);
    const before = qc.getQueryData(["settings", uid]);
    qc.setQueryData(["settings", uid], (old: object | undefined) => (old ? { ...old, ...patch } : old));
    const { data, error } = await supabase.from("user_settings").update(patch).eq("user_id", uid).select("user_id");
    setSavingSetting(null);
    if (error || !data?.length) {
      qc.setQueryData(["settings", uid], before);
      toast(`Couldn't save. ${error?.message ?? "Please sign in again and retry."}`);
      throw new Error("not saved");
    }
    toast(`${label} saved.`);
    await qc.invalidateQueries({ queryKey: ["settings"] });
  }

  async function setConsent(kind: ConsentKind, granted: boolean) {
    if (savingConsent) return;
    if (!granted && kind === "health_data" && !window.confirm("Without this consent, Ojas can't store new health data. Continue?")) return;
    setSavingConsent(kind);
    const before = qc.getQueryData(["consents", uid]);
    qc.setQueryData(["consents", uid], (old: Record<string, boolean> | undefined) => ({ ...(old ?? {}), [kind]: granted }));
    if (kind === "notifications") {
      // Must ask the phone for permission straight from this tap; also records the consent.
      const r = granted ? await turnOnNotifications(uid) : await turnOffNotifications();
      setSavingConsent(null);
      toast(r.message);
      if (!r.ok) { qc.setQueryData(["consents", uid], before); throw new Error(r.message); }
      setPushPerm(currentPushPermission());
      await qc.invalidateQueries({ queryKey: ["consents"] });
      return;
    }
    const { error } = await supabase.rpc("set_consent", { p_kind: kind, p_granted: granted });
    setSavingConsent(null);
    const label = CONSENTS.find((c) => c.kind === kind)?.label ?? "Consent";
    if (error) {
      qc.setQueryData(["consents", uid], before);
      toast(`Couldn't save "${label}". ${error.message}`);
      throw error;
    }
    toast(`${label}: ${granted ? "on" : "off"}.`);
    await qc.invalidateQueries({ queryKey: ["consents"] });
    void qc.invalidateQueries({ queryKey: ["household"] });
    void qc.invalidateQueries({ queryKey: ["connections"] });
  }

  async function createPairCode() {
    setBusy("pair");
    try {
      if (!consents.data?.wearable_sync) {
        const { error } = await supabase.rpc("set_consent", { p_kind: "wearable_sync", p_granted: true });
        if (error) throw new Error(`Couldn't turn on wearable sync: ${error.message}`);
      }
      setPair(await callFunction<{ code: string; expires_at: string }>("device-link", { action: "create_code" }));
      void qc.invalidateQueries({ queryKey: ["consents"] });
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function revoke(id: string) {
    await callFunction("device-link", { action: "revoke", device_id: id });
    void qc.invalidateQueries({ queryKey: ["devices"] });
    toast("Phone unlinked. It can no longer upload data.");
  }

  async function exportData() {
    setBusy("export");
    try {
      const data = await callFunction<unknown>("account", { action: "export" });
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `aahara-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function deleteAccount() {
    setBusy("delete");
    try {
      await callFunction("account", { action: "delete", confirm: confirmText });
      await supabase.auth.signOut();
    } catch (e) {
      toast((e as Error).message);
      setBusy(null);
    }
  }

  const s = settings.data;
  const budget = Number(s?.ai_monthly_budget_usd ?? 15);

  return (
    <div className="stack stack-lg">
      <PageHeader eyebrow="You" title="Settings" />

      <Card title="Profile" as="section">
        <div className="stack" id="profile">
          <Field label="Name">{(id) => <input id={id} className="input" value={p.display_name ?? ""} onChange={(e) => setP({ ...p, display_name: e.target.value })} />}</Field>
          <div className="grid-2">
            <Field label="Height (cm)">{(id) => <input id={id} className="input" inputMode="decimal" value={p.height_cm ?? ""} onChange={(e) => setP({ ...p, height_cm: Number(e.target.value) })} />}</Field>
            <Field label="Target weight (kg)">{(id) => <input id={id} className="input" inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} />}</Field>
            <Field label="Wake up">{(id) => <input id={id} className="input" type="time" value={p.wake_time?.slice(0, 5) ?? ""} onChange={(e) => setP({ ...p, wake_time: e.target.value })} />}</Field>
            <Field label="Sleep">{(id) => <input id={id} className="input" type="time" value={p.sleep_time?.slice(0, 5) ?? ""} onChange={(e) => setP({ ...p, sleep_time: e.target.value })} />}</Field>
            <Field label="Steps goal">{(id) => <input id={id} className="input" inputMode="numeric" value={p.steps_target ?? ""} onChange={(e) => setP({ ...p, steps_target: Number(e.target.value) })} />}</Field>
            <Field label="Activity">{(id) => (
              <select id={id} className="input" value={p.activity_level ?? "light"} onChange={(e) => setP({ ...p, activity_level: e.target.value as Profile["activity_level"] })}>
                <option value="sedentary">Mostly sitting</option><option value="light">Lightly active</option><option value="moderate">Moderately active</option><option value="active">Very active</option>
              </select>
            )}</Field>
          </div>
          <Field label="Diet">{() => (
            <Segmented label="Diet" value={(p.diet_type ?? "nonveg") as string} onChange={(v) => setP({ ...p, diet_type: v as Profile["diet_type"] })}
              options={[{ value: "nonveg", label: "Non-veg" }, { value: "egg", label: "Egg" }, { value: "veg", label: "Veg" }, { value: "vegan", label: "Vegan" }]} />
          )}</Field>
          <Field label="Allergies">{(id) => <input id={id} className="input" value={p.allergiesText ?? ""} onChange={(e) => setP({ ...p, allergiesText: e.target.value })} />}</Field>
          <Field label="Foods you love">{(id) => <input id={id} className="input" value={p.likesText ?? ""} onChange={(e) => setP({ ...p, likesText: e.target.value })} />}</Field>
          <Field label="Foods you avoid">{(id) => <input id={id} className="input" value={p.dislikesText ?? ""} onChange={(e) => setP({ ...p, dislikesText: e.target.value })} />}</Field>
          <Switch checked={p.lunch_at_work ?? true} onChange={(v) => setP({ ...p, lunch_at_work: v })} label="Lunchbox for work" />
          <Button onClick={saveProfile} loading={busy === "profile"}>Save profile</Button>
        </div>
      </Card>

      {s && (
        <Card title="Agent & AI">
          <div className="stack">
            <Switch checked={s.auto_plan} onChange={(v) => updateSettings({ auto_plan: v }, "Evening plan")} label="Prepare tomorrow's plan every evening" />
            <Field label="Preparation time">{(id) => <input id={id} className="input" type="time" defaultValue={s.plan_prep_time.slice(0, 5)} onChange={(e) => { if (/^\d{2}:\d{2}/.test(e.target.value) && e.target.value !== s.plan_prep_time.slice(0, 5)) void updateSettings({ plan_prep_time: e.target.value }, "Preparation time"); }} />}</Field>
            <Switch checked={s.daily_summary} onChange={(v) => updateSettings({ daily_summary: v }, "Daily summary")} label="Daily summary" />
            <Switch checked={s.weekly_report} onChange={(v) => updateSettings({ weekly_report: v }, "Weekly report")} label="Weekly progress report (Sundays)" />
            <Switch checked={s.gamification ?? true} onChange={(v) => updateSettings({ gamification: v }, "Garden, streaks and badges")} label="Garden, streaks and badges"
              description="Playful extras in Wellness. Turn off for a calmer, simpler app; your habits and breathing stay available." />
            <Field label="Monthly AI budget (USD)" hint="AI features pause when the month's spend reaches this. Everything else keeps working.">
              {(id) => <input id={id} className="input" inputMode="decimal" defaultValue={budget} onBlur={(e) => { const v = Math.max(0, Math.min(500, Number(e.target.value) || 0)); if (v !== budget) void updateSettings({ ai_monthly_budget_usd: v }, "AI budget"); }} />}
            </Field>
            <div className="meter"><span style={{ width: `${Math.min(100, ((usage.data?.total ?? 0) / Math.max(budget, 0.01)) * 100)}%` }} /></div>
            <p className="small muted tnum">This month: ${fmt(usage.data?.total, 2)} of ${fmt(budget, 2)} · {usage.data?.calls ?? 0} AI calls{usage.data && Object.keys(usage.data.byTask).length ? ` (${Object.entries(usage.data.byTask).map(([k, v]) => `${k.replace("_", " ")} $${v.toFixed(2)}`).join(", ")})` : ""}</p>
          </div>
        </Card>
      )}

      <Card title="Privacy & consent">
        <div className="stack" id="privacy">
          {CONSENTS.map((c) => <Switch key={c.kind} checked={consents.data?.[c.kind] === true} onChange={(v) => setConsent(c.kind, v)} label={c.label} description={c.help}
            busy={savingConsent === c.kind} disabled={consents.isLoading || (savingConsent !== null && savingConsent !== c.kind)} />)}
          {consents.data?.notifications === true && pushPerm !== "granted" && (
            <Alert tone="warn" title="Not on for this device yet">
              <div className="stack">
                <span>{blocker ? PUSH_HELP[blocker] : "Allow notifications on this phone or browser to get reminders here."}</span>
                {!blocker && <Button size="sm" variant="secondary" onClick={async () => { const r = await turnOnNotifications(uid); toast(r.message); setPushPerm(currentPushPermission()); }}>Allow on this device</Button>}
              </div>
            </Alert>
          )}
          <details>
            <summary className="small bold" style={{ cursor: "pointer" }}>Recent activity on your account</summary>
            <div className="list small" style={{ marginTop: 8 }}>
              {(audit.data ?? []).map((a, i) => <div key={i} className="list-item"><span className="grow">{a.action.replace("_", " ")} · {a.entity?.replace("_", " ")}</span><span className="muted xs">{relativeTime(a.created_at)}</span></div>)}
            </div>
          </details>
        </div>
      </Card>

      <Card title="What Ojas remembers">
        <div className="stack" id="memory">
          <p className="small muted">The assistant and agent use these to personalise plans. Edit or delete anything.</p>
          <div className="list">
            {(memories.data ?? []).filter((m) => m.active).map((m) => (
              <div key={m.id} className="list-item small">
                <input className="input grow" defaultValue={m.content} aria-label="Memory"
                  onBlur={async (e) => { if (e.target.value.trim() && e.target.value !== m.content) { const { error } = await supabase.from("ai_memories").update({ content: e.target.value.trim(), source: "user" }).eq("id", m.id); toast(error ? `Couldn't update: ${error.message}` : "Updated."); void qc.invalidateQueries({ queryKey: ["memories"] }); } }} />
                <Chip>{m.source === "user" ? "you" : m.source}</Chip>
                <button className="icon-btn" aria-label="Delete memory" onClick={async () => { const { error } = await supabase.from("ai_memories").delete().eq("id", m.id); toast(error ? `Couldn't delete: ${error.message}` : "Deleted."); void qc.invalidateQueries({ queryKey: ["memories"] }); }}><Trash2 size={15} aria-hidden /></button>
              </div>
            ))}
          </div>
          <div className="row nowrap">
            <input className="input" placeholder="Add something to remember, e.g. 'Fasts on Thursdays'" value={newMemory} onChange={(e) => setNewMemory(e.target.value)} aria-label="New memory" />
            <Button variant="secondary" disabled={newMemory.trim().length < 3} onClick={async () => { const { error } = await supabase.from("ai_memories").insert({ user_id: uid, content: newMemory.trim(), kind: "preference", source: "user", confidence: 1 }); if (error) { toast(`Couldn't add: ${error.message}`); return; } setNewMemory(""); toast("Added."); void qc.invalidateQueries({ queryKey: ["memories"] }); }}>Add</Button>
          </div>
        </div>
      </Card>

      <Card title="Devices & watch sync">
        <div className="stack" id="devices">
          <p className="small muted">The <strong>Ojas Android app</strong> includes watch sync: it reads Galaxy Watch, Pixel Watch and Fitbit data from Health Connect and uploads it here. The phone never sees your password. <a href="https://github.com/mandadibenno/aahara/releases/latest" target="_blank" rel="noopener">Download the Android app</a>.</p>
          {/Android/i.test(navigator.userAgent) && <a className="btn secondary sm" href="aahara://sync"><Smartphone size={16} aria-hidden /> Open watch sync</a>}
          {pair ? (
            <Alert tone="good" title={`Pairing code: ${pair.code}`}>
              <div className="stack">
                <span>Enter this in Ojas watch sync within 10 minutes, with the server address below.</span>
                <code className="xs" style={{ overflowWrap: "anywhere" }}>{config.supabaseUrl}</code>
                <a className="btn secondary sm" href={`aahara://pair?server=${encodeURIComponent(config.supabaseUrl)}&code=${encodeURIComponent(pair.code)}`}><Smartphone size={16} aria-hidden /> Pair this phone</a>
              </div>
            </Alert>
          ) : <Button variant="secondary" onClick={createPairCode} loading={busy === "pair"}><Smartphone size={16} aria-hidden /> Pair a phone</Button>}
          <Link to="/me/connections" className="small">Connected apps and sync history</Link>
          <div className="list">
            {(devices.data ?? []).map((d) => (
              <div key={d.id} className="list-item small">
                <span className="grow"><span className="title">{d.label}</span><br /><span className="muted">{d.revoked_at ? "Unlinked" : `Last upload ${relativeTime(d.last_seen_at)}`}{d.app_version ? ` · v${d.app_version}` : ""}</span></span>
                {!d.revoked_at && <Button size="sm" variant="secondary" onClick={() => revoke(d.id)}>Unlink</Button>}
              </div>
            ))}
          </div>
        </div>
      </Card>

      <Card title="Appearance">
        <Segmented label="Theme" value={theme} onChange={(v) => { setTheme(v); setThemeState(v); }} options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
      </Card>

      <Card title="Your data">
        <div className="stack" id="data">
          <Button variant="secondary" onClick={exportData} loading={busy === "export"}><Download size={16} aria-hidden /> Export all my data (JSON)</Button>
          <details>
            <summary className="small bold" style={{ cursor: "pointer", color: "var(--bad)" }}>Delete my account</summary>
            <div className="stack" style={{ marginTop: 10 }}>
              <Alert tone="bad">This permanently deletes your profile, logs, reports and files, and unlinks you from your partner. It can't be undone.</Alert>
              <Field label='Type "DELETE MY DATA" to confirm'>{(id) => <input id={id} className="input" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />}</Field>
              <Button variant="danger" disabled={confirmText !== "DELETE MY DATA"} loading={busy === "delete"} onClick={deleteAccount}><Trash2 size={16} aria-hidden /> Delete everything</Button>
            </div>
          </details>
        </div>
      </Card>

      <Button variant="secondary" onClick={() => supabase.auth.signOut()}><LogOut size={16} aria-hidden /> Sign out</Button>
    </div>
  );
}
