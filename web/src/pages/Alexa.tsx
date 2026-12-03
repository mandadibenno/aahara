// Alexa: link the Ojas skill to this account, and what you can say.
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link2, ShieldCheck } from "../components/icons.tsx";
import { supabase } from "../lib/supabase.ts";
import { useConsents } from "../lib/hooks.ts";
import { contextCall, useVoiceLinked } from "../lib/voice.ts";
import { relativeTime } from "../lib/format.ts";
import { Alert, Button, Card, Chip } from "../components/ui.tsx";
import { PageHeader } from "../components/brand.tsx";

/** Only phrases the live skill understands today. */
const PHRASES = [
  "Alexa, ask Ojas what's for dinner",
  "Alexa, ask Ojas what's on my grocery list",
  "Alexa, tell Ojas I drank two glasses of water",
  "Alexa, ask Ojas what's my plan for tomorrow",
  "Alexa, ask Ojas what happened today",
  "Alexa, ask Ojas about today's habits",
];

export function Alexa() {
  const qc = useQueryClient();
  const consents = useConsents();
  const links = useVoiceLinked();
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const linked = links.data?.[0];

  async function getCode() {
    setBusy(true);
    setError(null);
    try {
      if (!consents.data?.voice_assistant) {
        const { error: e } = await supabase.rpc("set_consent", { p_kind: "voice_assistant", p_granted: true });
        if (e) throw new Error(e.message);
        void qc.invalidateQueries({ queryKey: ["consents"] });
      }
      setCode((await contextCall<{ code: string }>("voice_code")).code);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function unlink() {
    const { error: e } = await supabase.from("voice_links").delete().neq("alexa_user_id", "");
    if (e) setError(e.message);
    void qc.invalidateQueries({ queryKey: ["voice_links"] });
  }

  return (
    <div className="stack stack-lg">
      <PageHeader back="/me" title="Alexa" sub="Ask about meals, groceries and your day on any Echo in your home." />

      <Card title="Your Echo">
        <div className="stack">
          {links.isLoading ? null : linked ? (
            <div className="row between">
              <span className="row nowrap"><Chip tone="good">Linked</Chip><span className="small muted">since {relativeTime(linked.linked_at)}</span></span>
              <Button size="sm" variant="ghost" onClick={unlink}>Unlink</Button>
            </div>
          ) : code ? (
            <div className="code-box">
              <span className="small">On your Echo, say "Alexa, open Ojas", then "link code" and these six digits</span>
              <span className="num" style={{ fontSize: "1.9rem", fontWeight: 650, letterSpacing: "0.14em" }}>{code.split("").join(" ")}</span>
              <span className="xs muted">Valid for 10 minutes</span>
            </div>
          ) : (
            <>
              <p className="small muted">Enable the Ojas skill in the Alexa app, then link it here. Linking turns on voice access for your account; you can unlink at any time.</p>
              <Button loading={busy} onClick={getCode}><Link2 size={16} aria-hidden /> Get a link code</Button>
            </>
          )}
          {error && <Alert tone="bad">{error}</Alert>}
        </div>
      </Card>

      <section className="stack" aria-labelledby="say">
        <h2 id="say">Things you can say</h2>
        <ul className="list-card" role="list">
          {PHRASES.map((p) => <li key={p} className="list-row small">"{p}"</li>)}
        </ul>
      </section>

      <p className="row nowrap small muted" style={{ alignItems: "flex-start" }}>
        <ShieldCheck size={18} aria-hidden style={{ flex: "none", color: "var(--good)" }} />
        Anyone near an Echo can hear its answers, so Ojas never says weight, calories, lab results, medicines or symptoms out loud. Ask for those in the app.
      </p>
    </div>
  );
}
