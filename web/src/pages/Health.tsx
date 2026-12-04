// Health overview: what has changed, what needs a look, and where each fact came from.
import { Link } from "react-router";
import { ChevronRight, FileText, HeartPulse, Pill, Salad, Scale, Smartphone, Stethoscope, Upload } from "../components/icons.tsx";
import { useConditions, useDocuments, useLabResults, useMedications, useSyncStatus, useVitals, useWeights } from "../lib/hooks.ts";
import { assess, localDate, LOG_LABEL, savedUnits, vitalText } from "../lib/logs.ts";
import { relativeTime, SEVERITY, shortDate, todayLocal } from "../lib/format.ts";
import { foodRulesFor } from "@core/foodRules.ts";
import { needsALook, usableLab, resultText, weightChange } from "../lib/health.ts";
import { Chip, Empty, Skeleton } from "../components/ui.tsx";
import { PageHeader } from "../components/brand.tsx";

/** A glanceable bento tile. With `to` it opens that screen; without it, it only shows information. */
function Tile({ to, icon, color, label, children }: { to?: string; icon: React.ReactNode; color: string; label: string; children: React.ReactNode }) {
  const head = <span className="row nowrap between"><span className="tile-label"><span className="tile-icon sm">{icon}</span>{label}</span>{to && <ChevronRight size={16} className="faint" aria-hidden />}</span>;
  const style = { ["--c" as string]: color };
  return to
    ? <Link to={to} className="tile pressable" style={style}>{head}{children}</Link>
    : <div className="tile" style={style}>{head}{children}</div>;
}

export function Health() {
  const docs = useDocuments();
  const labs = useLabResults();
  const weights = useWeights(120);
  const meds = useMedications();
  const conditions = useConditions();
  const sync = useSyncStatus();
  const vitals = useVitals(30);
  const lastReading = vitals.data?.[0];

  const loading = docs.isLoading || labs.isLoading;
  const flagged = needsALook(labs.data ?? []);
  const reports = (docs.data ?? []).filter((d) => d.status !== "failed");
  const lastReport = reports[0];
  const w = weights.data ?? [];
  const latestWeight = w[w.length - 1];
  const change30 = weightChange(w, 30);
  const activeMeds = (meds.data ?? []).filter((m) => m.active);
  const activeConditions = (conditions.data ?? []).filter((c) => c.status === "active");
  const rules = labs.data && conditions.data ? foodRulesFor({
    today: todayLocal(),
    labs: labs.data.filter(usableLab).map((l) => ({ code: l.test_code, value: l.value == null ? null : Number(l.value), flag: l.flag, date: l.collected_on })),
    conditions: conditions.data.filter((c) => c.status !== "resolved").map((c) => c.name),
    vitals: (vitals.data ?? []).map((v) => ({ kind: v.kind, value: Number(v.value), value2: v.value2 == null ? null : Number(v.value2), context: v.context, date: localDate(v.measured_at) })),
  }) : [];

  return (
    <div className="stack stack-lg">
      <PageHeader title="Health" sub="What has changed, what needs a look, and where every number came from." />

      <section className="stack" aria-labelledby="look">
        <div className="row between"><h2 id="look">Needs a look</h2>{flagged.length > 0 && <span className="small muted">Latest result of each test</span>}</div>
        {loading ? <Skeleton height={88} /> : !reports.length ? (
          <Empty illo="report" title="Bring your reports together" action={<Link to="/health/records" className="btn primary"><Upload size={16} aria-hidden /> Upload a report</Link>}>
            Upload a blood test, prescription or discharge summary. Ojas reads the values, compares them with the range printed on the report and keeps a link to the original.
          </Empty>
        ) : !flagged.length ? (
          <p className="card calm-note">Nothing in your latest results is outside the range printed on the report.</p>
        ) : (
          <ul className="list-card" role="list">
            {flagged.slice(0, 5).map((l) => {
              const r = resultText(l);
              const sev = SEVERITY[l.severity] ?? SEVERITY.watch;
              return (
                <li key={l.id}>
                  <Link to={l.document_id ? `/health/records/${l.document_id}` : "/health/records"} className="list-row">
                    <span className="grow">
                      <span className="bold">{l.test_name}</span>
                      <span className="small muted" style={{ display: "block" }}>{r.value} · {l.flag === "high" ? "above" : "below"} {r.range ? `range ${r.range}` : "range"} · {shortDate(l.collected_on)}</span>
                    </span>
                    <Chip tone={sev.cls}>{sev.label}</Chip>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        {flagged.length > 0 && <p className="xs muted">Compared with the reference range printed on each report. This is not a diagnosis; your doctor can tell you what it means for you.</p>}
      </section>

      {rules.length > 0 && (
        <section className="stack" aria-labelledby="food-rules">
          <h2 id="food-rules" className="row nowrap"><Salad size={18} aria-hidden /> Food rules from your health</h2>
          <ul className="list-card" role="list">
            {rules.map((r) => (
              <li key={r.id} className="list-row">
                <span className="grow">
                  <span className="bold">{r.title}</span>
                  <span className="small" style={{ display: "block" }}>{r.summary}.</span>
                  <span className="xs muted" style={{ display: "block" }}>Because: {r.because}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="xs muted">Your meal plans and ingredient swaps follow these, for you only. They choose foods; they don't treat anything or change your medicines. Others in your household see only that a swap doesn't suit someone, never why.</p>
        </section>
      )}

      <section className="bento" aria-label="Your health at a glance">
        <Tile to="/health/logs" icon={<HeartPulse size={16} aria-hidden />} color="var(--c-heart)" label="Daily logs">
          {vitals.isLoading ? <Skeleton height={40} /> : lastReading ? (
            <>
              <span className="tile-value num" style={{ fontSize: "1.35rem" }}>{vitalText(lastReading, savedUnits())}</span>
              <span className="small muted">{LOG_LABEL[lastReading.kind]} · {assess(lastReading).label} · {relativeTime(lastReading.measured_at)}</span>
            </>
          ) : <span className="small muted">Log blood pressure, sugar, symptoms, mood and more.</span>}
        </Tile>

        <Tile to="/health/weight" icon={<Scale size={16} aria-hidden />} color="var(--c-energy)" label="Weight">
          {weights.isLoading ? <Skeleton height={40} /> : latestWeight ? (
            <>
              <span className="tile-value num">{Number(latestWeight.weight_kg).toFixed(1)}<span className="unit"> kg</span></span>
              <span className="small muted">{change30 == null ? "Weigh in again to see your trend" : `${change30 > 0 ? "+" : ""}${change30.toFixed(1)} kg in 30 days`} · {relativeTime(latestWeight.measured_at)}</span>
            </>
          ) : <span className="small muted">No weigh-ins yet. Add one to start your trend.</span>}
        </Tile>

        <Tile to="/health/records" icon={<FileText size={16} aria-hidden />} color="var(--c-sleep)" label="Records">
          {docs.isLoading ? <Skeleton height={40} /> : (
            <>
              <span className="tile-value num">{reports.length}<span className="unit"> {reports.length === 1 ? "report" : "reports"}</span></span>
              <span className="small muted">{lastReport ? `Last added ${relativeTime(lastReport.created_at)}` : "None uploaded yet"}</span>
            </>
          )}
        </Tile>

        <Tile icon={<Pill size={16} aria-hidden />} color="var(--c-heart)" label="Medicines">
          {meds.isLoading ? <Skeleton height={40} /> : activeMeds.length ? (
            <>
              <span className="tile-value num">{activeMeds.length}<span className="unit"> active</span></span>
              <span className="small muted clamp-1">{activeMeds.map((m) => m.name).join(", ")}</span>
            </>
          ) : <span className="small muted">None recorded yet.</span>}
        </Tile>

        <Tile icon={<Stethoscope size={16} aria-hidden />} color="var(--c-mind)" label="Conditions">
          {conditions.isLoading ? <Skeleton height={40} /> : activeConditions.length ? (
            <span className="small clamp-2">{activeConditions.map((c) => c.name).join(", ")}</span>
          ) : <span className="small muted">None recorded.</span>}
        </Tile>

        <Tile to="/move" icon={<Smartphone size={16} aria-hidden />} color="var(--c-water)" label="Phone & watch data">
          {sync.isLoading ? <Skeleton height={40} /> : sync.data?.last_sync_at ? (
            <>
              <span className="small">Synced {relativeTime(sync.data.last_sync_at)}</span>
              {sync.data.last_error ? <span className="small" style={{ color: "var(--bad)" }}>Last sync had a problem</span> : <span className="small muted">Through Health Connect</span>}
            </>
          ) : <span className="small muted">Not connected. Install Ojas Sync on Android to bring in steps, sleep and workouts.</span>}
        </Tile>
      </section>
    </div>
  );
}
