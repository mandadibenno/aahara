import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, RefreshCw, Trash2 } from "../components/icons.tsx";
import { useAnalysis, useDocuments, useLabResults, useProfile, useUserId } from "../lib/hooks.ts";
import { supabase } from "../lib/supabase.ts";
import { callFunction } from "../lib/api.ts";
import { fmt, SEVERITY, shortDate } from "../lib/format.ts";
import { Alert, Button, Card, Chip, Loading, ProvenanceChip, useToast } from "../components/ui.tsx";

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
    const { error } = await supabase.from("lab_results").update({ verified_at: new Date().toISOString(), provenance: "clinical" }).eq("document_id", id).eq("user_id", uid);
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
  const unverified = (labs.data ?? []).some((l) => !l.verified_at);

  return (
    <div className="stack stack-lg">
      <div className="topbar">
        <Link to="/health/records" className="icon-btn" aria-label="Back to reports"><ArrowLeft size={18} aria-hidden /></Link>
        <div className="grow"><span className="eyebrow">Report</span><h1 style={{ fontSize: "1.5rem" }}>{doc.lab_name || doc.file_name}</h1><span className="sub">{doc.report_date ? shortDate(doc.report_date) : ""} {doc.name_on_report ? `· ${doc.name_on_report}` : ""}</span></div>
        <button className="icon-btn" onClick={openOriginal} aria-label="Open original file"><ExternalLink size={18} aria-hidden /></button>
      </div>

      {doc.status === "processing" && <Alert tone="info" title="Analysing your report…">This usually takes under a minute. You can leave this screen.</Alert>}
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

      {(labs.data?.length ?? 0) > 0 && (
        <Card title="Values read from the report" action={unverified ? <Button size="sm" onClick={confirmValues} loading={busy === "confirm"}>They match</Button> : <Chip tone="good">Confirmed</Chip>}>
          {unverified && <p className="small muted" style={{ marginBottom: 8 }}>Check these against your report. Remove any that were read wrongly, then confirm.</p>}
          <div className="list">
            {labs.data!.map((l) => (
              <div key={l.id} className="list-item small">
                <span className="grow"><span className="title">{l.test_name}</span><br />
                  <span className="muted">{l.ref_low != null || l.ref_high != null ? `range ${l.ref_low ?? ""}–${l.ref_high ?? ""}` : l.ref_text ?? ""}{l.note ? ` · ${l.note}` : ""}</span></span>
                <span className="tnum bold">{l.value != null ? fmt(l.value, 2) : l.value_text} {l.unit}</span>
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
                <span className="tnum">{fmt(t.previous, 2)} → <strong>{fmt(t.current, 2)}</strong></span>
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
