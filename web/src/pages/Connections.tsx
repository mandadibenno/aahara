// Where your data comes from: the Android phone (Health Connect), directly connected services
// (WHOOP, Oura, shown only when this server is set up for them), which source wins, and every sync.
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { PRIORITY_NOTE } from "@core/connectors.ts";
import { Link2, RefreshCw, Smartphone, Trash2, Watch } from "../components/icons.tsx";
import { Alert, Button, Card, Chip, Sheet } from "../components/ui.tsx";
import { PageHeader } from "../components/brand.tsx";
import { useConsents, useDevices, useSyncStatus } from "../lib/hooks.ts";
import { relativeTime, recordDate } from "../lib/format.ts";
import {
  disconnect, returnMessage, runSummary, sourceName, startConnect, STATUS_LABEL, syncNow, triggerLabel, useConnections, useProviders, useSyncRuns,
} from "../lib/connections.ts";
import type { Connection, ProviderId, ProviderOption } from "../lib/connections.ts";

export function Connections() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const providers = useProviders();
  const connections = useConnections();
  const runs = useSyncRuns();
  const devices = useDevices();
  const status = useSyncStatus();
  const consents = useConsents();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "good" | "warn" | "bad"; text: string } | null>(null);
  const [removing, setRemoving] = useState<ProviderOption | null>(null);
  const [deleteData, setDeleteData] = useState(false);

  const back = returnMessage(params.get("provider"), params.get("result"));
  const phones = (devices.data ?? []).filter((d) => !d.revoked_at);
  const syncOn = consents.data?.wearable_sync === true;
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["connections"] });
    void qc.invalidateQueries({ queryKey: ["sync_runs"] });
  };

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setMessage(null);
    try {
      await fn();
    } catch (e) {
      setMessage({ tone: "bad", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  const connect = (p: ProviderId) => run(`connect-${p}`, () => startConnect(p));
  const sync = (p: ProviderOption) => run(`sync-${p.id}`, async () => {
    const out = await syncNow(p.id);
    refresh();
    setMessage(out.status === "error"
      ? { tone: "bad", text: out.message ?? `${p.name} sync failed.` }
      : { tone: out.status === "partial" ? "warn" : "good", text: out.message ?? `${p.name} synced: ${out.result?.stored ?? 0} saved.` });
  });
  const remove = (p: ProviderOption) => run(`remove-${p.id}`, async () => {
    const out = await disconnect(p.id, deleteData);
    setRemoving(null);
    setDeleteData(false);
    refresh();
    void qc.invalidateQueries();
    setMessage({ tone: "good", text: `${p.name} is disconnected${deleteData ? " and its data deleted" : ""}.${out.revoked ? "" : ` Also remove Ojas in your ${p.name} account settings to be sure.`}` });
  });

  return (
    <div className="stack stack-lg">
      <PageHeader back="/me" title="Connections" sub="Where your health data comes from, and every sync." />

      {back && (
        <Alert tone={back.tone}>
          <div className="row between"><span>{back.text}</span><Button size="sm" variant="ghost" onClick={() => setParams({}, { replace: true })}>Dismiss</Button></div>
        </Alert>
      )}
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
      {!syncOn && consents.data && (
        <Alert tone="info" title="Wearable sync is off">Nothing is imported until you turn on wearable sync in <Link to="/me/settings#privacy">Settings → Privacy</Link>.</Alert>
      )}

      <Card title="Android phone" action={<Link to="/me/settings#devices" className="small">Manage</Link>}>
        <div className="stack">
          {phones.length ? (
            <div className="list">
              {phones.map((d) => (
                <div key={d.id} className="list-item small">
                  <Smartphone size={18} aria-hidden />
                  <span className="grow"><span className="title">{d.label}</span><br /><span className="muted">Health Connect · last upload {relativeTime(d.last_seen_at)}</span></span>
                </div>
              ))}
            </div>
          ) : (
            <p className="small muted">Galaxy Watch, Pixel Watch, Fitbit and other apps that write to Health Connect sync through the Ojas Android app.</p>
          )}
          {phones.length > 0 && status.data?.granted?.length ? (
            <p className="xs muted">
              {status.data.granted.length} data types allowed{status.data.denied?.length ? `, ${status.data.denied.length} not allowed (${status.data.denied.slice(0, 4).join(", ")}${status.data.denied.length > 4 ? "…" : ""})` : ""}.
            </p>
          ) : null}
          {!phones.length && <Link to="/me/settings#devices" className="btn secondary sm"><Smartphone size={16} aria-hidden /> Pair a phone</Link>}
        </div>
      </Card>

      {(providers.data ?? []).map((p) => {
        const c = (connections.data ?? []).find((x) => x.provider === p.id);
        return (
          <ProviderCard key={p.id} p={p} c={c} syncOn={syncOn} busy={busy}
            onConnect={() => connect(p.id)} onSync={() => sync(p)} onRemove={() => { setDeleteData(false); setRemoving(p); }} />
        );
      })}
      {providers.isError && <Alert tone="warn">Couldn't check which services are available. Try again later.</Alert>}

      {((providers.data?.length ?? 0) > 0 || (connections.data?.length ?? 0) > 0) && (
        <Card title="When two sources overlap">
          <p className="small muted">{PRIORITY_NOTE} The same sleep, workout, weigh-in or reading from two apps is stored once.</p>
        </Card>
      )}

      <Card title="Sync history">
        {runs.data?.length ? (
          <div className="list">
            {runs.data.map((r) => (
              <div key={r.id} className="list-item small">
                <span className="grow">
                  <span className="title">{sourceName(r.source)}</span> <span className="muted">· {triggerLabel(r.trigger)} · {relativeTime(r.started_at)}</span><br />
                  <span className="muted">{runSummary(r)}</span>
                  {r.status !== "error" && r.error && <><br /><span className="xs muted">{r.error}</span></>}
                </span>
                <Chip tone={r.status === "ok" ? "good" : r.status === "partial" ? "warn" : "bad"}>{r.status === "ok" ? "OK" : r.status === "partial" ? "Partial" : "Failed"}</Chip>
              </div>
            ))}
          </div>
        ) : <p className="small muted">{runs.isLoading ? "Loading…" : "No syncs yet."}</p>}
      </Card>

      <Sheet open={!!removing} onClose={() => setRemoving(null)} title={`Disconnect ${removing?.name ?? ""}`}>
        {removing && (
          <div className="stack">
            <p className="small">Ojas stops syncing and forgets its access to your {removing.name} account.</p>
            <label className="check small"><input type="checkbox" checked={deleteData} onChange={(e) => setDeleteData(e.target.checked)} /><span>Also delete the sleep, workouts and daily values imported from {removing.name}</span></label>
            <p className="xs muted">{deleteData ? "This can't be undone. Data from your phone and what you typed in stay." : "Imported data stays in your history."}</p>
            <Button variant="danger" loading={busy === `remove-${removing.id}`} onClick={() => remove(removing)}><Trash2 size={16} aria-hidden /> Disconnect</Button>
          </div>
        )}
      </Sheet>
    </div>
  );
}

function ProviderCard({ p, c, syncOn, busy, onConnect, onSync, onRemove }: {
  p: ProviderOption; c: Connection | undefined; syncOn: boolean; busy: string | null; onConnect: () => void; onSync: () => void; onRemove: () => void;
}) {
  const s = c ? STATUS_LABEL[c.status] : null;
  return (
    <Card title={p.name} action={s ? <Chip tone={s.tone}>{s.text}</Chip> : undefined}>
      <div className="stack">
        {c ? (
          <>
            <p className="small muted">
              Connected {recordDate(c.connected_at.slice(0, 10))} · {c.last_success_at ? `last synced ${relativeTime(c.last_success_at)}` : "not synced yet"}. Syncs automatically every few hours.
            </p>
            {c.last_error && <Alert tone={c.status === "active" ? "info" : c.status === "needs_reauth" ? "warn" : "bad"}>{c.last_error}</Alert>}
            <div className="row wrap" style={{ gap: 8 }}>
              {c.status === "needs_reauth"
                ? <Button size="sm" onClick={onConnect} loading={busy === `connect-${p.id}`} disabled={!syncOn}><Link2 size={16} aria-hidden /> Connect again</Button>
                : <Button size="sm" variant="secondary" onClick={onSync} loading={busy === `sync-${p.id}`} disabled={!syncOn}><RefreshCw size={16} aria-hidden /> Sync now</Button>}
              <Button size="sm" variant="ghost" onClick={onRemove}>Disconnect</Button>
            </div>
          </>
        ) : (
          <>
            <ul className="small muted" style={{ margin: 0, paddingLeft: 18 }}>{p.provides.map((x) => <li key={x}>{x}</li>)}</ul>
            <p className="xs muted">You'll sign in on {p.name}'s own page and choose what to share. Ojas only reads; it never changes anything in {p.name}.</p>
            <Button size="sm" onClick={onConnect} loading={busy === `connect-${p.id}`} disabled={!syncOn}><Watch size={16} aria-hidden /> Connect {p.name}</Button>
          </>
        )}
      </div>
    </Card>
  );
}
