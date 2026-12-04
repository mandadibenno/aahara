import { useRef, useState } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { FileText, Search, Stethoscope, Upload } from "../components/icons.tsx";
import { timeline } from "@core/records.ts";
import type { Source, TimelineEvent } from "@core/records.ts";
import { useConditions, useConsents, useDocuments, useLabResults, useMedications, useUserId } from "../lib/hooks.ts";
import { usableLab } from "../lib/health.ts";
import { citedParts, labKey, resultsByTest } from "../lib/records.ts";
import type { LabResult } from "../lib/types.ts";
import { supabase } from "../lib/supabase.ts";
import { callFunction, cleanReportFile, sha256File, uploadPrivate } from "../lib/api.ts";
import { recordDate, labNum } from "../lib/format.ts";
import { Alert, Button, Card, Chip, Empty, Loading, ProvenanceChip, Segmented, useToast } from "../components/ui.tsx";
import { PageHeader } from "../components/brand.tsx";

const STATUS: Record<string, { label: string; tone: string }> = {
  uploaded: { label: "Uploaded", tone: "" }, processing: { label: "Analysing…", tone: "warn" }, analyzed: { label: "Explained", tone: "good" }, failed: { label: "Failed", tone: "bad" },
};
const ALLOWED = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

export function Reports() {
  const uid = useUserId();
  const qc = useQueryClient();
  const toast = useToast();
  const docs = useDocuments();
  const labs = useLabResults();
  const consents = useConsents();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const aiOn = consents.data?.ai_processing === true;

  async function upload(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (!ALLOWED.includes(file.type)) return setError("Upload a PDF or a JPEG, PNG or WebP photo.");
    if (file.size > 20 * 1024 * 1024) return setError("Files must be under 20 MB.");
    setBusy(true);
    try {
      const sha = await sha256File(file);
      const { data: dup } = await supabase.from("medical_documents").select("id").eq("user_id", uid).eq("sha256", sha).maybeSingle();
      if (dup) {
        toast("You've already uploaded this report.");
        return;
      }
      const clean = await cleanReportFile(file);
      const path = await uploadPrivate("medical-documents", uid, clean);
      const { data, error: err } = await supabase.from("medical_documents").insert({
        user_id: uid, storage_path: path, file_name: file.name.slice(0, 200), mime_type: clean.type, size_bytes: clean.size, sha256: sha,
      }).select("id").single();
      if (err) throw new Error(err.message);
      if (aiOn) await callFunction("analyze-report", { document_id: data.id });
      void qc.invalidateQueries({ queryKey: ["documents"] });
      toast(aiOn ? "Uploaded. Your explanation will be ready in about a minute." : "Uploaded and stored privately.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const [view, setView] = useState<"reports" | "results" | "timeline">("reports");

  return (
    <div className="stack stack-lg">
      <PageHeader eyebrow="Health records" title="Medical reports" sub="Private to you. Explained in plain language, searchable, and ready to show your doctor." />

      <Card className="stack">
        <p className="small muted">Upload lab reports, prescriptions or discharge summaries. Files are stored privately; only you can open them. Your partner sees insights only if you share "Reports".</p>
        {!aiOn && <Alert tone="info">AI analysis is off. Turn on "Let AI analyse my data" in Settings → Privacy to get explanations.</Alert>}
        <input ref={fileRef} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" hidden onChange={(e) => upload(e.target.files?.[0])} />
        <Button onClick={() => fileRef.current?.click()} loading={busy}><Upload size={18} aria-hidden /> Upload a report</Button>
        {error && <Alert tone="bad">{error}</Alert>}
      </Card>

      <RecordSearch aiOn={aiOn} labs={labs.data ?? []} />

      <Segmented label="Show" value={view} onChange={setView} options={[{ value: "reports", label: "Reports" }, { value: "results", label: "Results" }, { value: "timeline", label: "Timeline" }]} />

      {view === "results" ? <Results labs={labs.data} loading={labs.isLoading} /> : view === "timeline" ? <Timeline /> : docs.isLoading ? <Loading /> : !docs.data?.length ? (
        <Card><Empty illo="report" title="No reports yet">Your explained reports and lab trends will appear here.</Empty></Card>
      ) : (
        <Card title="Your reports" className="list">
          {docs.data.map((d) => (
            <Link key={d.id} to={`/health/records/${d.id}`} className="list-item list-link">
              <FileText size={20} aria-hidden className="muted" />
              <span className="grow"><span className="title">{d.lab_name || d.file_name}</span><br /><span className="small muted">{d.report_date ? recordDate(d.report_date) : recordDate(d.created_at.slice(0, 10))} · {d.doc_type.replace("_", " ")}{d.status === "processing" && d.progress ? ` · ${PROGRESS[d.progress]}` : ""}</span></span>
              <Chip tone={STATUS[d.status].tone}>{STATUS[d.status].label}</Chip>
            </Link>
          ))}
        </Card>
      )}

      <Link to="/health/summary" className="btn secondary block"><Stethoscope size={18} aria-hidden /> Summary for your doctor</Link>
    </div>
  );
}

const PROGRESS: Record<string, string> = { queued: "waiting to start", reading: "reading", checking: "checking values", saving: "saving" };

const ARROW = { up: "↑", down: "↓", same: "→" } as const;

function Results({ labs, loading }: { labs: LabResult[] | undefined; loading: boolean }) {
  if (loading) return <Loading />;
  const tests = resultsByTest(labs ?? []);
  const waiting = (labs ?? []).filter((l) => !usableLab(l)).length;
  if (!tests.length) return <Card><Empty illo="report" title="No results yet">Upload a lab report and its values appear here, test by test.</Empty></Card>;
  return (
    <Card title="Latest result of each test" className="list">
      {waiting > 0 && <p className="small muted">{waiting === 1 ? "1 value is" : `${waiting} values are`} waiting for you to check it on its report and isn't shown yet.</p>}
      {tests.map((t) => (
        <Link key={t.key} to={`/health/records/test/${encodeURIComponent(t.key)}`} className="list-item list-link small">
          <span className="grow"><span className="title">{t.label}</span><br />
            <span className="muted">{recordDate(t.latest.collected_on)}{t.cmp?.previous != null ? ` · was ${labNum(t.cmp.previous)} on ${recordDate(t.history[t.history.length - 2].collected_on)}` : t.mixedUnits ? " · units differ between reports" : ""}</span></span>
          <span className="tnum bold">{t.latest.value != null ? labNum(Number(t.latest.value)) : t.latest.value_text} {t.latest.unit}</span>
          {t.cmp?.direction && <span className="tnum muted" aria-label={`${t.cmp.direction === "same" ? "about the same" : t.cmp.direction} since the previous result`}>{ARROW[t.cmp.direction]}</span>}
          {t.latest.flag === "high" || t.latest.flag === "low" ? <Chip tone="warn">{t.latest.flag}</Chip> : null}
        </Link>
      ))}
    </Card>
  );
}

const EVENT_LABEL: Record<TimelineEvent["kind"], string> = {
  report: "Report", result: "Result", condition: "Condition added", condition_resolved: "Condition resolved", medicine_started: "Medicine started", medicine_stopped: "Medicine stopped",
};

function Timeline() {
  const docs = useDocuments();
  const labs = useLabResults();
  const conditions = useConditions();
  const meds = useMedications();
  if (docs.isLoading || labs.isLoading || conditions.isLoading || meds.isLoading) return <Loading />;
  const events = timeline({
    labs: (labs.data ?? []).filter(usableLab).map((l) => ({ ...l, value: l.value == null ? null : Number(l.value) })),
    documents: (docs.data ?? []).filter((d) => d.status === "analyzed"),
    analyses: [],
    conditions: conditions.data ?? [],
    medications: meds.data ?? [],
  });
  if (!events.length) return <Card><Empty illo="report" title="Nothing on your timeline yet">Reports, results outside the range, conditions and medicines appear here by date.</Empty></Card>;
  return (
    <Card title="Your health timeline">
      <ol className="rec-timeline">
        {events.flatMap((e, i) => {
          const y = e.date.slice(0, 4);
          const body = (
            <>
              <span className="xs muted" style={{ display: "block" }}>{recordDate(e.date)} · {EVENT_LABEL[e.kind]}</span>
              <span className="title">{e.title}</span>{e.detail ? <span className="small muted"> · {e.detail}</span> : null}
            </>
          );
          const item = (
            <li key={`${e.source}-${e.kind}-${i}`} className={e.kind === "result" ? "warn" : ""}>
              {e.document_id ? <Link to={`/health/records/${e.document_id}`} className="timeline-link">{body}</Link> : body}
            </li>
          );
          return i === 0 || events[i - 1].date.slice(0, 4) !== y ? [<li key={`y-${y}`} className="year" aria-hidden>{y}</li>, item] : [item];
        })}
      </ol>
      <p className="xs muted" style={{ marginTop: 10 }}>Results appear here only when outside the range printed on the report.</p>
    </Card>
  );
}

interface SearchResult { sources: Source[]; answer: { text: string; citations: number[]; answered: boolean } | null; note: string | null }

function RecordSearch({ aiOn, labs }: { aiOn: boolean; labs: LabResult[] }) {
  const [q, setQ] = useState("");
  const [useAi, setUseAi] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [res, setRes] = useState<(SearchResult & { query: string }) | null>(null);

  async function search() {
    const query = q.trim();
    if (query.length < 2) return;
    setBusy(true); setError(null);
    try {
      setRes({ ...(await callFunction<SearchResult>("records-search", { query, ai: aiOn && useAi })), query });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const linkFor = (s: Source) => {
    if (s.kind === "lab") {
      const l = labs.find((x) => `lab:${x.id}` === s.id);
      if (l) return `/health/records/test/${encodeURIComponent(labKey(l))}`;
    }
    return s.document_id ? `/health/records/${s.document_id}` : s.kind === "condition" || s.kind === "medication" ? "/me/health-profile" : null;
  };

  return (
    <Card title="Search your records">
      <form className="row nowrap" style={{ ["--gap" as string]: "8px" }} onSubmit={(e) => { e.preventDefault(); void search(); }} role="search">
        <input className="input grow" aria-label="Search your records" placeholder="e.g. when was my sugar above 7?" maxLength={300} value={q} onChange={(e) => setQ(e.target.value)} />
        <Button type="submit" loading={busy} disabled={q.trim().length < 2}><Search size={16} aria-hidden /> Search</Button>
      </form>
      {aiOn && (
        <label className="row small muted" style={{ marginTop: 8, ["--gap" as string]: "6px" }}>
          <input type="checkbox" checked={useAi} onChange={(e) => setUseAi(e.target.checked)} /> Write a short answer with AI, citing each record
        </label>
      )}
      {error && <div style={{ marginTop: 10 }}><Alert tone="bad">{error}</Alert></div>}
      {res && (
        <div className="stack" style={{ marginTop: 12 }} aria-live="polite">
          {res.answer && (
            <div className="card small">
              <div className="row between" style={{ marginBottom: 6 }}><strong>{res.answer.answered ? "Answer" : "Not answered by your records"}</strong><ProvenanceChip value="ai_generated" /></div>
              <p style={{ margin: 0 }}>{citedParts(res.answer.text).map((p, i) => {
                if ("text" in p) return <span key={i}>{p.text}</span>;
                const s = res.sources[p.cite - 1];
                const to = s ? linkFor(s) : null;
                return to ? <Link key={i} to={to} className="cite" aria-label={`Source ${p.cite}: ${s.title}`}>{p.cite}</Link> : <span key={i} className="cite">{p.cite}</span>;
              })}</p>
              <p className="xs muted" style={{ margin: "6px 0 0" }}>Written only from the records below. Check anything important with your doctor.</p>
            </div>
          )}
          {res.note && <p className="small muted" style={{ margin: 0 }}>{res.note}</p>}
          {res.sources.length ? (
            <ol className="list" style={{ margin: 0, paddingLeft: 0, listStyle: "none" }} aria-label={`Records matching "${res.query}"`}>
              {res.sources.map((s, i) => {
                const to = linkFor(s);
                const inner = (
                  <>
                    <span className="cite" aria-hidden style={{ verticalAlign: "middle" }}>{i + 1}</span>
                    <span className="grow"><span className="title">{s.title}</span><br /><span className="muted">{[s.date ? recordDate(s.date) : null, s.detail].filter(Boolean).join(" · ")}</span></span>
                  </>
                );
                return <li key={s.id}>{to ? <Link to={to} className="list-item list-link small">{inner}</Link> : <div className="list-item small">{inner}</div>}</li>;
              })}
            </ol>
          ) : <p className="small muted" style={{ margin: 0 }}>Nothing in your records matches "{res.query}". Try a test name like HbA1c, a topic like thyroid, or a year.</p>}
        </div>
      )}
    </Card>
  );
}
