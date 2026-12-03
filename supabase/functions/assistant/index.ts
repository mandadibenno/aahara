// Conversational health assistant with the person's own context and
// long-term memory. Streams the reply as Server-Sent Events.
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { aiModel, aiProvider, anthropic, backupAvailable, backupModel, checkBudget, geminiThinking, geminiUnavailable, recordUsage, SAFETY_RULES, toHttpError } from "../_shared/ai.ts";
import { matchDataQuestion } from "../_shared/core/dataAnswers.ts";
import { answerIntent, offlineSnapshot } from "../_shared/dataAnswers.ts";
import { BLOCKED, generateStream, jsonSchema, systemInstruction, usageOf } from "../_shared/gemini.ts";
import type { Content, Part } from "../_shared/gemini.ts";
import type { Effort } from "../_shared/ai.ts";
import { corsHeaders, HttpError, readJson, serve } from "../_shared/http.ts";
import { requireConsent, requireUser } from "../_shared/supabase.ts";
import { contextText, memberContext } from "../_shared/health.ts";
import { hubFor } from "../_shared/context.ts";
import { lookHome } from "../_shared/vision.ts";
import type { Admin } from "../_shared/supabase.ts";
import { addDays, localDate, localTime } from "../_shared/core/time.ts";

const ASSISTANT_SYSTEM =
  `You are Ojas, a personal nutrition, fitness and health assistant for a couple in India. You know the user's profile, targets, lab results, meal plans and remembered preferences (given below). Answer like a knowledgeable, friendly dietitian and coach.

- Be specific to this person: use their numbers, foods, routine and goals. Prefer practical Indian and South Indian home food.
- Be brief by default (under 150 words) unless asked for detail. Use short lists when they help.
- Explain lab results in plain language when asked, but do not diagnose. For anything that needs a doctor, say so plainly.
- Home awareness: you receive the home camera's person detections in approved shared areas (when, which room, and the name only if the hub recognised an opted-in household member), whether cameras are live, and the person's current mode and places today.
- When the user asks what is happening at home right now, or asks you to look or check the house, call the look_home tool first. It returns a short description of one fresh camera snapshot (you get text only, never the image). Report it with its time and say it comes from the camera. If look_home says it can't look, explain why and fall back to the detections. Never invent activities or guess who someone is.
- Write plain text: no Markdown symbols like ** or #. Short lines and simple "- " bullets are fine.
- If the user mentions symptoms such as chest pain, fainting, severe breathlessness, very high or low blood sugar, thoughts of self-harm, or disordered eating, put safety first and direct them to medical help.
- Never advise changing prescribed medicines or doses.
- When the user shares a lasting preference, routine, dislike, goal or feedback on plans, call the remember tool after writing your reply. Do not remember one-off details, and never remember something the user asks you to forget.

${SAFETY_RULES}`;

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
const lookTool: Anthropic.Beta.BetaTool = {
  name: "look_home",
  description: "Take one snapshot from the home camera and get a short text description of what is happening there right now. Use when the user asks what's happening at home now, or to look at or check the house.",
  input_schema: { type: "object", properties: {}, additionalProperties: false },
};
/** Chat waits at most this long for Gemini to start answering (all models together) before the backup. */
const CHAT_START_MS = 10_000;
const MemoryInput = z.object({ kind: z.enum(["preference", "habit", "fact", "goal", "feedback", "health"]), content: z.string().min(3).max(500) });

/** What the home hub's camera AI detected (labels and times only) plus mode and places today. */
async function homeText(a: Admin, userId: string, tz: string, now: Date): Promise<string> {
  const t = (iso: string) => localTime(new Date(iso), tz);
  const lines: string[] = [];
  const { data: uc } = await a.from("user_context").select("mode, mode_since").eq("user_id", userId).maybeSingle();
  if (uc && uc.mode !== "none") lines.push(`Current mode: ${uc.mode}${uc.mode_since ? ` since ${t(uc.mode_since)}` : ""}.`);
  const dayStart = new Date(now.getTime() - 18 * 3_600_000).toISOString();
  const { data: visits } = await a.from("place_visits").select("arrived_at, departed_at, places(name)").eq("user_id", userId).gte("arrived_at", dayStart).order("arrived_at");
  if (visits?.length) {
    lines.push(`Places today: ${visits.map((v) => `${(v.places as unknown as { name: string } | null)?.name ?? "place"} ${t(v.arrived_at)}–${v.departed_at ? t(v.departed_at) : "now"}`).join("; ")}.`);
  }
  const hub = await hubFor(a, userId);
  if (!hub) return [...lines, "Home cameras: not set up."].join("\n");
  const [{ data: cams }, { data: hubRow }] = await Promise.all([
    a.from("hub_devices").select("name, status, enabled, approved_area").eq("hub_id", hub.id).eq("kind", "camera"),
    a.from("hubs").select("vision_paused, last_seen_at").eq("id", hub.id).single(),
  ]);
  const active = (cams ?? []).filter((c) => c.enabled && c.approved_area);
  const online = !!hubRow?.last_seen_at && now.getTime() - Date.parse(hubRow.last_seen_at) < 3 * 60_000;
  if (!active.length) return [...lines, "Home cameras: none switched on yet."].join("\n");
  if (!online) return [...lines, "Home cameras: the home hub is offline right now, so there is no current information."].join("\n");
  if (hubRow?.vision_paused) return [...lines, "Home cameras: camera AI is paused."].join("\n");
  lines.push(`Home cameras (person detection only, approved areas): ${active.map((c) => `${c.name} ${c.status === "online" ? "live" : "not sending video"}`).join(", ")}.`);
  const { data: ev } = await a.from("home_events").select("zone, started_at, ended_at, person_user_id").eq("hub_id", hub.id).eq("label", "person")
    .gte("started_at", new Date(now.getTime() - 12 * 3_600_000).toISOString()).order("started_at", { ascending: false }).limit(12);
  const ids = [...new Set((ev ?? []).map((e) => e.person_user_id).filter(Boolean))] as string[];
  const { data: who } = ids.length ? await a.from("profiles").select("id, display_name").in("id", ids) : { data: [] };
  const nameOf = (id: string | null) => (who ?? []).find((p) => p.id === id)?.display_name?.split(" ")[0] ?? null;
  const ongoing = (ev ?? []).filter((e) => !e.ended_at && now.getTime() - Date.parse(e.started_at) < 2 * 3_600_000);
  const room = (z: string | null) => (z ?? "home").replace(/_/g, " ");
  lines.push(ongoing.length
    ? `Right now: ${[...new Set(ongoing.map((e) => nameOf(e.person_user_id)).filter(Boolean))].join(" and ") || "someone"} is being detected in ${[...new Set(ongoing.map((e) => room(e.zone)))].join(", ")} (since ${t(ongoing[ongoing.length - 1].started_at)}).`
    : "Right now: no one is being detected by the cameras.");
  if (ev?.length) lines.push(`Detections in the last 12 hours: ${ev.slice(0, 8).map((e) => `${nameOf(e.person_user_id) ?? "someone"} in ${room(e.zone)} ${t(e.started_at)}${e.ended_at ? `–${t(e.ended_at)}` : ""}`).join("; ")}.`);
  else lines.push("No one was detected by the cameras in the last 12 hours.");
  return lines.join("\n");
}

serve(async (req) => {
  const { user, admin: a } = await requireUser(req);
  const body = await readJson<{ conversation_id?: string; message?: string }>(req);
  const text = body.message?.trim() ?? "";
  if (!text) throw new HttpError(400, "Type a message.");
  if (text.length > 4000) throw new HttpError(413, "Please keep messages under 4,000 characters.");
  // Questions about saved meals, groceries and reminders are answered from the data: no AI, so they
  // work when Gemini is busy, and need no AI consent or budget.
  const lookup = matchDataQuestion(text);
  // Everything before the AI call runs side by side: done one after another, these lookups
  // added a second or more before the first word.
  const [, , { data: prof }] = await Promise.all([
    lookup ? null : requireConsent(a, user.id, ["ai_processing"]),
    lookup ? null : checkBudget(a, user.id),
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
  if (lookup) {
    const [{ id }, reply] = await Promise.all([conversation, answerIntent(a, user.id, lookup, tz, now)]);
    await Promise.all([
      a.from("ai_messages").insert({ conversation_id: id, user_id: user.id, role: "assistant", content: reply }),
      a.from("ai_conversations").update({ updated_at: new Date().toISOString() }).eq("id", id),
    ]);
    const body = new Blob([sse({ type: "text", text: reply }), sse({ type: "source", text: "From your saved data" }), sse({ type: "done", conversation_id: id })]);
    return new Response(body.stream(), { headers: { ...corsHeaders(req), "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-store", "X-Conversation-Id": id } });
  }

  const planFor = (date: string) =>
    a.from("meal_plans").select("content").contains("member_ids", [user.id]).eq("plan_date", date).eq("status", "ready").order("created_at", { ascending: false }).limit(1).maybeSingle();
  const [{ id: conversationId, history }, ctx, { data: todayLogs }, { data: plan }, { data: nextPlan }, home] = await Promise.all([
    conversation,
    memberContext(a, user.id, today, "A"),
    a.from("food_logs").select("meal_slot, description, kcal, protein_g").eq("user_id", user.id).eq("log_date", today),
    planFor(today),
    planFor(addDays(today, 1)),
    homeText(a, user.id, tz, now),
  ]);
  const meals = (p: { content: { meals?: { time: string; title: string }[] } }) => (p.content.meals ?? []).map((m) => `${m.time} ${m.title}`).join("; ");
  const context = [
    `Now: ${today} ${localTime(now, tz)} (${tz}).`,
    contextText(ctx),
    `Logged today: ${
      (todayLogs ?? []).map((l) => `${l.meal_slot}: ${l.description ?? "meal"} (${Math.round(l.kcal)} kcal, P ${Math.round(l.protein_g)} g)`).join("; ") ||
      "nothing yet"
    }.`,
    plan?.content ? `Today's plan: ${meals(plan)}.` : "No plan for today.",
    nextPlan?.content ? `Tomorrow's plan: ${meals(nextPlan)}.` : "No plan for tomorrow yet.",
    home,
  ].join("\n");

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
              tools: [rememberTool, lookTool],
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
              if (u.name === "look_home") {
                send({ type: "status", text: "Looking at the home camera…" });
                const look = await lookHome(a, user.id);
                results.push({ type: "tool_result", tool_use_id: u.id, content: look.ok ? `${look.text} (at ${look.at})` : look.text, is_error: !look.ok });
                continue;
              }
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
                    { name: lookTool.name, description: lookTool.description, parametersJsonSchema: { type: "object", properties: {} } },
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
              if (fc.name === "look_home") {
                send({ type: "status", text: "Looking at the home camera…" });
                const look = await lookHome(a, user.id);
                responses.push({ functionResponse: { name: fc.name, ...(fc.id ? { id: fc.id } : {}), response: look.ok ? { description: look.text, at: look.at, people: look.people } : { error: look.text } } });
                continue;
              }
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
