// Conversational health assistant with the person's own context and
// long-term memory. Streams the reply as Server-Sent Events.
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { aiModel, aiProvider, anthropic, backupAvailable, backupModel, checkBudget, geminiThinking, geminiUnavailable, recordUsage, SAFETY_RULES, toHttpError } from "../_shared/ai.ts";
import { matchDataQuestion } from "../_shared/core/dataAnswers.ts";
import { symptomAlert } from "../_shared/core/vitals.ts";
import { answerIntent, offlineSnapshot } from "../_shared/dataAnswers.ts";
import { BLOCKED, generateStream, jsonSchema, systemInstruction, usageOf } from "../_shared/gemini.ts";
import type { Content, Part } from "../_shared/gemini.ts";
import type { Effort } from "../_shared/ai.ts";
import { corsHeaders, HttpError, readJson, serve } from "../_shared/http.ts";
import { requireConsent, requireUser } from "../_shared/supabase.ts";
import { contextText, languageInstruction, memberContext } from "../_shared/health.ts";
import type { Admin } from "../_shared/supabase.ts";
import { addDays, localDate, localTime } from "../_shared/core/time.ts";
import { FOODS } from "../_shared/core/foods-data.ts";
import { formatQty } from "../_shared/core/grocery.ts";
import { groceryList, kitchenScope } from "../_shared/grocery.ts";

const ASSISTANT_SYSTEM =
  `You are Ojas, a personal nutrition, fitness and health assistant in India. You know the user's profile, targets, lab results, meal plans and remembered preferences (given below). Answer like a knowledgeable, friendly dietitian and coach.

- Be specific to this person: use their numbers, foods, routine and goals. Prefer practical Indian and South Indian home food.
- Be brief by default (under 150 words) unless asked for detail. Use short lists when they help.
- Explain lab results in plain language when asked, but do not diagnose. For anything that needs a doctor, say so plainly.
- Write plain text: no Markdown symbols like ** or #. Short lines and simple "- " bullets are fine.
- If the user mentions symptoms such as chest pain, fainting, severe breathlessness, very high or low blood sugar, thoughts of self-harm, or disordered eating, put safety first and direct them to medical help.
- Never advise changing prescribed medicines or doses.
- When the user shares a lasting preference, routine, dislike, goal or feedback on plans, call the remember tool after writing your reply. Do not remember one-off details, and never remember something the user asks you to forget.
- Kitchen and groceries: you can see what's at home and the week's shopping list. For "what can I cook with what's at home", suggest dishes that mostly use what's there (expiring items first) and say what's missing. For a cheaper list, suggest specific swaps of listed ingredients and say they can apply a swap in Grocery (tap the item, then Alternatives). You cannot change the list, stock or plan yourself: never say you did. Quantities on the list are calculated from the plan; prices are only the ones they entered, so never invent prices.

${SAFETY_RULES}`;

/** The person's own journal from the last 7 days (symptoms, mood, digestion), for this private chat only. */
async function journalContext(a: Admin, userId: string, now: Date): Promise<string> {
  const since = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const { data } = await a.from("journal_entries").select("kind, logged_at, name, severity, mood, stress, energy, stool, tags").eq("user_id", userId)
    .in("kind", ["symptom", "mood", "digestion"]).gte("logged_at", since).order("logged_at", { ascending: false }).limit(30);
  if (!data?.length) return "";
  const sev = ["", "mild", "moderate", "severe"];
  const day = (t: string) => t.slice(0, 10);
  const symptoms = data.filter((e) => e.kind === "symptom").map((e) => `${e.name} (${sev[e.severity ?? 0]}, ${day(e.logged_at)})`);
  const moods = data.filter((e) => e.kind === "mood");
  const avg = (k: "mood" | "stress" | "energy") => {
    const v = moods.map((m) => m[k]).filter((x): x is number => x != null);
    return v.length ? (v.reduce((s, x) => s + x, 0) / v.length).toFixed(1) : null;
  };
  const gut = data.filter((e) => e.kind === "digestion").flatMap((e) => e.tags ?? []);
  return [
    symptoms.length ? `Symptoms logged (last 7 days): ${symptoms.join("; ")}.` : "",
    moods.length ? `Mood check-ins: ${moods.length}, average mood ${avg("mood")}/5${avg("stress") ? `, stress ${avg("stress")}/5` : ""}${avg("energy") ? `, energy ${avg("energy")}/5` : ""}.` : "",
    gut.length ? `Digestion notes: ${[...new Set(gut)].join(", ")}.` : "",
  ].filter(Boolean).join("\n");
}

/** What's at home and still to buy this week, so the assistant can help with cooking and shopping questions. */
async function kitchenContext(a: Admin, userId: string, today: string): Promise<string> {
  const scope = await kitchenScope(a, userId);
  const [{ data: pantry }, week] = await Promise.all([
    a.from("pantry_items").select("name, quantity, unit, expires_on, food_key").eq("scope_id", scope).limit(80),
    groceryList(a, userId, today, "week"),
  ]);
  const foods = new Map(FOODS.map((f) => [f.key, f]));
  const home = (pantry ?? []).filter((p) => p.quantity == null || Number(p.quantity) > 0).map((p) => {
    const f = p.food_key ? foods.get(p.food_key) : undefined;
    const q = p.quantity == null ? "" : ` ${f ? formatQty(Number(p.quantity), f) : `${p.quantity} ${p.unit}`}`;
    return `${p.name.split(/[,(]/)[0].trim()}${q}${p.expires_on ? ` (use by ${p.expires_on})` : ""}`;
  });
  const buy = week.lines.filter((l) => l.status !== "in_cart").map((l) => `${l.name.split(/[,(]/)[0].trim()}${l.buy_label ? ` ${l.buy_label}` : ""}${l.price_per_unit != null ? ` (last paid ₹${l.price_per_unit}/${l.unit === "pc" ? "pc" : l.unit === "ml" ? "L" : "kg"})` : ""}`);
  return [
    `At home (kitchen stock): ${home.join(", ") || "nothing recorded"}.`,
    `Still to buy for the next 7 days of plans: ${buy.join(", ") || "nothing"}.${week.budget ? ` Estimated ₹${week.budget.amount} for the ${week.budget.priced} items with a known price.` : ""}`,
  ].join("\n");
}

const rememberTool: Anthropic.Beta.BetaTool = {
  name: "remember",
  description:
    "Save a durable fact about the user for future conversations and meal plans (preferences, routines, dislikes, goals, feedback). Call it after you have written your reply.",
  strict: true,
  eager_input_streaming: true,
  input_schema: {
    type: "object",
    properties: {
      kind: { type: "string", enum: ["preference", "habit", "fact", "goal", "feedback", "health"] },
      content: { type: "string", description: 'One short third-person sentence, e.g. "Prefers ragi dosa to oats for breakfast."' },
    },
    required: ["kind", "content"],
    additionalProperties: false,
  },
};
/** Chat waits at most this long for Gemini to start answering (all models together) before the backup. */
const CHAT_START_MS = 10_000;
const MemoryInput = z.object({ kind: z.enum(["preference", "habit", "fact", "goal", "feedback", "health"]), content: z.string().min(3).max(500) });

serve(async (req) => {
  const { user, admin: a } = await requireUser(req);
  const body = await readJson<{ conversation_id?: string; message?: string }>(req);
  const text = body.message?.trim() ?? "";
  if (!text) throw new HttpError(400, "Type a message.");
  if (text.length > 4000) throw new HttpError(413, "Please keep messages under 4,000 characters.");
  // Questions about saved meals, groceries and reminders are answered from the data: no AI, so they
  // work when Gemini is busy, and need no AI consent or budget.
  const lookup = matchDataQuestion(text);
  // Emergencies are recognised by rules, not AI, and answered at once: no consent, budget or model needed.
  const alert = symptomAlert(text);
  // Everything before the AI call runs side by side: done one after another, these lookups
  // added a second or more before the first word.
  const [, , { data: prof }] = await Promise.all([
    lookup || alert ? null : requireConsent(a, user.id, ["ai_processing"]),
    lookup || alert ? null : checkBudget(a, user.id),
    a.from("profiles").select("timezone").eq("id", user.id).single(),
  ]);
  const tz = prof?.timezone ?? "Asia/Kolkata";
  const now = new Date();
  const today = localDate(now, tz);

  const conversation = (async () => {
    let id = body.conversation_id ?? null;
    let history: { role: string; content: string }[] = [];
    if (id) {
      const { data } = await a.from("ai_conversations").select("id").eq("id", id).eq("user_id", user.id).maybeSingle();
      if (!data) throw new HttpError(404, "Conversation not found.");
      const { data: h } = await a.from("ai_messages").select("role, content").eq("conversation_id", id)
        .order("created_at", { ascending: false }).limit(20);
      history = h ?? [];
    } else {
      const { data, error } = await a.from("ai_conversations").insert({ user_id: user.id, title: text.slice(0, 60) }).select("id").single();
      if (error) throw error;
      id = data.id as string;
    }
    // Saved after the history is read, so the question isn't sent twice.
    await a.from("ai_messages").insert({ conversation_id: id, user_id: user.id, role: "user", content: text });
    return { id: id as string, history };
  })();
  const encoder = new TextEncoder();
  const sse = (obj: unknown) => encoder.encode(`data: ${JSON.stringify(obj)}

`);
  if (lookup || alert) {
    const [{ id }, reply] = await Promise.all([
      conversation,
      alert ? Promise.resolve(`${alert.title}. ${alert.message}\n\n${alert.call.label}: ${alert.call.number}`) : answerIntent(a, user.id, lookup!, tz, now),
    ]);
    await Promise.all([
      a.from("ai_messages").insert({ conversation_id: id, user_id: user.id, role: "assistant", content: reply }),
      a.from("ai_conversations").update({ updated_at: new Date().toISOString() }).eq("id", id),
    ]);
    const body = new Blob([sse({ type: "text", text: reply }), sse({ type: "source", text: alert ? "Safety guidance" : "From your saved data" }), sse({ type: "done", conversation_id: id })]);
    return new Response(body.stream(), { headers: { ...corsHeaders(req), "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-store", "X-Conversation-Id": id } });
  }

  const planFor = (date: string) =>
    a.from("meal_plans").select("content").contains("member_ids", [user.id]).eq("plan_date", date).eq("status", "ready").order("created_at", { ascending: false }).limit(1).maybeSingle();
  const [{ id: conversationId, history }, ctx, { data: todayLogs }, { data: plan }, { data: nextPlan }] = await Promise.all([
    conversation,
    memberContext(a, user.id, today, "A", { fitness: true }),
    a.from("food_logs").select("meal_slot, description, kcal, protein_g").eq("user_id", user.id).eq("log_date", today),
    planFor(today),
    planFor(addDays(today, 1)),
  ]);
  const [kitchen, journal] = await Promise.all([kitchenContext(a, user.id, today).catch(() => ""), journalContext(a, user.id, now).catch(() => "")]);
  const meals = (p: { content: { meals?: { time: string; title: string }[] } }) => (p.content.meals ?? []).map((m) => `${m.time} ${m.title}`).join("; ");
  const context = [
    languageInstruction(ctx.profile.language).trim(),
    `Now: ${today} ${localTime(now, tz)} (${tz}).`,
    contextText(ctx),
    `Logged today: ${
      (todayLogs ?? []).map((l) => `${l.meal_slot}: ${l.description ?? "meal"} (${Math.round(l.kcal)} kcal, P ${Math.round(l.protein_g)} g)`).join("; ") ||
      "nothing yet"
    }.`,
    plan?.content ? `Today's plan: ${meals(plan)}.` : "No plan for today.",
    nextPlan?.content ? `Tomorrow's plan: ${meals(nextPlan)}.` : "No plan for tomorrow yet.",
    kitchen,
    journal,
  ].filter(Boolean).join("\n");

  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...(history ?? []).reverse().map((m) => ({ role: m.role as "user" | "assistant", content: m.content })),
    { role: "user", content: text },
  ];
  const system: Anthropic.Beta.BetaTextBlockParam[] = [
    { type: "text", text: ASSISTANT_SYSTEM, cache_control: { type: "ephemeral" } },
    { type: "text", text: `About the user:\n${context}` },
  ];
  const effort = (Deno.env.get("AI_EFFORT_CHAT") as Effort) || "medium";

  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
      let reply = "";
      const memories: z.infer<typeof MemoryInput>[] = [];
      const refuse = () => {
        const t = "I can't help with that one. If it's a medical concern, please speak to your doctor.";
        reply += t;
        send({ type: "text", text: t });
      };
      /** Claude: the main model when AI_PROVIDER is anthropic, or Haiku as the backup when Gemini is down. */
      async function claude(model: string, backup: boolean) {
          let turn = messages;
          for (let i = 0; i < 3; i++) {
            const s = anthropic().beta.messages.stream({
              model,
              max_tokens: 8000,
              // The backup (Haiku) has no server-side fallback and answers at low effort, quickly.
              ...(backup ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
              thinking: { type: "adaptive" },
              output_config: { effort: backup ? "low" : effort },
              system,
              tools: [rememberTool],
              messages: turn,
            }, backup ? { timeout: 25_000, maxRetries: 0 } : undefined);
            s.on("text", (delta) => {
              reply += delta;
              send({ type: "text", text: delta });
            });
            const msg = await s.finalMessage();
            await recordUsage(a, [user.id], "assistant", msg.model ?? model, msg.usage);
            if (msg.stop_reason === "refusal") {
              refuse();
              break;
            }
            const uses = msg.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
            if (msg.stop_reason !== "tool_use" || !uses.length) break;
            const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
            for (const u of uses) {
              const parsed = MemoryInput.safeParse(u.input);
              if (parsed.success) memories.push(parsed.data);
              results.push(parsed.success
                ? { type: "tool_result", tool_use_id: u.id, content: "Saved." }
                : { type: "tool_result", tool_use_id: u.id, content: "Invalid input; nothing saved.", is_error: true });
            }
            if (reply.trim()) break; // the answer is already written
            turn = [...turn, { role: "assistant", content: msg.content as Anthropic.Beta.BetaContentBlockParam[] }, { role: "user", content: results }];
          }
      }
      try {
        if (aiProvider() === "gemini") {
          try {
          // Gemini: same loop, with Gemini's content and function-call shapes.
          let turn: Content[] = messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: String(m.content) }] }));
          for (let i = 0; i < 3; i++) {
            const modelParts: Part[] = [];
            const calls: { name: string; args: unknown; id?: string }[] = [];
            let usage, usedModel = "gemini", finish = "", blocked = false;
            for await (
              const chunk of generateStream({
                systemInstruction: systemInstruction([
                  ASSISTANT_SYSTEM,
                  `About the user:
${context}`,
                ]),
                contents: turn,
                tools: [{
                  functionDeclarations: [
                    { name: rememberTool.name, description: rememberTool.description, parametersJsonSchema: jsonSchema(MemoryInput) },
                  ],
                }],
                generationConfig: { maxOutputTokens: 8000, ...geminiThinking(effort) },
              }, { deadlineMs: CHAT_START_MS })
            ) {
              usedModel = chunk.model;
              if (chunk.usageMetadata) usage = chunk.usageMetadata;
              if (chunk.promptFeedback?.blockReason) blocked = true;
              const c = chunk.candidates?.[0];
              if (c?.finishReason) finish = c.finishReason;
              for (const p of c?.content?.parts ?? []) {
                modelParts.push(p);
                if (typeof p.text === "string" && !p.thought) {
                  reply += p.text;
                  send({ type: "text", text: p.text });
                }
                const fc = p.functionCall as { name: string; args: unknown; id?: string } | undefined;
                if (fc) calls.push(fc);
              }
            }
            await recordUsage(a, [user.id], "assistant", usedModel, usageOf(usage));
            if (blocked || BLOCKED.has(finish)) {
              refuse();
              break;
            }
            if (!calls.length) break;
            const responses: Part[] = [];
            for (const fc of calls) {
              const parsed = MemoryInput.safeParse(fc.args);
              if (parsed.success) memories.push(parsed.data);
              responses.push({
                functionResponse: {
                  name: fc.name,
                  ...(fc.id ? { id: fc.id } : {}),
                  response: parsed.success ? { result: "Saved." } : { error: "Invalid input; nothing saved." },
                },
              });
            }
            if (reply.trim()) break;
            turn = [...turn, { role: "model", parts: modelParts }, { role: "user", parts: responses }];
          }
          } catch (e) {
            // Gemini busy, down or too slow to start, and nothing written yet: use the backup, or say so plainly.
            if (reply.trim() || !geminiUnavailable(e)) throw e;
            if (backupAvailable()) {
              send({ type: "status", text: "Gemini is busy, asking the backup AI…" });
              await claude(backupModel(), true);
            } else {
              const snap = await offlineSnapshot(a, user.id, tz).catch(() => "");
              const t = `The AI is busy right now, so I can't answer that one. Please try again in a minute.${snap ? `

${snap}` : ""}

Questions about your meals, cooking steps, groceries and reminders still work: try "What's for dinner?" or "What's on my grocery list?"`;
              reply += t;
              send({ type: "text", text: t });
              send({ type: "source", text: "From your saved data" });
            }
          }
        } else {
          await claude(aiModel(), false);
        }
        if (reply.trim()) {
          await a.from("ai_messages").insert({ conversation_id: conversationId, user_id: user.id, role: "assistant", content: reply.slice(0, 20000) });
        }
        if (memories.length) {
          await a.from("ai_memories").insert(
            memories.slice(0, 3).map((m) => ({ user_id: user.id, kind: m.kind, content: m.content, source: "assistant", confidence: 0.8 })),
          );
          send({ type: "memories", items: memories.slice(0, 3) });
        }
        await a.from("ai_conversations").update({ updated_at: new Date().toISOString() }).eq("id", conversationId);
        send({ type: "done", conversation_id: conversationId });
      } catch (e) {
        send({ type: "error", message: toHttpError(e).message });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: {
      ...corsHeaders(req),
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-store",
      "X-Conversation-Id": conversationId ?? "",
    },
  });
});
