import { useRef, useState } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { FileText, Upload } from "../components/icons.tsx";
import { useConsents, useDocuments, useLabResults, useUserId } from "../lib/hooks.ts";
import { supabase } from "../lib/supabase.ts";
import { callFunction, sha256File, uploadPrivate } from "../lib/api.ts";
import { shortDate, fmt } from "../lib/format.ts";
import { Alert, Button, Card, Chip, Empty, Loading, ProvenanceChip, useToast } from "../components/ui.tsx";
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
      const path = await uploadPrivate("medical-documents", uid, file);
      const { data, error: err } = await supabase.from("medical_documents").insert({
        user_id: uid, storage_path: path, file_name: file.name.slice(0, 200), mime_type: file.type, size_bytes: file.size, sha256: sha,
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

  // Latest two results per test, for a quick history view.
  const history = new Map<string, typeof labs.data>();
  for (const l of labs.data ?? []) {
    const list = history.get(l.test_code === "other" ? l.test_name : l.test_code) ?? [];
    if (list.length < 2) list.push(l);
    history.set(l.test_code === "other" ? l.test_name : l.test_code, list);
  }

  return (
    <div className="stack stack-lg">
      <PageHeader eyebrow="Health records" title="Medical reports" sub="Private to you. Explained in plain language." />

      <Card className="stack">
        <p className="small muted">Upload lab reports, prescriptions or discharge summaries. Files are stored privately; only you can open them. Your partner sees insights only if you share "Reports".</p>
        {!aiOn && <Alert tone="info">AI analysis is off. Turn on "Let AI analyse my data" in Settings → Privacy to get explanations.</Alert>}
        <input ref={fileRef} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" hidden onChange={(e) => upload(e.target.files?.[0])} />
        <Button onClick={() => fileRef.current?.click()} loading={busy}><Upload size={18} aria-hidden /> Upload a report</Button>
        {error && <Alert tone="bad">{error}</Alert>}
      </Card>

      {docs.isLoading ? <Loading /> : !docs.data?.length ? (
        <Card><Empty illo="report" title="No reports yet">Your explained reports and lab trends will appear here.</Empty></Card>
      ) : (
        <Card title="Your reports" className="list">
          {docs.data.map((d) => (
            <Link key={d.id} to={`/health/records/${d.id}`} className="list-item list-link">
              <FileText size={20} aria-hidden className="muted" />
              <span className="grow"><span className="title">{d.lab_name || d.file_name}</span><br /><span className="small muted">{d.report_date ? shortDate(d.report_date) : shortDate(d.created_at.slice(0, 10))} · {d.doc_type.replace("_", " ")}</span></span>
              <Chip tone={STATUS[d.status].tone}>{STATUS[d.status].label}</Chip>
            </Link>
          ))}
        </Card>
      )}

      {history.size > 0 && (
        <Card title="Lab history">
          <div className="list">
            {[...history.entries()].slice(0, 30).map(([code, list]) => {
              const [cur, prev] = list ?? [];
              return (
                <div key={code} className="list-item small">
                  <span className="grow"><span className="title">{cur.test_name}</span><br />
                    <span className="muted">{shortDate(cur.collected_on)}{prev ? ` · was ${fmt(prev.value, 2)} on ${shortDate(prev.collected_on)}` : ""}</span></span>
                  <span className="tnum bold">{cur.value != null ? fmt(cur.value, 2) : cur.value_text} {cur.unit}</span>
                  {cur.flag !== "normal" && cur.flag !== "unknown" && <Chip tone="warn">{cur.flag}</Chip>}
                  <ProvenanceChip value={cur.provenance} />
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}
