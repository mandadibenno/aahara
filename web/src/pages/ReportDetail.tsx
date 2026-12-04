import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, RefreshCw, Trash2 } from "../components/icons.tsx";
import { useAnalysis, useDocuments, useLabResults, useProfile, useUserId } from "../lib/hooks.ts";
import { supabase } from "../lib/supabase.ts";
import { callFunction } from "../lib/api.ts";
import { evaluateLab } from "@core/safety.ts";
import { fmt, SEVERITY, recordDate, labNum } from "../lib/format.ts";
import { resultText } from "../lib/health.ts";
import type { LabResult, MedicalDocument } from "../lib/types.ts";
import { Alert, Button, Card, Chip, Loading, ProvenanceChip, useToast } from "../components/ui.tsx";

const STEPS: { key: NonNullable<MedicalDocument["progress"]>; label: string }[] = [
  { key: "queued", label: "Waiting to start" },
  { key: "reading", label: "Reading the report" },
  { key: "checking", label: "Checking every value" },
  { key: "saving", label: "Saving your results" },
];

/** Where a running analysis has got to, as a short checklist. */
function AnalysisProgress({ progress }: { progress: MedicalDocument["progress"] }) {
  const at = Math.max(0, STEPS.findIndex((s) => s.key === progress));
  return (
    <ol className="progress-steps" aria-label="Analysis progress">
      {STEPS.map((s, i) => (
        <li key={s.key} className={i < at ? "done" : i === at ? "now" : ""} aria-current={i === at ? "step" : undefined}>
          <span className="dot" aria-hidden />{s.label}{i === at ? "…" : ""}
        </li>
      ))}
    </ol>
  );
}

const valueText = (v: number | null | undefined, text: string | null | undefined, unit: string | null | undefined) =>
  `${v != null ? labNum(Number(v)) : (text ?? "—")}${unit ? ` ${unit}` : ""}`;

/** One value to check against the paper: confirm it, or type what the report says. */
function CheckRow({ l, sex, onDone, onRemove }: { l: LabResult; sex: "female" | "male" | "unspecified"; onDone: () => void; onRemove: () => void }) {
  const toast = useToast();
  const [value, setValue] = useState(l.value != null ? String(l.value) : "");
  const [unit, setUnit] = useState(l.unit ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(asRead: boolean) {
    setError(null);
    const num = value.trim() === "" ? null : Number(value.replace(",", "."));
    if (!asRead && num != null && !Number.isFinite(num)) return setError("Type the number as printed, e.g. 6.4");
    if (!asRead && num == null && !l.value_text) return setError("Type the value printed on the report, or remove this line.");
    const next = asRead ? { value: l.value, unit: l.unit } : { value: num, unit: unit.trim() || null };
    const ev = evaluateLab({ code: l.test_code, value: next.value == null ? null : Number(next.value), unit: next.unit, sex, refLow: l.ref_low, refHigh: l.ref_high });
    setBusy(true);
    const { error: e } = await supabase.from("lab_results").update({
      ...next, flag: ev.flag, severity: ev.severity, note: ev.message,
      needs_check: false, verified_at: new Date().toISOString(), provenance: "clinical",
    }).eq("id", l.id);
    setBusy(false);
    if (e) return setError("Couldn't save. Check your connection and try again.");
    toast(asRead ? `${l.test_name} confirmed` : `${l.test_name} corrected`);
    onDone();
  }

  return (
    <div className="card stack" style={{ ["--gap" as string]: "8px" }}>
      <div className="row between nowrap"><span className="title">{l.test_name}</span><span className="tnum small muted">read as {valueText(l.value, l.value_text, l.unit)}</span></div>
      <p className="xs muted" style={{ margin: 0 }}>Why check: {l.check_reason ?? "the reading wasn't clear"}</p>
      <div className="row nowrap" style={{ ["--gap" as string]: "8px" }}>
        <input className="input num" style={{ width: 110 }} inputMode="decimal" aria-label={`${l.test_name} value as printed`} value={value} onChange={(e) => setValue(e.target.value)} />
        <input className="input" style={{ width: 110 }} aria-label={`${l.test_name} unit as printed`} placeholder="unit" maxLength={30} value={unit} onChange={(e) => setUnit(e.target.value)} />
      </div>
      {error && <Alert tone="bad">{error}</Alert>}
      <div className="row" style={{ ["--gap" as string]: "8px" }}>
        <Button size="sm" loading={busy} onClick={() => save(false)} disabled={String(l.value ?? "") === value.trim() && (l.unit ?? "") === unit.trim()}>Save correction</Button>
        <Button size="sm" variant="secondary" loading={busy} onClick={() => save(true)}>It's right</Button>
        <Button size="sm" variant="ghost" onClick={onRemove}><Trash2 size={15} aria-hidden /> Not on my report</Button>
      </div>
    </div>
  );
}

export function ReportDetail() {
  const { id = "" } = useParams();
  const uid = useUserId();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { data: profile } = useProfile();
  const docs = useDocuments();
  const analysis = useAnalysis(id);
  const labs = useLabResults(id);
  const [busy, setBusy] = useState<string | null>(null);
  const doc = docs.data?.find((d) => d.id === id);
  const a = analysis.data;

  if (docs.isLoading) return <Loading />;
  if (!doc) return <Alert tone="warn">Report not found.</Alert>;

  async function openOriginal() {
    const { data } = await supabase.storage.from("medical-documents").createSignedUrl(doc!.storage_path, 120);
    if (data?.signedUrl) window.open(data.signedUrl, "_blank", "noopener");
  }

  async function confirmValues() {
    setBusy("confirm");
    // Values marked for checking are confirmed one by one, never in bulk.
    const { error } = await supabase.from("lab_results").update({ verified_at: new Date().toISOString(), provenance: "clinical" }).eq("document_id", id).eq("user_id", uid).eq("needs_check", false).is("verified_at", null);
    setBusy(null);
    if (error) return toast(error.message);
    void qc.invalidateQueries({ queryKey: ["labs"] });
    toast("Values confirmed as matching your report.");
  }

  async function removeValue(labId: string) {
    await supabase.from("lab_results").delete().eq("id", labId);
    void qc.invalidateQueries({ queryKey: ["labs"] });
  }

  async function addCondition(name: string) {
    await supabase.from("health_conditions").insert({ user_id: uid, name: name.slice(0, 120), status: "active", provenance: "clinical", source_document_id: id });
    void qc.invalidateQueries({ queryKey: ["conditions"] });
    toast(`Added "${name}" to your conditions.`);
  }

  async function addMedication(m: { name: string; dose: string | null; frequency: string | null; instructions: string | null }) {
    await supabase.from("medications").insert({ user_id: uid, name: m.name.slice(0, 120), dose: m.dose, frequency: m.frequency, instructions: m.instructions, provenance: "clinical", source_document_id: id });
    void qc.invalidateQueries({ queryKey: ["medications"] });
    toast(`Added ${m.name}. Set reminder times in Reminders.`);
  }

  async function addAllergy(name: string) {
    const next = [...new Set([...(profile?.allergies ?? []), name])];
    await supabase.from("profiles").update({ allergies: next }).eq("id", uid);
    void qc.invalidateQueries({ queryKey: ["profile"] });
    toast(`Added ${name} to allergies. Plans will avoid it.`);
  }

  async function reanalyse() {
    setBusy("re");
    try {
      await callFunction("analyze-report", { document_id: id });
      void qc.invalidateQueries({ queryKey: ["documents"] });
      toast("Re-analysing…");
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!window.confirm("Delete this report, its file and its extracted results? This can't be undone.")) return;
    await supabase.storage.from("medical-documents").remove([doc!.storage_path]);
    await supabase.from("medical_documents").delete().eq("id", id);
    void qc.invalidateQueries({ queryKey: ["documents"] });
    void qc.invalidateQueries({ queryKey: ["labs"] });
    nav("/health/records", { replace: true });
  }

  const sev = a ? SEVERITY[a.max_severity] : null;
  const toCheck = (labs.data ?? []).filter((l) => l.needs_check && !l.verified_at);
  const readValues = (labs.data ?? []).filter((l) => !(l.needs_check && !l.verified_at));
  const unverified = readValues.some((l) => !l.verified_at);
  const refreshLabs = () => void qc.invalidateQueries({ queryKey: ["labs"] });

  return (
    <div className="stack stack-lg">
      <div className="topbar">
        <Link to="/health/records" className="icon-btn" aria-label="Back to reports"><ArrowLeft size={18} aria-hidden /></Link>
        <div className="grow"><span className="eyebrow">Report</span><h1 style={{ fontSize: "1.5rem" }}>{doc.lab_name || doc.file_name}</h1><span className="sub">{doc.report_date ? recordDate(doc.report_date) : ""} {doc.name_on_report ? `· ${doc.name_on_report}` : ""}</span></div>
        <button className="icon-btn" onClick={openOriginal} aria-label="Open original file"><ExternalLink size={18} aria-hidden /></button>
      </div>

      {doc.status === "processing" && (
        <Card title="Analysing your report">
          <AnalysisProgress progress={doc.progress ?? "queued"} />
          <p className="xs muted" style={{ marginTop: 8 }}>This usually takes under a minute. You can leave this screen; you'll get a notification when it's ready.</p>
        </Card>
      )}
      {doc.status === "failed" && <Alert tone="bad" title="Analysis failed">{doc.error ?? "Please try again."}</Alert>}

      {a && (
        <>
          {a.max_severity === "urgent" && <Alert tone="bad" title="Some results need prompt medical attention">Please contact a doctor soon and show them this report. If you feel unwell, seek care now.</Alert>}
          {a.max_severity === "see_doctor" && <Alert tone="warn" title="Worth discussing with your doctor">Some results are outside the usual range. Book a consultation and take the report with you.</Alert>}
          {a.name_mismatch && <Alert tone="warn" title="Is this your report?">The name on the report ({doc.name_on_report}) doesn't match your profile name. If it belongs to someone else, delete it here and have them upload it to their own account.</Alert>}

          <Card title="In plain language" action={<ProvenanceChip value="ai_generated" />}>
            <p>{a.summary}</p>
            {sev && <div className="row" style={{ marginTop: 10 }}><Chip tone={sev.cls}>Overall: {sev.label}</Chip></div>}
          </Card>

          {a.findings.length > 0 && (
            <Card title="Findings">
              <div className="list">
                {a.findings.map((f, i) => (
                  <div key={i} className="list-item" style={{ alignItems: "flex-start" }}>
                    <div className="grow stack" style={{ ["--gap" as string]: "4px" }}>
                      <div className="row"><span className="title">{f.title}</span><Chip tone={SEVERITY[f.severity]?.cls}>{SEVERITY[f.severity]?.label}</Chip>{f.source === "safety_check" && <Chip>Safety check</Chip>}</div>
                      <span className="small muted">{f.explanation}</span>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </>
      )}

      {toCheck.length > 0 && (
        <Card title={`Check ${toCheck.length === 1 ? "this value" : `these ${toCheck.length} values`}`}>
          <p className="small muted" style={{ marginBottom: 8 }}>These weren't read with confidence. Compare each with the printed report{doc ? " (open it with the button at the top)" : ""}. Until you do, they aren't used for your food rules or health overview.</p>
          <div className="stack">
            {toCheck.map((l) => <CheckRow key={l.id} l={l} sex={profile?.sex ?? "unspecified"} onDone={refreshLabs} onRemove={() => removeValue(l.id)} />)}
          </div>
        </Card>
      )}

      {readValues.length > 0 && (
        <Card title="Values read from the report" action={unverified ? <Button size="sm" onClick={confirmValues} loading={busy === "confirm"}>They match</Button> : <Chip tone="good">Confirmed</Chip>}>
          {unverified && <p className="small muted" style={{ marginBottom: 8 }}>Check these against your report. Remove any that were read wrongly, then confirm.</p>}
          <div className="list">
            {readValues.map((l) => (
              <div key={l.id} className="list-item small">
                <span className="grow"><span className="title">{l.test_name}</span><br />
                  <span className="muted">{resultText(l).range ? `range ${resultText(l).range}` : ""}{l.note ? ` · ${l.note}` : ""}</span>
                  {l.corrected && <><br /><span className="xs muted">You corrected this from {valueText(l.original_value, l.original_value_text, l.original_unit)}</span></>}</span>
                <span className="tnum bold">{l.value != null ? labNum(l.value) : l.value_text} {l.unit}</span>
                {l.flag !== "normal" && l.flag !== "unknown" ? <Chip tone={l.severity === "urgent" ? "bad" : "warn"}>{l.flag}</Chip> : l.flag === "normal" ? <Chip tone="good">normal</Chip> : null}
                {!l.verified_at && <button className="icon-btn" aria-label={`Remove ${l.test_name}`} onClick={() => removeValue(l.id)}><Trash2 size={15} aria-hidden /></button>}
              </div>
            ))}
          </div>
          <div className="row xs muted" style={{ marginTop: 8 }}><ProvenanceChip value={unverified ? "clinical_extracted" : "clinical"} /></div>
        </Card>
      )}

      {a && a.trends.length > 0 && (
        <Card title="Since your last report">
          <div className="list">
            {a.trends.map((t) => (
              <div key={t.code} className="list-item small">
                <span className="grow title">{t.label}</span>
                <span className="tnum">{labNum(t.previous)} → <strong>{labNum(t.current)}</strong></span>
                <Chip>{t.change > 0 ? "+" : ""}{fmt(t.changePct, 1)}%</Chip>
              </div>
            ))}
          </div>
        </Card>
      )}

      {a && a.dietary_implications.length > 0 && (
        <Card title="What this means for food" action={<ProvenanceChip value="ai_generated" />}>
          <ul className="small stack" style={{ margin: 0, paddingLeft: 18 }}>
            {a.dietary_implications.map((d, i) => <li key={i}><strong>{d.finding}:</strong> {d.suggestion}</li>)}
          </ul>
          <p className="xs muted" style={{ marginTop: 8 }}>Your meal plans already take these into account.</p>
        </Card>
      )}

      {a && a.questions_for_doctor.length > 0 && (
        <Card title="Questions to ask your doctor">
          <ul className="small stack" style={{ margin: 0, paddingLeft: 18 }}>{a.questions_for_doctor.map((q) => <li key={q}>{q}</li>)}</ul>
        </Card>
      )}

      {a && (a.extracted.conditions?.length || a.extracted.medications?.length || a.extracted.allergies?.length) ? (
        <Card title="Mentioned in the report">
          <p className="small muted" style={{ marginBottom: 8 }}>Nothing is added to your health record unless you choose to.</p>
          <div className="list">
            {a.extracted.conditions?.map((c) => (
              <div key={c.name} className="list-item small"><span className="grow"><span className="title">{c.name}</span><br /><span className="muted">{c.evidence}</span></span><Button size="sm" variant="secondary" onClick={() => addCondition(c.name)}>Add to conditions</Button></div>
            ))}
            {a.extracted.medications?.map((m) => (
              <div key={m.name} className="list-item small"><span className="grow"><span className="title">{m.name}</span><br /><span className="muted">{[m.dose, m.frequency, m.instructions].filter(Boolean).join(" · ")}</span></span><Button size="sm" variant="secondary" onClick={() => addMedication(m)}>Add to medicines</Button></div>
            ))}
            {a.extracted.allergies?.map((x) => (
              <div key={x} className="list-item small"><span className="grow title">{x}</span><Button size="sm" variant="secondary" onClick={() => addAllergy(x)}>Add allergy</Button></div>
            ))}
          </div>
        </Card>
      ) : null}

      <div className="row">
        <Button variant="secondary" onClick={reanalyse} loading={busy === "re"} disabled={doc.status === "processing"}><RefreshCw size={16} aria-hidden /> Re-analyse</Button>
        <Button variant="danger" onClick={remove}><Trash2 size={16} aria-hidden /> Delete report</Button>
      </div>
      <p className="xs muted">AI explanations support, but don't replace, your doctor's interpretation.</p>
    </div>
  );
}
