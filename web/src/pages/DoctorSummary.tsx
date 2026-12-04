// A one-page summary to show or print for a doctor's visit. Built only from saved records, with
// the date and source of every result. Symptoms are left out unless you choose to include them.
import { useState } from "react";
import { Link } from "react-router";
import { VITAL_META } from "@core/vitals.ts";
import { ageOn } from "@core/time.ts";
import { useAnalyses, useConditions, useDocuments, useJournal, useLabResults, useMedications, useProfile, useVitals, useWeights } from "../lib/hooks.ts";
import { resultText } from "../lib/health.ts";
import { resultsByTest, symptomCounts, vitalAverages } from "../lib/records.ts";
import { CONTEXT_LABEL, SEVERITY_LABEL } from "../lib/logs.ts";
import { fmt, recordDate, labNum, todayLocal } from "../lib/format.ts";
import { ArrowLeft, Printer } from "../components/icons.tsx";
import { Alert, Button, Card, Loading, Switch } from "../components/ui.tsx";

const TWO_YEARS = 730 * 86_400_000;

export function DoctorSummary() {
  const profile = useProfile();
  const conditions = useConditions();
  const meds = useMedications();
  const labs = useLabResults();
  const docs = useDocuments();
  const analyses = useAnalyses();
  const vitals = useVitals(30);
  const weights = useWeights(90);
  const [withSymptoms, setWithSymptoms] = useState(false);
  const journal = useJournal(30);
  const [notes, setNotes] = useState("");

  if (profile.isLoading || conditions.isLoading || meds.isLoading || labs.isLoading || docs.isLoading) return <Loading />;
  if (labs.isError || conditions.isError || meds.isError) return <Alert tone="bad">Couldn't load your records. Check your connection and try again.</Alert>;

  const p = profile.data;
  const today = todayLocal();
  const docName = (id: string | null) => {
    const d = docs.data?.find((x) => x.id === id);
    return d ? d.lab_name || d.file_name : "Entered by you";
  };
  const tests = resultsByTest(labs.data ?? []).filter((t) => Date.parse(t.latest.collected_on) >= Date.parse(today) - TWO_YEARS);
  const out = (f: string) => f === "high" || f === "low";
  const ordered = [...tests.filter((t) => out(t.latest.flag)), ...tests.filter((t) => !out(t.latest.flag))];
  const changes = tests.filter((t) => t.cmp?.previous != null && t.cmp.direction !== "same" && (out(t.latest.flag) || t.history.slice(-2).some((h) => out(h.flag))));
  const active = (conditions.data ?? []).filter((c) => c.status !== "resolved");
  const activeMeds = (meds.data ?? []).filter((m) => m.active);
  const latestWeight = weights.data?.[weights.data.length - 1];
  const averages = vitalAverages(vitals.data ?? []);
  const symptoms = symptomCounts(journal.data ?? []);
  // The doctor questions from your most recent analysed report, if any.
  const lastDoc = (docs.data ?? []).filter((d) => d.status === "analyzed").sort((a, b) => (b.report_date ?? "").localeCompare(a.report_date ?? ""))[0];
  const questions = lastDoc ? analyses.data?.find((a) => a.document_id === lastDoc.id)?.questions_for_doctor ?? [] : [];

  return (
    <div className="stack stack-lg summary-doc">
      <div className="topbar no-print">
        <Link to="/health/records" className="icon-btn" aria-label="Back to records"><ArrowLeft size={18} aria-hidden /></Link>
        <div className="grow"><span className="eyebrow">For your doctor</span><h1 style={{ fontSize: "1.5rem" }}>Health summary</h1>
          <span className="sub">Built from your saved records. Check it before you share it.</span></div>
      </div>

      <div className="card stack no-print">
        <Switch checked={withSymptoms} onChange={setWithSymptoms} label="Include symptoms from the last 30 days" description="Off by default. Only you decide whether these go on the summary." />
        <Button onClick={() => window.print()}><Printer size={16} aria-hidden /> Print or save as PDF</Button>
      </div>

      <Card>
        <h2>{p?.display_name || "Patient"}</h2>
        <p className="small" style={{ margin: 0 }}>
          {[p?.date_of_birth ? `Age ${ageOn(p.date_of_birth, today)} (born ${recordDate(p.date_of_birth)})` : null,
            p?.sex && p.sex !== "unspecified" ? (p.sex === "female" ? "Female" : "Male") : null,
            p?.height_cm ? `Height ${p.height_cm} cm` : null,
            latestWeight ? `Weight ${fmt(Number(latestWeight.weight_kg), 1)} kg (${recordDate(latestWeight.measured_at.slice(0, 10))})` : null].filter(Boolean).join(" · ")}
        </p>
        <p className="xs muted" style={{ margin: "4px 0 0" }}>Prepared {recordDate(today)} with the Ojas app from the patient's own records. Lab values are as printed on the reports listed.</p>
      </Card>

      <Card>
        <h2>Conditions</h2>
        {active.length ? <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{active.map((c) => <li key={c.id}>{c.name}{c.status === "suspected" ? " (suspected)" : ""}{c.notes ? ` — ${c.notes}` : ""}</li>)}</ul> : <p className="small muted" style={{ margin: 0 }}>None recorded.</p>}
        <h2 style={{ marginTop: 12 }}>Current medicines</h2>
        {activeMeds.length ? <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{activeMeds.map((m) => <li key={m.id}>{m.name}{[m.dose, m.frequency].filter(Boolean).length ? ` — ${[m.dose, m.frequency].filter(Boolean).join(", ")}` : ""}{m.start_date ? ` (since ${recordDate(m.start_date)})` : ""}</li>)}</ul> : <p className="small muted" style={{ margin: 0 }}>None recorded.</p>}
        <h2 style={{ marginTop: 12 }}>Allergies</h2>
        <p className="small" style={{ margin: 0 }}>{p?.allergies?.length ? p.allergies.map((a) => a.replace(/_/g, " ")).join(", ") : <span className="muted">None recorded.</span>}</p>
      </Card>

      <Card>
        <h2>Latest results (last 2 years)</h2>
        {ordered.length ? (
          <div style={{ overflowX: "auto" }}>
            <div className="table-scroll"><table>
              <thead><tr><th>Test</th><th>Result</th><th>Range</th><th>Date</th><th>Source</th></tr></thead>
              <tbody>
                {ordered.map((t) => {
                  const r = resultText(t.latest);
                  return (
                    <tr key={t.key}>
                      <td>{t.label}</td>
                      <td className="tnum"><strong>{r.value}</strong>{out(t.latest.flag) ? ` (${t.latest.flag})` : ""}{t.latest.corrected ? " *" : ""}</td>
                      <td className="tnum">{r.range ?? "—"}</td>
                      <td className="tnum">{recordDate(t.latest.collected_on)}</td>
                      <td>{docName(t.latest.document_id)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table></div>
            {ordered.some((t) => t.latest.corrected) && <p className="xs muted" style={{ margin: "6px 0 0" }}>* Corrected by the patient after comparing with the printed report.</p>}
          </div>
        ) : <p className="small muted" style={{ margin: 0 }}>No lab results in the last 2 years.</p>}
      </Card>

      {changes.length > 0 && (
        <Card>
          <h2>Changes since the previous result</h2>
          <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
            {changes.map((t) => (
              <li key={t.key}>{t.label}: {labNum(t.cmp!.previous!)} → {labNum(t.cmp!.latest)} {t.latest.unit ?? ""} ({t.cmp!.change! > 0 ? "+" : ""}{fmt(t.cmp!.changePct ?? 0, 1)}% over {Math.round(t.cmp!.daysApart! / 30.4) || 1} month{Math.round(t.cmp!.daysApart! / 30.4) === 1 ? "" : "s"})</li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <h2>Home readings, last 30 days</h2>
        {averages.length ? (
          <div className="table-scroll"><table>
            <thead><tr><th>Reading</th><th>Average</th><th>Readings</th><th>Dates</th></tr></thead>
            <tbody>
              {averages.map((a) => (
                <tr key={`${a.kind}-${a.context ?? ""}`}>
                  <td>{VITAL_META[a.kind].name}{a.context ? ` (${(CONTEXT_LABEL[a.context] ?? a.context).toLowerCase()})` : ""}</td>
                  <td className="tnum">{a.kind === "bp" && a.avg2 != null ? `${Math.round(a.avg)}/${Math.round(a.avg2)}` : fmt(a.avg, 1)} {VITAL_META[a.kind].unit}</td>
                  <td className="tnum">{a.count}</td>
                  <td className="tnum">{recordDate(a.from)}{a.to !== a.from ? ` – ${recordDate(a.to)}` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        ) : <p className="small muted" style={{ margin: 0 }}>No home readings logged in the last 30 days.</p>}
        <p className="xs muted" style={{ margin: "6px 0 0" }}>Taken by the patient at home or from a connected device.</p>
      </Card>

      {withSymptoms && (
        <Card>
          <h2>Symptoms, last 30 days</h2>
          {journal.isLoading ? <Loading /> : symptoms.length ? (
            <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
              {symptoms.map((s) => <li key={s.name}>{s.name}: {s.count} time{s.count === 1 ? "" : "s"}{s.worst ? `, worst ${SEVERITY_LABEL[s.worst].toLowerCase()}` : ""}, last {recordDate(s.last.slice(0, 10))}</li>)}
            </ul>
          ) : <p className="small muted" style={{ margin: 0 }}>No symptoms logged in the last 30 days.</p>}
        </Card>
      )}

      <Card>
        <h2>Questions</h2>
        {questions.length > 0 && (
          <>
            <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{questions.map((q) => <li key={q}>{q}</li>)}</ul>
            <p className="xs muted" style={{ margin: "4px 0 8px" }}>Suggested by AI from the {lastDoc?.report_date ? recordDate(lastDoc.report_date) : "latest"} report.</p>
          </>
        )}
        <textarea className="input no-print" rows={3} maxLength={1000} aria-label="Your own questions or notes" placeholder="Add your own questions or notes (not saved)" value={notes} onChange={(e) => setNotes(e.target.value)} />
        {notes.trim() && <p className="small print-only" style={{ whiteSpace: "pre-wrap", margin: "8px 0 0" }}>{notes}</p>}
      </Card>
    </div>
  );
}
