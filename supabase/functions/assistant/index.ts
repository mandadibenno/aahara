// The one Ojas assistant: conversation, health questions and app actions, streamed as Server-Sent Events.
//
// - Questions answerable from saved data, and emergencies, are handled by rules first (no AI).
// - Otherwise the router picks the provider (core/airouter.ts); a provider that doesn't start answering
//   in time is replaced by the next authorised one, but never after any text or action has happened.
// - Context is compact (profile, targets, today); kitchen, journal, readings and plans are fetched by
//   tools only when the question needs them, instead of sending the whole history every time.
// - Actions go through validated tools (aitools.ts), are idempotent per message and can be undone.
// - Every answer passes the output safety check (core/aisafety.ts), whichever model wrote it.
//
// Events: text, status, action {id, tool, summary, undoable}, alert {text}, source, done, error.
import { checkBudget, SAFETY_RULES } from "../_shared/ai.ts";
import { loadConfig, noteOutage, noteSuccess, recordAttempt, routeFor } from "../_shared/aiconfig.ts";
import { chatEffort, noRouteMessage, PROVIDER_LABEL } from "../_shared/core/airouter.ts";
import { checkOutput } from "../_shared/core/aisafety.ts";
import { matchDataQuestion } from "../_shared/core/dataAnswers.ts";
import { symptomAlert } from "../_shared/core/vitals.ts";
import { answerIntent, offlineSnapshot } from "../_shared/dataAnswers.ts";
import { errorCode, openChat, toHttpError, unavailable } from "../_shared/llm.ts";
import { safetyId } from "../_shared/openai.ts";
import { runTool, TOOLS, undoAction } from "../_shared/aitools.ts";
import type { ActionCard } from "../_shared/aitools.ts";
import { corsHeaders, HttpError, json, readJson, serve } from "../_shared/http.ts";
import { requireConsent, requireUser } from "../_shared/supabase.ts";
import { contextText, languageInstruction, memberContext } from "../_shared/health.ts";
import { addDays, localDate, localTime } from "../_shared/core/time.ts";

const ASSISTANT_SYSTEM =
  `You are Ojas, a personal nutrition, fitness and health assistant in India. You know the user's profile, targets and today's plan (given below), and you can look things up and act in the app with tools. Answer like a knowledgeable, friendly dietitian and coach.

- Be specific to this person: use their numbers, foods, routine and goals. Prefer practical Indian and South Indian home food.
- Be brief by default (under 150 words) unless asked for detail. Use short lists when they help.
- Don't ask for things you already know from the context or can look up with a tool.
- Explain lab results in plain language when asked, but do not diagnose. For anything that needs a doctor, say so plainly.
- Write plain text: no Markdown symbols like ** or #. Short lines and simple "- " bullets are fine.
- If the user mentions symptoms such as chest pain, fainting, severe breathlessness, very high or low blood sugar, thoughts of self-harm, or disordered eating, put safety first and direct them to medical help.
- Never advise starting, stopping or changing prescribed medicines or doses. You cannot create medicine reminders.

Tools and actions:
- Use a tool when the person asks you to do something in the app (log water, food, weight, a reading or a workout; add to the grocery list; mark things at home; set a reminder; make a meal plan), or when you need their kitchen, recent health or a plan to answer.
- For several steps ("make tomorrow's plan, check what's at home, update my list, remind me this evening"), do them in order with the tools, then confirm in one short message what was done.
- Only say something was done when the tool result says so. If a tool returns an error or needs confirmation, say so and ask.
- Numbers (calories, quantities, totals, ranges) come from tool results; never make them up. Prices are only those the person entered.
- When the person shares a lasting preference, routine, dislike, goal or feedback on plans, call remember. Never remember something they asked you to forget.

${SAFETY_RULES}`;

/** How long a provider may take to start answering before the next one is tried. */
const START_MS = 12_000;
const IDLE_MS = 30_000;
const MAX_ROUNDS = 6;
const MAX_ACTIONS = 8;

serve(async (req) => {
  const { user, admin: a } = await requireUser(req);
  const body = await readJson<{ conversation_id?: string; message?: string; request_id?: string; action?: string; action_id?: string }>(req);

  if (body.action === "undo") {
    if (!body.action_id || !/^[0-9a-f-]{36}$/.test(body.action_id)) throw new HttpError(400, "Which action?");
    return json(req, await undoAction(a, user.id, body.action_id));
  }

  const text = body.message?.trim() ?? "";
  if (!text) throw new HttpError(400, "Type a message.");
  if (text.length > 4000) throw new HttpError(413, "Please keep messages under 4,000 characters.");
  // A retried request carries the same id, so its actions aren't repeated.
  const requestId = body.request_id && /^[0-9a-f-]{36}$/.test(body.request_id) ? body.request_id : crypto.randomUUID();
  // Questions about saved meals, groceries and reminders are answered from the data: no AI, so they
  // work when the AI services are busy, and need no AI consent or budget.
  const lookup = matchDataQuestion(text);
  // Emergencies are recognised by rules, not AI, and answered at once: no consent, budget or model needed.
  const alert = symptomAlert(text);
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
        .order("created_at", { ascending: false }).limit(12);
      history = h ?? [];
    } else {
      const { data, error } = await a.from("ai_conversations").insert({ user_id: user.id, title: text.slice(0, 60) }).select("id").single();
      if (error) throw error;
      id = data.id as string;
    }
    await a.from("ai_messages").insert({ conversation_id: id, user_id: user.id, role: "user", content: text });
    return { id: id as string, history };
  })();
  const encoder = new TextEncoder();
  const sse = (obj: unknown) => encoder.encode(`data: ${JSON.stringify(obj)}\n\n`);
  const headers = (id: string) => ({ ...corsHeaders(req), "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-store", "X-Conversation-Id": id });

  if (lookup || alert) {
    const [{ id }, reply] = await Promise.all([
      conversation,
      alert ? Promise.resolve(`${alert.title}. ${alert.message}\n\n${alert.call.label}: ${alert.call.number}`) : answerIntent(a, user.id, lookup!, tz, now),
    ]);
    await Promise.all([
      a.from("ai_messages").insert({ conversation_id: id, user_id: user.id, role: "assistant", content: reply }),
      a.from("ai_conversations").update({ updated_at: new Date().toISOString() }).eq("id", id),
    ]);
    const out = new Blob([sse({ type: "text", text: reply }), sse({ type: "source", text: alert ? "Safety guidance" : "From your saved data" }), sse({ type: "done", conversation_id: id })]);
    return new Response(out.stream(), { headers: headers(id) });
  }

  // Compact context: who they are and today. Everything else is a tool call away.
  const planFor = (date: string) =>
    a.from("meal_plans").select("content").contains("member_ids", [user.id]).eq("plan_date", date).eq("status", "ready").order("created_at", { ascending: false }).limit(1).maybeSingle();
  const [{ id: conversationId, history }, ctx, { data: todayLogs }, { data: plan }, { data: nextPlan }, sid] = await Promise.all([
    conversation,
    memberContext(a, user.id, today, "A", { fitness: true }),
    a.from("food_logs").select("meal_slot, description, kcal, protein_g").eq("user_id", user.id).eq("log_date", today),
    planFor(today),
    planFor(addDays(today, 1)),
    safetyId(user.id),
  ]);
  const meals = (p: { content: { meals?: { time: string; title: string }[] } }) => (p.content.meals ?? []).map((m) => `${m.time} ${m.title}`).join("; ");
  const context = [
    "About the user:",
    languageInstruction(ctx.profile.language).trim(),
    `Now: ${today} ${localTime(now, tz)} (${tz}). Tomorrow is ${addDays(today, 1)}.`,
    contextText(ctx),
    `Logged today: ${(todayLogs ?? []).map((l) => `${l.meal_slot}: ${l.description ?? "meal"} (${Math.round(l.kcal)} kcal, P ${Math.round(l.protein_g)} g)`).join("; ") || "nothing yet"}.`,
    plan?.content ? `Today's plan: ${meals(plan)}.` : "No plan for today.",
    nextPlan?.content ? `Tomorrow's plan: ${meals(nextPlan)}.` : "No plan for tomorrow yet.",
  ].filter(Boolean).join("\n");

  const config = await loadConfig(a);
  const base = config.routes.find((r) => r.task === "assistant")?.effort ?? "low";
  const effort = chatEffort(text, base);
  const { routing } = await routeFor(a, "assistant", { effort, userIds: [user.id] });
  const cancel = new AbortController();
  req.signal?.addEventListener("abort", () => cancel.abort(), { once: true });

  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj: unknown) => {
        try {
          controller.enqueue(sse(obj));
        } catch { /* client went away */ }
      };
      let reply = "";
      let started = false; // text sent or an action taken: no switching provider after this
      const actions: ActionCard[] = [];
      const onText = (t: string) => {
        started = true;
        reply += t;
        send({ type: "text", text: t });
      };
      try {
        if (!routing.candidates.length) {
          const snap = await offlineSnapshot(a, user.id, tz).catch(() => "");
          onText(`${noRouteMessage(routing)}${snap ? `\n\n${snap}` : ""}\n\nQuestions about your meals, groceries and reminders still work: try "What's for dinner?"`);
          send({ type: "source", text: "From your saved data" });
        }
        let from: (typeof routing.candidates)[number]["provider"] | null = null;
        let attempt = 0;
        for (const c of routing.candidates) {
          attempt++;
          if (from) send({ type: "status", text: `${PROVIDER_LABEL[from]} is busy, switching to ${PROVIDER_LABEL[c.provider]}…` });
          const chat = openChat({
            provider: c.provider, model: c.model, effort: routing.effort, system: ASSISTANT_SYSTEM, context,
            history: (history ?? []).slice().reverse().map((m) => ({ role: m.role as "user" | "assistant", content: m.content })),
            user: text, tools: TOOLS, maxTokens: 6000, startMs: START_MS, idleMs: IDLE_MS, signal: cancel.signal, safetyId: sid,
          });
          try {
            for (let round = 0; round < MAX_ROUNDS; round++) {
              const r = await chat.round(onText);
              noteSuccess(c.provider);
              await recordAttempt(a, {
                userIds: [user.id], task: "assistant", provider: c.provider, model: r.model, usage: r.usage,
                status: r.refused ? "refused" : "ok", attempt, fallbackFrom: from, latencyMs: r.latencyMs, firstTokenMs: r.firstTokenMs, requestId,
              });
              if (r.refused) {
                onText(`${reply ? "\n\n" : ""}I can't help with that one. If it's a medical concern, please speak to your doctor.`);
                break;
              }
              if (!r.calls.length) {
                if (r.truncated) onText("…");
                break;
              }
              started = true;
              const results = [];
              for (const call of r.calls) {
                if (actions.length >= MAX_ACTIONS) {
                  results.push({ call, output: { error: "Too many actions in one message. Ask the person to continue in a new message." } });
                  continue;
                }
                const out = await runTool({
                  a, userId: user.id, tz, today, now, conversationId, requestId, signal: cancel.signal,
                  status: (t) => send({ type: "status", text: t }),
                }, call);
                if (out.action) {
                  actions.push(out.action);
                  send({ type: "action", ...out.action });
                }
                if (out.urgent) send({ type: "alert", text: out.urgent });
                results.push({ call, output: out.output });
              }
              chat.addResults(results);
            }
            break; // this provider finished the turn
          } catch (e) {
            if (cancel.signal.aborted) throw new HttpError(499, "Stopped.", "cancelled");
            const outage = unavailable(e);
            if (outage) noteOutage(c.provider);
            await recordAttempt(a, {
              userIds: [user.id], task: "assistant", provider: c.provider, model: c.model, usage: { input: 0, cached: 0, cacheWrite: 0, output: 0, reasoning: 0 },
              status: "error", attempt, fallbackFrom: from, errorCode: errorCode(e), requestId,
            });
            // Switch only before anything was said or done, and only on an outage.
            if (started || !outage) throw e;
            from = c.provider;
            if (c === routing.candidates[routing.candidates.length - 1]) {
              const snap = await offlineSnapshot(a, user.id, tz).catch(() => "");
              onText(`The AI services are busy right now, so I can't answer that one. Please try again in a minute.${snap ? `\n\n${snap}` : ""}\n\nQuestions about your meals, groceries and reminders still work: try "What's for dinner?"`);
              send({ type: "source", text: "From your saved data" });
            }
          }
        }

        // The same checks whichever model answered.
        const safety = checkOutput(reply);
        if (safety.note) onText(`\n\n${safety.note}`);
        const saved = reply.trim() || (actions.length ? actions.map((x) => x.summary).join("\n") : "");
        if (saved) {
          await a.from("ai_messages").insert({ conversation_id: conversationId, user_id: user.id, role: "assistant", content: saved.slice(0, 20000) });
        }
        await a.from("ai_conversations").update({ updated_at: new Date().toISOString() }).eq("id", conversationId);
        send({ type: "done", conversation_id: conversationId });
      } catch (e) {
        const err = toHttpError(e);
        if (reply.trim()) await a.from("ai_messages").insert({ conversation_id: conversationId, user_id: user.id, role: "assistant", content: reply.slice(0, 20000) });
        if (err.code !== "cancelled") send({ type: "error", message: err.message });
        send({ type: "done", conversation_id: conversationId });
      } finally {
        try {
          controller.close();
        } catch { /* already closed */ }
      }
    },
    cancel() {
      cancel.abort();
    },
  });
  return new Response(stream, { headers: headers(conversationId) });
});
