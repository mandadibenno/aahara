// Search your health record in plain words. Matching is done by rules (core/records.ts) over your
// own records only. If you've allowed AI, it may then write a short answer from those matches,
// citing each one; it sees nothing else and its citations are checked against the matches.
import { z } from "zod";
import { HttpError, json, readJson, serve } from "../_shared/http.ts";
import { hasConsent, requireUser } from "../_shared/supabase.ts";
import { checkBudget, SAFETY_RULES, structured } from "../_shared/ai.ts";
import { searchRecords } from "../_shared/core/records.ts";
import type { SearchData, Source } from "../_shared/core/records.ts";

const AnswerSchema = z.object({
  answered: z.boolean().describe("false if the sources don't answer the question"),
  answer: z.string().describe("At most 90 words. Put [n] after each fact, n being the source number."),
});

const SYSTEM = `You answer a person's question about their own health records for Ojas, a personal health app in India.
- Use ONLY the numbered sources given. Never add facts, values or dates that aren't in them.
- After every fact, cite its source as [n]. A fact without a source must not be written.
- If the sources don't answer the question, set answered to false and say briefly what was found instead.
- Plain language, at most 90 words. Don't diagnose and don't suggest starting, stopping or changing medicines.
${SAFETY_RULES}`;

serve(async (req) => {
  const { user, admin: a } = await requireUser(req);
  const { query, ai } = await readJson<{ query?: string; ai?: boolean }>(req);
  const q = String(query ?? "").trim().slice(0, 300);
  if (q.length < 2) throw new HttpError(400, "Type what you're looking for.");

  const own = <T>(p: PromiseLike<{ data: T[] | null; error: unknown }>) => p.then((r) => { if (r.error) throw r.error; return r.data ?? []; });
  const [labs, documents, analyses, conditions, medications] = await Promise.all([
    own(a.from("lab_results").select("id, test_code, test_name, value, value_text, unit, ref_low, ref_high, flag, collected_on, document_id, verified_at").eq("user_id", user.id).or("needs_check.eq.false,verified_at.not.is.null").order("collected_on", { ascending: false }).limit(2000)),
    own(a.from("medical_documents").select("id, file_name, doc_type, report_date, lab_name, created_at").eq("user_id", user.id).eq("status", "analyzed")),
    own(a.from("document_analyses").select("document_id, summary, findings").eq("user_id", user.id)),
    own(a.from("health_conditions").select("id, name, status, notes, created_at, source_document_id").eq("user_id", user.id)),
    own(a.from("medications").select("id, name, dose, frequency, active, start_date, created_at, source_document_id").eq("user_id", user.id)),
  ]);
  const data = { labs, documents, analyses, conditions, medications } as unknown as SearchData;
  const sources: Source[] = searchRecords(q, data, 12);

  let answer: { text: string; citations: number[]; answered: boolean } | null = null;
  let note: string | null = null;
  if (ai && sources.length) {
    if (!(await hasConsent(a, user.id, "ai_processing"))) {
      note = "Turn on AI in Settings to get a written answer. The matching records are below.";
    } else {
      try {
        await checkBudget(a, user.id);
        const list = sources.map((s, i) => `[${i + 1}] ${s.date ?? "undated"} · ${s.kind} · ${s.title}${s.detail ? ` · ${s.detail}` : ""}`).join("\n");
        const { data: r } = await structured({
          admin: a, task: "records_search", billTo: [user.id], timeoutMs: 20_000, effort: "low", maxTokens: 1500,
          system: SYSTEM, content: `Question: ${q}\n\nSources:\n${list}`, schema: AnswerSchema,
        });
        // Keep only citations that point at a real source, and drop any that don't.
        const cited = [...r.answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
        const valid = [...new Set(cited.filter((n) => n >= 1 && n <= sources.length))];
        const text = r.answer.replace(/\[(\d+)\]/g, (m, n) => (Number(n) >= 1 && Number(n) <= sources.length ? m : "")).trim();
        if (valid.length || !r.answered) answer = { text, citations: valid, answered: r.answered && valid.length > 0 };
        else note = "The AI answer had no sources, so it isn't shown. The matching records are below.";
      } catch (e) {
        note = e instanceof HttpError && e.status === 402 ? e.message : "A written answer isn't available right now. The matching records are below.";
      }
    }
  }
  return json(req, { sources, answer, note });
});
