// Medical document analysis: reads a PDF or photo of a report, explains it in
// plain language, extracts lab values for the person to confirm, compares with
// earlier results, and flags anything that needs a doctor. Deterministic
// safety checks run on every extracted value regardless of what the AI said.
import { z } from "zod";
import type Anthropic from "@anthropic-ai/sdk";
import { checkBudget, SAFETY_RULES, structured } from "./ai.ts";
import { loadProfile } from "./health.ts";
import { evaluateLab, LAB_CODES, LAB_LABELS, labTrend, maxSeverity } from "./core/safety.ts";
import type { Severity } from "./core/safety.ts";
import { ageOn, localDate } from "./core/time.ts";
import { checkReason } from "./core/records.ts";
import { HttpError } from "./http.ts";
import { audit, requireConsent } from "./supabase.ts";
import type { Admin } from "./supabase.ts";
import { notify } from "./push.ts";

const SEV = z.enum(["info", "watch", "see_doctor", "urgent"]);

const ReportSchema = z.object({
  document_type: z.enum(["lab_report", "prescription", "imaging", "discharge_summary", "other"]),
  report_date: z.string().nullable().describe("Sample collection or report date, YYYY-MM-DD"),
  lab_name: z.string().nullable(),
  name_on_report: z.string().nullable(),
  tests: z.array(z.object({
    test_code: z.enum(LAB_CODES),
    test_name: z.string(),
    value: z.number().nullable(),
    value_text: z.string().nullable(),
    unit: z.string().nullable(),
    ref_low: z.number().nullable(),
    ref_high: z.number().nullable(),
    ref_text: z.string().nullable(),
    unsure: z.string().nullable().describe("If any part of this line was hard to read (blurred, cut off, handwritten, ambiguous decimal), say what in a few words; otherwise null"),
  })),
  conditions_mentioned: z.array(z.object({ name: z.string(), evidence: z.string() })),
  medications_mentioned: z.array(z.object({ name: z.string(), dose: z.string().nullable(), frequency: z.string().nullable(), instructions: z.string().nullable() })),
  allergies_mentioned: z.array(z.string()),
  summary: z.string(),
  findings: z.array(z.object({ title: z.string(), explanation: z.string(), severity: SEV })),
  dietary_implications: z.array(z.object({ finding: z.string(), suggestion: z.string() })),
  questions_for_doctor: z.array(z.string()),
});

const REPORT_SYSTEM = `You read medical documents (lab reports, prescriptions, discharge summaries) for Ojas, a personal health app used in India, and explain them to the patient in plain language.

Extraction:
- Copy every test result exactly as printed: name, numeric value, unit, and the report's reference range (ref_low / ref_high when numeric, ref_text otherwise). Use value_text for non-numeric results.
- Be honest about legibility: set "unsure" on any line you could not read with confidence. Never guess a digit.
- Map each test to the closest test_code; use "other" when none fits. Ratios and derived values may be included.
- report_date: the sample collection date if printed, else the report date.
- name_on_report: the patient name exactly as printed.
- List conditions, medicines and allergies only if the document states them. Do not infer.

Explanation:
- summary: under 150 words, for someone without medical training. Say what is normal as well as what is not.
- findings: most important first. Severity: "info" normal or reassuring; "watch" mildly outside range or worth tracking; "see_doctor" should be discussed with a doctor; "urgent" needs prompt medical attention.
- dietary_implications: practical Indian food and lifestyle suggestions linked to findings. Food choices only; never medicines or supplements doses.
- questions_for_doctor: 2-5 short questions the patient could ask.
- If earlier results are provided, mention meaningful changes.
- If the patient name on the report differs from the person's name, say so in the summary.

${SAFETY_RULES}`;

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function nameTokens(s: string | null | undefined): Set<string> {
  return new Set((s ?? "").toLowerCase().replace(/\b(mr|mrs|ms|miss|dr|master|baby)\.?\b/g, " ").split(/[^a-z]+/).filter((t) => t.length >= 3));
}

export async function analyzeDocument(a: Admin, documentId: string, actorId: string | null): Promise<{ maxSeverity: Severity }> {
  const { data: doc, error } = await a.from("medical_documents").select("*").eq("id", documentId).single();
  if (error || !doc) throw new HttpError(404, "Document not found.");
  const userId: string = doc.user_id;
  // Defence in depth: only ever read files from the owner's own folder.
  if (!String(doc.storage_path).startsWith(`${userId}/`)) throw new HttpError(403, "This document's file is not in your folder.");
  await requireConsent(a, userId, ["health_data", "ai_processing"]);
  await checkBudget(a, userId);
  const stage = (progress: "reading" | "checking" | "saving" | null) =>
    a.from("medical_documents").update({ progress, progress_at: new Date().toISOString() }).eq("id", documentId);
  await a.from("medical_documents").update({ status: "processing", error: null, progress: "reading", progress_at: new Date().toISOString() }).eq("id", documentId);

  try {
    const profile = await loadProfile(a, userId);
    const { data: file, error: dlErr } = await a.storage.from("medical-documents").download(doc.storage_path);
    if (dlErr || !file) throw new HttpError(404, "The uploaded file could not be read.");
    const b64 = toBase64(await file.arrayBuffer());

    const { data: history } = await a.from("lab_results").select("test_code, test_name, value, unit, collected_on")
      .eq("user_id", userId).neq("document_id", documentId).order("collected_on", { ascending: false }).limit(80);
    const today = localDate(new Date(), profile.timezone);
    const about = [
      `Person: ${profile.display_name || "unknown"}, ${profile.sex ?? "sex not given"}, age ${profile.date_of_birth ? ageOn(profile.date_of_birth, today) : "unknown"}.`,
      history?.length
        ? `Earlier results: ${history.map((h) => `${h.test_name} ${h.value ?? "?"} ${h.unit ?? ""} (${h.collected_on})`).join("; ")}`
        : "No earlier results on file.",
      "Read the attached document and fill in every field.",
    ].join("\n");

    const fileBlock: Anthropic.Beta.BetaContentBlockParam = doc.mime_type === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: b64 } }
      : { type: "image", source: { type: "base64", media_type: doc.mime_type as "image/jpeg" | "image/png" | "image/webp", data: b64 } };

    const { data: r, model } = await structured({
      admin: a,
      task: "analyze_document",
      timeoutMs: 60_000,
      billTo: [userId],
      system: REPORT_SYSTEM,
      content: [fileBlock, { type: "text", text: about }],
      schema: ReportSchema,
      effort: "medium",
      maxTokens: 16000,
    });

    await stage("checking");
    const collected = r.report_date && /^\d{4}-\d{2}-\d{2}$/.test(r.report_date) ? r.report_date : today;
    const sex = profile.sex ?? "unspecified";
    let worst: Severity = "info";
    const safetyFindings: { title: string; explanation: string; severity: Severity }[] = [];
    const labRows = r.tests.map((t) => {
      const ev = evaluateLab({ code: t.test_code, value: t.value, unit: t.unit, sex, refLow: t.ref_low, refHigh: t.ref_high });
      worst = maxSeverity(worst, ev.severity);
      if ((ev.severity === "see_doctor" || ev.severity === "urgent") && ev.message) {
        safetyFindings.push({ title: `${t.test_name}: ${t.value ?? t.value_text} ${t.unit ?? ""}`.trim(), explanation: ev.message, severity: ev.severity });
      }
      return {
        user_id: userId,
        document_id: documentId,
        test_code: t.test_code,
        test_name: t.test_name.slice(0, 120),
        value: t.value,
        value_text: t.value_text,
        unit: t.unit,
        ref_low: t.ref_low,
        ref_high: t.ref_high,
        ref_text: t.ref_text,
        flag: ev.flag,
        severity: ev.severity,
        note: ev.message,
        collected_on: collected,
        provenance: "clinical_extracted",
        needs_check: false as boolean,
        check_reason: null as string | null,
      };
    });
    // Values to check against the paper: the AI's own doubts plus fixed plausibility rules.
    r.tests.forEach((t, i) => {
      const why = checkReason(t, t.unsure);
      if (why) { labRows[i].needs_check = true; labRows[i].check_reason = why; }
    });
    for (const f of r.findings) worst = maxSeverity(worst, f.severity);
    // Safety-check findings the AI did not already raise at the same level.
    const aiTitles = r.findings.map((f) => f.title.toLowerCase());
    const extraFindings = safetyFindings.filter((s) => !aiTitles.some((t) => t.includes(s.title.split(":")[0].toLowerCase())));

    await stage("saving");
    await a.from("lab_results").delete().eq("document_id", documentId);
    if (labRows.length) {
      const { error: insErr } = await a.from("lab_results").insert(labRows);
      if (insErr) throw insErr;
    }

    const codes = new Set(r.tests.map((t) => t.test_code).filter((c) => c !== "other"));
    const trends = labTrend([
      ...(history ?? []).filter((h) => codes.has(h.test_code) && h.value != null).map((h) => ({ code: h.test_code, value: Number(h.value), date: h.collected_on })),
      ...r.tests.filter((t) => t.value != null && t.test_code !== "other").map((t) => ({ code: t.test_code, value: t.value as number, date: collected })),
    ]).map((t) => ({ ...t, label: LAB_LABELS[t.code as keyof typeof LAB_LABELS] ?? t.code }));

    const reportNames = nameTokens(r.name_on_report);
    const mine = nameTokens(profile.display_name);
    const nameMismatch = reportNames.size > 0 && mine.size > 0 && ![...reportNames].some((t) => mine.has(t));

    const { error: anErr } = await a.from("document_analyses").upsert({
      document_id: documentId,
      user_id: userId,
      model,
      summary: r.summary,
      findings: [...r.findings, ...extraFindings.map((f) => ({ ...f, source: "safety_check" }))],
      dietary_implications: r.dietary_implications,
      questions_for_doctor: r.questions_for_doctor,
      trends,
      extracted: { conditions: r.conditions_mentioned, medications: r.medications_mentioned, allergies: r.allergies_mentioned },
      max_severity: worst,
      name_mismatch: nameMismatch,
    }, { onConflict: "document_id" });
    if (anErr) throw anErr;

    await a.from("medical_documents").update({
      status: "analyzed",
      progress: null,
      doc_type: r.document_type,
      report_date: collected,
      lab_name: r.lab_name,
      name_on_report: r.name_on_report,
    }).eq("id", documentId);
    await audit(a, { user_id: userId, actor_id: actorId, action: "ai_analyzed", entity: "medical_documents", entity_id: documentId, details: { model, tests: labRows.length } });

    const urgent = worst === "urgent";
    await notify(a, userId, "report", {
      title: urgent ? "Report needs prompt attention" : "Your report is explained",
      body: urgent ? "One or more results need prompt medical attention. Please read the summary and contact a doctor." : r.summary.slice(0, 140),
      url: `/health/records/${documentId}`,
      tag: `report-${documentId}`,
    }, null, urgent);
    return { maxSeverity: worst };
  } catch (e) {
    await a.from("medical_documents").update({ status: "failed", progress: null, error: e instanceof HttpError ? e.message : "Analysis failed. Please try again." }).eq("id", documentId);
    throw e;
  }
}
