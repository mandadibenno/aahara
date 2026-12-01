import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Brain, History, Plus, Send, Square } from "lucide-react";
import { useConsents, useConversations, useMessages } from "../lib/hooks.ts";
import { streamAssistant } from "../lib/api.ts";
import { relativeTime } from "../lib/format.ts";
import { Alert, Button, Sheet } from "../components/ui.tsx";

const SUGGESTIONS = [
  "What should I eat for dinner tonight?",
  "Explain my latest blood report simply",
  "I'm hungry at 5 pm every day. What helps?",
  "Swap ideas for tomorrow's lunchbox",
  "Why has my weight stopped dropping?",
];

interface Msg { role: "user" | "assistant"; content: string }

export function Assistant() {
  const qc = useQueryClient();
  const consents = useConsents();
  const conversations = useConversations();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const history = useMessages(conversationId);
  const [local, setLocal] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [remembered, setRemembered] = useState<string[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const messages: Msg[] = [...(history.data ?? []).map((m) => ({ role: m.role, content: m.content })), ...local];
  useEffect(() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }), [messages.length, local]);

  async function send(text: string) {
    const msg = text.trim();
    if (!msg || streaming) return;
    setInput("");
    setError(null);
    setRemembered([]);
    setLocal((l) => [...l, { role: "user", content: msg }, { role: "assistant", content: "" }]);
    setStreaming(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let newId: string | null = null;
    try {
      await streamAssistant(msg, conversationId, (e) => {
        if (e.type === "text") setLocal((l) => { const c = [...l]; c[c.length - 1] = { role: "assistant", content: c[c.length - 1].content + e.text }; return c; });
        else if (e.type === "memories") setRemembered(e.items.map((m) => m.content));
        else if (e.type === "done") newId = e.conversation_id;
        else if (e.type === "error") setError(e.message);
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
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void send(input);
  }

  if (consents.data && !consents.data.ai_processing) {
    return (
      <div className="stack stack-lg">
        <div className="topbar"><h1>Assistant</h1></div>
        <Alert tone="info" title="AI is turned off">Turn on "Let AI analyse my data" in <Link to="/settings">Settings → Privacy</Link> to use the assistant.</Alert>
      </div>
    );
  }

  return (
    <div className="stack" style={{ minHeight: "70dvh" }}>
      <div className="topbar">
        <h1>Assistant</h1>
        <div className="row">
          <button className="icon-btn" aria-label="Past conversations" onClick={() => setShowHistory(true)}><History size={18} aria-hidden /></button>
          <button className="icon-btn" aria-label="New conversation" onClick={() => { setConversationId(null); setLocal([]); setError(null); }}><Plus size={18} aria-hidden /></button>
        </div>
      </div>

      {messages.length === 0 ? (
        <div className="stack">
          <p className="muted">Ask anything about your food, plan, progress or reports. I know your targets, recent meals and lab results.</p>
          <div className="stack">
            {SUGGESTIONS.map((s) => <Button key={s} variant="secondary" onClick={() => send(s)} style={{ justifyContent: "flex-start" }}>{s}</Button>)}
          </div>
        </div>
      ) : (
        <div className="chat" aria-live="polite">
          {messages.map((m, i) => (
            <div key={i} className={`bubble ${m.role}`}>{m.content || (streaming && i === messages.length - 1 ? <span className="spinner" aria-label="Thinking" /> : "")}</div>
          ))}
        </div>
      )}
      {remembered.length > 0 && (
        <div className="row xs muted"><Brain size={14} aria-hidden /> Remembered: {remembered.join("; ")} · <Link to="/settings#memory">Review</Link></div>
      )}
      {error && <Alert tone="bad">{error}</Alert>}
      <div ref={endRef} />

      <form className="composer" onSubmit={submit}>
        <label htmlFor="msg" className="sr-only">Message</label>
        <textarea id="msg" className="input" rows={1} style={{ minHeight: 46, maxHeight: 140 }} placeholder="Ask Aahara…" value={input}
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
