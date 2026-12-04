import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Brain, CheckCircle2, History, Plus, Send, Square } from "../components/icons.tsx";
import { useConsents, useConversations, useMessages, useProfile } from "../lib/hooks.ts";
import { streamAssistant, undoAssistantAction } from "../lib/api.ts";
import { relativeTime } from "../lib/format.ts";
import { Alert, Button, Sheet } from "../components/ui.tsx";
import { Orb, PageHeader } from "../components/brand.tsx";

const SUGGESTIONS: { group: string; items: string[] }[] = [
  { group: "Meals", items: ["What should I eat for dinner tonight?", "Swap ideas for tomorrow's lunchbox", "High-protein vegetarian breakfasts"] },
  { group: "Health", items: ["Explain my latest blood report simply", "How did I sleep this week?"] },
  { group: "Progress", items: ["Why has my weight stopped dropping?", "I'm hungry at 5 pm every day. What helps?"] },
  { group: "Together", items: ["A healthy dinner we can cook together", "Weekend activity ideas for two"] },
];

interface Msg { role: "user" | "assistant"; content: string }
interface Action { id: string; tool: string; summary: string; undoable: boolean; undone?: boolean }

// Which cached screens an action changes, so they refresh after the reply.
const AFFECTS: Record<string, string[]> = {
  log_water: ["water", "today"], log_weight: ["weights", "today"], log_food: ["food_logs", "today"], log_vital: ["vitals"], log_workout: ["workout_logs", "exercise"],
  add_to_grocery_list: ["grocery", "kitchen"], mark_at_home: ["grocery", "kitchen", "pantry"], create_reminder: ["reminders"], create_meal_plan: ["plans", "plan", "grocery"], remember: ["memories"],
};

export function Assistant() {
  const qc = useQueryClient();
  const consents = useConsents();
  const { data: profile } = useProfile();
  const [params, setParams] = useSearchParams();
  const asked = useRef(false);
  const conversations = useConversations();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const history = useMessages(conversationId);
  const [local, setLocal] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [remembered, setRemembered] = useState<string[]>([]);
  const [actions, setActions] = useState<Action[]>([]);
  const [alerts, setAlerts] = useState<string[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const messages: Msg[] = [...(history.data ?? []).map((m) => ({ role: m.role, content: m.content })), ...local];
  useEffect(() => {
    if (messages.length) endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, local]);

  async function send(text: string) {
    const msg = text.trim();
    if (!msg || streaming) return;
    setInput("");
    setError(null);
    setRemembered([]);
    setActions([]);
    setAlerts([]);
    setStatus(null);
    setLocal((l) => [...l, { role: "user", content: msg }, { role: "assistant", content: "" }]);
    setStreaming(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let newId: string | null = null;
    const tools = new Set<string>();
    try {
      await streamAssistant(msg, conversationId, (e) => {
        if (e.type === "text") setLocal((l) => { const c = [...l]; c[c.length - 1] = { role: "assistant", content: c[c.length - 1].content + e.text }; return c; });
        else if (e.type === "memories") setRemembered(e.items.map((m) => m.content));
        else if (e.type === "done") newId = e.conversation_id;
        else if (e.type === "error") setError(e.message);
        else if (e.type === "status") setStatus(e.text);
        else if (e.type === "action") {
          tools.add(e.tool);
          setActions((a) => [...a, { id: e.id, tool: e.tool, summary: e.summary, undoable: e.undoable }]);
        }
        else if (e.type === "alert") setAlerts((a) => [...a, e.text]);
      }, ctrl.signal);
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message);
    } finally {
      setStreaming(false);
      abortRef.current = null;
      if (newId) {
        await qc.invalidateQueries({ queryKey: ["messages", newId] });
        if (!conversationId) setConversationId(newId);
        await qc.refetchQueries({ queryKey: ["messages", newId] });
        setLocal([]);
        void qc.invalidateQueries({ queryKey: ["conversations"] });
        void qc.invalidateQueries({ queryKey: ["memories"] });
      }
      for (const k of new Set([...tools].flatMap((t) => AFFECTS[t] ?? []))) void qc.invalidateQueries({ queryKey: [k] });
    }
  }

  async function undo(a: Action) {
    try {
      const r = await undoAssistantAction(a.id);
      if (r.undone) setActions((l) => l.map((x) => (x.id === a.id ? { ...x, undone: true } : x)));
      else setError(r.message);
      for (const k of AFFECTS[a.tool] ?? []) void qc.invalidateQueries({ queryKey: [k] });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  // Questions handed over from elsewhere in the app (e.g. the home briefing) are asked straight away.
  useEffect(() => {
    const q = params.get("q");
    if (!q || asked.current || !consents.data?.ai_processing) return;
    asked.current = true;
    setParams({}, { replace: true });
    const t = setTimeout(() => void send(q), 0);
    return () => clearTimeout(t);
    // send is stable enough for a one-off hand-over
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, consents.data]);

  function submit(e: FormEvent) {
    e.preventDefault();
    void send(input);
  }

  if (consents.data && !consents.data.ai_processing) {
    return (
      <div className="stack stack-lg">
        <PageHeader eyebrow="Your companion" title="Ojas" />
        <Alert tone="info" title="AI is turned off">Turn on "Let AI analyse my data" in <Link to="/me/settings">Settings → Privacy</Link> to talk with Ojas.</Alert>
      </div>
    );
  }

  return (
    <div className="stack" style={{ minHeight: "70dvh" }}>
      <PageHeader eyebrow="Your companion" title={<span className="row nowrap" style={{ ["--gap" as string]: "12px" }}><Orb size={38} state={streaming ? "thinking" : "live"} />Ojas</span>}
        actions={<>
          <button className="icon-btn" aria-label="Past conversations" onClick={() => setShowHistory(true)}><History size={18} aria-hidden /></button>
          <button className="icon-btn" aria-label="New conversation" onClick={() => { setConversationId(null); setLocal([]); setError(null); }}><Plus size={18} aria-hidden /></button>
        </>} />

      {messages.length === 0 ? (
        <div className="stack stack-lg">
          <div className="card stack center" style={{ alignItems: "center", padding: "28px 20px" }}>
            <Orb size={84} />
            <h2 className="display" style={{ fontSize: "1.5rem", fontWeight: 600 }}>Hi{profile?.display_name ? `, ${profile.display_name.split(" ")[0]}` : ""}. How can I help?</h2>
            <p className="muted small" style={{ maxWidth: "40ch" }}>I know your targets, plans, meals, reports and watch data, and I remember what you tell me. I'll always say when something needs a doctor.</p>
          </div>
          {SUGGESTIONS.map((g) => (
            <div key={g.group} className="stack" style={{ ["--gap" as string]: "8px" }}>
              <span className="section-title">{g.group}</span>
              <div className="ask-chips" style={{ flexWrap: "wrap" }}>
                {g.items.map((q) => <button key={q} type="button" className="ask-chip" onClick={() => send(q)}>{q}</button>)}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="chat" aria-live="polite">
          {messages.map((m, i) => m.role === "assistant" ? (
            <div key={i} className="msg-row">
              <Orb size={28} state={streaming && i === messages.length - 1 ? "thinking" : "still"} />
              <div className="bubble assistant">{m.content ? <RichText text={m.content} /> : (streaming && i === messages.length - 1 ? <span className="row nowrap small muted" style={{ ["--gap" as string]: "8px" }}><span className="typing" aria-label="Ojas is thinking"><i /><i /><i /></span>{status}</span> : "")}</div>
            </div>
          ) : (
            <div key={i} className="bubble user">{m.content}</div>
          ))}
        </div>
      )}
      {alerts.map((t, i) => <Alert key={i} tone="bad" title="Please act on this reading"><span className="row nowrap" style={{ alignItems: "flex-start" }}><AlertTriangle size={16} aria-hidden /> {t}</span></Alert>)}
      {actions.length > 0 && (
        <div className="stack" style={{ ["--gap" as string]: "6px" }} aria-label="What Ojas did">
          {actions.map((a) => (
            <div key={a.id} className={`action-card${a.undone ? " undone" : ""}`}>
              <CheckCircle2 size={16} aria-hidden />
              <span className="grow">{a.summary}</span>
              {a.undoable && !a.undone && <Button size="sm" variant="ghost" onClick={() => undo(a)}>Undo</Button>}
              {a.undone && <span className="xs muted">Undone</span>}
            </div>
          ))}
        </div>
      )}
      {remembered.length > 0 && (
        <div className="row xs muted"><Brain size={14} aria-hidden /> Remembered: {remembered.join("; ")} · <Link to="/me/settings#memory">Review</Link></div>
      )}
      {error && <Alert tone="bad">{error}</Alert>}
      <div ref={endRef} />

      <form className="composer" onSubmit={submit}>
        <label htmlFor="msg" className="sr-only">Message</label>
        <textarea id="msg" className="input" rows={1} style={{ minHeight: 46, maxHeight: 140 }} placeholder="Ask Ojas…" value={input}
          onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(input); } }} />
        {streaming
          ? <Button type="button" variant="secondary" onClick={() => abortRef.current?.abort()} aria-label="Stop"><Square size={18} aria-hidden /></Button>
          : <Button type="submit" aria-label="Send" disabled={!input.trim()}><Send size={18} aria-hidden /></Button>}
      </form>
      <p className="xs muted center">General guidance, not medical advice. For symptoms or medicine questions, speak to your doctor.</p>

      <Sheet open={showHistory} onClose={() => setShowHistory(false)} title="Conversations">
        <div className="list">
          {(conversations.data ?? []).map((c) => (
            <button key={c.id} className="list-item" style={{ background: "none", border: 0, textAlign: "left", cursor: "pointer" }}
              onClick={() => { setConversationId(c.id); setLocal([]); setShowHistory(false); }}>
              <span className="grow title">{c.title}</span><span className="xs muted">{relativeTime(c.updated_at)}</span>
            </button>
          ))}
          {!conversations.data?.length && <p className="small muted">No conversations yet.</p>}
        </div>
      </Sheet>
    </div>
  );
}

/** Renders **bold** and "# heading" markers from the model as text styling (no HTML injection). */
function RichText({ text }: { text: string }) {
  return (
    <>
      {text.split("\n").map((line, i) => {
        const clean = line.replace(/^#{1,6}\s+/, "");
        const parts = clean.split(/(\*\*[^*]+\*\*)/g);
        return (
          <span key={i}>
            {i > 0 && "\n"}
            {parts.map((p, j) => (p.startsWith("**") && p.endsWith("**") && p.length > 4 ? <strong key={j}>{p.slice(2, -2)}</strong> : p.replace(/\*\*/g, "")))}
          </span>
        );
      })}
    </>
  );
}
