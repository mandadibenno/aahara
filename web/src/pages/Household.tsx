import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, HeartHandshake, LogOut } from "../components/icons.tsx";
import { localDate } from "@core/time.ts";
import { trendSeries } from "@core/weight.ts";
import { useConsents, useHousehold, useProfile, useUserId, useWeights } from "../lib/hooks.ts";
import { supabase } from "../lib/supabase.ts";
import { fmt } from "../lib/format.ts";
import type { ShareScope } from "../lib/types.ts";
import { Alert, Button, Card, Field, Loading, Stat, Switch, useToast } from "../components/ui.tsx";
import { useToday } from "./Today.tsx";
import { PageHeader } from "../components/brand.tsx";

const SCOPES: { scope: ShareScope; label: string; help: string }[] = [
  { scope: "summary", label: "Daily summary & weekly report", help: "The agent's notes about your day and week." },
  { scope: "weight", label: "Weight & goal", help: "Weigh-ins, trend and target." },
  { scope: "nutrition", label: "Food & water", help: "What you logged and your calorie targets." },
  { scope: "activity", label: "Activity", help: "Steps, workouts, active calories." },
  { scope: "sleep", label: "Sleep", help: "Sleep duration and stages." },
  { scope: "heart", label: "Heart & oxygen", help: "Heart rate, HRV, blood oxygen." },
  { scope: "reports", label: "Medical reports", help: "Explanations and lab values (never the original files)." },
];

export function Household() {
  const uid = useUserId();
  const qc = useQueryClient();
  const toast = useToast();
  const today = useToday();
  const { data: profile } = useProfile();
  const household = useHousehold();
  const consents = useConsents();
  const [code, setCode] = useState<string | null>(null);
  const [joinCode, setJoinCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const members = household.data ?? [];
  const partner = members.find((m) => !m.is_me);
  const sharingConsent = consents.data?.partner_sharing === true;
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["household"] }), qc.invalidateQueries({ queryKey: ["consents"] })]);

  async function invite() {
    setBusy(true);
    setError(null);
    const { data, error: err } = await supabase.rpc("create_household_invite");
    setBusy(false);
    if (err) return setError(err.message);
    setCode(data as string);
    refresh();
  }

  async function join() {
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.rpc("accept_household_invite", { p_code: joinCode });
    setBusy(false);
    if (err) return setError(err.message);
    toast("You're linked. Choose what you'd like to share.");
    refresh();
  }

  async function setScope(scope: ShareScope, enabled: boolean) {
    if (!partner) return;
    if (enabled && !sharingConsent) {
      const { error: err } = await supabase.rpc("set_consent", { p_kind: "partner_sharing", p_granted: true });
      if (err) { toast(`Couldn't turn on sharing: ${err.message}`); throw err; }
    }
    const { error: err } = await supabase.rpc("set_share_scope", { p_grantee: partner.member_id, p_scope: scope, p_enabled: enabled });
    if (err) { toast(`Couldn't save: ${err.message}`); throw err; }
    toast(enabled ? "Shared with your partner." : "No longer shared.");
    await refresh();
  }

  async function setSharedPlanning(v: boolean) {
    if (!members[0]) return;
    const { data, error: err } = await supabase.from("households").update({ shared_planning: v }).eq("id", members[0].household_id).select("id");
    if (err || !data?.length) { toast(`Couldn't save: ${err?.message ?? "only household members can change this."}`); throw err ?? new Error("not saved"); }
    toast(v ? "Shared meal planning on." : "Shared meal planning off.");
    await refresh();
  }

  async function leave() {
    if (!window.confirm("Leave the household? Sharing in both directions stops immediately.")) return;
    await supabase.rpc("leave_household");
    refresh();
  }

  const partnerWeights = useWeights(90, partner?.shared_with_me.includes("weight") ? partner.member_id : "");
  const partnerTrend = useMemo(() => {
    const s = trendSeries((partnerWeights.data ?? []).map((w) => ({ date: localDate(new Date(w.measured_at), profile?.timezone ?? "Asia/Kolkata"), kg: Number(w.weight_kg) })));
    return s[s.length - 1];
  }, [partnerWeights.data, profile?.timezone]);
  const partnerFood = useQuery({
    queryKey: ["partner_food", partner?.member_id, today],
    enabled: !!partner?.shared_with_me.includes("nutrition"),
    queryFn: async () => ((await supabase.from("food_logs").select("kcal").eq("user_id", partner!.member_id).eq("log_date", today)).data ?? []).reduce((s, r) => s + Number(r.kcal), 0),
  });
  const partnerSteps = useQuery({
    queryKey: ["partner_steps", partner?.member_id, today],
    enabled: !!partner?.shared_with_me.includes("activity"),
    queryFn: async () => (await supabase.from("wearable_daily").select("value").eq("user_id", partner!.member_id).eq("date", today).eq("metric", "steps").maybeSingle()).data?.value ?? null,
  });

  if (household.isLoading) return <Loading />;

  return (
    <div className="stack stack-lg">
      <PageHeader eyebrow="Together" title="Partner & sharing" sub="You decide exactly what your partner can see." />

      {!partner ? (
        <>
          <Card className="brief stack">
            <div className="row"><HeartHandshake aria-hidden /><h2>Plan and cook together</h2></div>
            <p className="small">Link accounts to get one shared menu with portions sized for each of you, and one grocery list. You each keep private accounts and choose exactly what to share. Nothing is shared by default.</p>
          </Card>
          <Card title="Invite your partner">
            {code ? (
              <div className="stack">
                <p className="small">Share this code. It works once and expires in 48 hours.</p>
                <div className="row"><span className="tnum bold" style={{ fontSize: "1.6rem", letterSpacing: "0.1em" }}>{code}</span>
                  <button className="icon-btn" aria-label="Copy code" onClick={() => { void navigator.clipboard.writeText(code); toast("Code copied."); }}><Copy size={18} aria-hidden /></button></div>
              </div>
            ) : <Button onClick={invite} loading={busy}>Create invite code</Button>}
          </Card>
          <Card title="Have a code?">
            <div className="row nowrap">
              <label htmlFor="join" className="sr-only">Invite code</label>
              <input id="join" className="input tnum" placeholder="XXXXX-XXXXX" value={joinCode} onChange={(e) => setJoinCode(e.target.value)} />
              <Button onClick={join} loading={busy} disabled={joinCode.replace(/[^A-Za-z0-9]/g, "").length < 10}>Join</Button>
            </div>
          </Card>
        </>
      ) : (
        <>
          <Card title={`You and ${partner.display_name || "your partner"}`}>
            <Switch checked={members[0].shared_planning} onChange={setSharedPlanning} label="Shared meal planning" description="One evening plan for both of you, with your own portions. Each person's plan shows both portion sizes." />
          </Card>

          <Card title={`What ${partner.display_name || "your partner"} shares with you`}>
            {partner.shared_with_me.length === 0 ? <p className="small muted">Nothing yet. They choose this on their Partner screen.</p> : (
              <div className="grid-3">
                {partner.shared_with_me.includes("weight") && <Stat label="Weight trend" value={partnerTrend ? `${fmt(partnerTrend.trend, 1)} kg` : "–"} />}
                {partner.shared_with_me.includes("nutrition") && <Stat label="Eaten today" value={`${fmt(partnerFood.data)} kcal`} />}
                {partner.shared_with_me.includes("activity") && <Stat label="Steps today" value={fmt(partnerSteps.data)} />}
              </div>
            )}
            {partner.shared_with_me.length > 0 && <p className="xs muted" style={{ marginTop: 8 }}>Shared: {partner.shared_with_me.join(", ")}.</p>}
          </Card>

          <Card title={`What you share with ${partner.display_name || "your partner"}`}>
            {!sharingConsent && <Alert tone="info">Turning on any item also records your consent to partner sharing. You can withdraw it at any time, and all sharing stops immediately.</Alert>}
            <div className="stack" style={{ marginTop: 8 }}>
              {SCOPES.map((s) => (
                <Switch key={s.scope} checked={partner.shared_by_me.includes(s.scope)} onChange={(v) => setScope(s.scope, v)} label={s.label} description={s.help} />
              ))}
            </div>
          </Card>

          <Button variant="danger" onClick={leave}><LogOut size={16} aria-hidden /> Leave household</Button>
        </>
      )}
      {error && <Alert tone="bad">{error}</Alert>}
      <Field label="Your user ID (for support)">{(id) => <input id={id} className="input xs" readOnly value={uid} />}</Field>
    </div>
  );
}
