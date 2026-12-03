// Summaries and voice linking for the signed-in person.
// - ask: "What happened today?", "How active was I this week?", "What's for dinner?" (facts from records).
// - voice_code: a one-time code that links the Ojas Alexa skill to this account.
import { HttpError, json, readJson, serve } from "../_shared/http.ts";
import { requireConsent, requireUser } from "../_shared/supabase.ts";
import { answer } from "../_shared/answers.ts";

serve(async (req) => {
  const body = await readJson<{ action?: string; question?: string }>(req, 20_000);
  const { user, admin: a } = await requireUser(req);
  switch (body.action) {
    case "ask": {
      const q = (body.question ?? "").trim().slice(0, 300);
      if (!q) throw new HttpError(400, "Ask a question.");
      return json(req, await answer(a, user.id, q, { allowAi: true, forSpeaker: false }));
    }
    case "voice_code": {
      await requireConsent(a, user.id, ["voice_assistant"]);
      const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
      await a.from("voice_link_codes").delete().eq("user_id", user.id);
      const { error } = await a.from("voice_link_codes").insert({ code, user_id: user.id, expires_at: new Date(Date.now() + 10 * 60_000).toISOString() });
      if (error) throw error;
      return json(req, { code, expires_in_minutes: 10 });
    }
    default:
      throw new HttpError(400, "Unknown action.");
  }
});
