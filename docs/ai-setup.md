# AI setup (Claude API)

## Key

1. Create an API key at [console.anthropic.com](https://console.anthropic.com) and add credit.
2. Set a monthly spend limit in the Console as an outer safety net.
3. Store the key only as the `ANTHROPIC_API_KEY` Edge Function secret. It never reaches the browser, the Android app or Git.

## How the AI is used

| Feature | Call | Effort | Output |
|---|---|---|---|
| Next-day meal plan | 1 per household per day | `medium` (`AI_EFFORT_PLAN`) | Structured JSON, then balanced by code |
| Report analysis | 1 per uploaded report | `medium` | Structured JSON: values, findings, implications |
| Food photo, voice or text | 1 per estimate | `low` | Structured JSON, reviewed by the user |
| Daily summary | 1 per person per day | `low` | Structured JSON |
| Weekly report | 1 per person per week | `medium` | Structured JSON |
| Assistant | 1+ per message | `medium` (`AI_EFFORT_CHAT`) | Streaming text, optional `remember` tool |

All calls:

- use `claude-opus-5-5` by default (override with `AI_MODEL`);
- use adaptive thinking and structured outputs (`output_config.format`), so responses are validated against a schema;
- enable **server-side refusal fallbacks** (`fallbacks: "default"`): if the model declines for policy reasons, the API retries on a fallback model inside the same call. A request that is still declined returns a polite message to the user;
- cache the long, stable system prompt (food catalogue and rules) with prompt caching;
- record tokens and cost per user and task in `ai_usage`.

## Cost estimate (two active users, default model)

| Item | Per day | Notes |
|---|---|---|
| Shared meal plan | ~$0.15-0.25 | ~8k input and ~6-9k output tokens |
| Daily summaries (×2) | ~$0.05 | |
| Food photo / text estimates (~8) | ~$0.25-0.40 | The food catalogue is resent unless calls fall within the cache window |
| Assistant (~5 messages) | ~$0.10 | |
| **Typical total** | **~$0.60-0.80/day, about $18-25/month** | Reports add ~$0.10-0.30 each |

These are estimates from token counts at $4 / $20 per million input / output tokens; your real numbers appear under **Settings → Agent & AI**. Each person has a monthly budget (default $15). When it runs out, AI features pause until the 1st, and everything else keeps working.

To spend less, set `AI_MODEL` to a cheaper model, or lower the effort levels. This trades some quality, so measure before switching.

## Privacy

Medical documents, food photos and health context are sent to the Claude API over TLS only when a feature needs them, and only for people who turned on **AI processing** consent. Under Anthropic's commercial terms, API inputs and outputs are not used to train models by default; review the current terms for your account.

## Using Google Gemini instead of Claude

The server can use Google's Gemini API. Set these function secrets:

```
npx supabase secrets set AI_PROVIDER=gemini GEMINI_API_KEY=<key from https://aistudio.google.com/apikey>
```

- `GEMINI_MODEL` (optional) is a comma-separated list of models tried in order. If a model is unavailable (404), busy (503) or out of free quota (429), the next one is used.
- Free-tier calls are recorded in `ai_usage` with a cost of 0. If you enable Gemini billing, set `GEMINI_PRICE_IN` and `GEMINI_PRICE_OUT` (USD per million tokens) so the monthly budget keeps working.
- Thinking level follows the same effort settings for Gemini 3+ models.
- **Privacy:** on Gemini's free tier, Google may use submitted content to improve its products, and human reviewers may read it. The in-app consent text says so. For medical reports, a paid tier (or Claude) gives stronger data terms.
- To switch back to Claude: `npx supabase secrets set AI_PROVIDER=anthropic ANTHROPIC_API_KEY=<key>`.

## When Gemini is busy or down

- **No AI needed:** questions about saved meals ("What's for dinner?", "How do I cook lunch?", "What should I soak tonight?"), the grocery list and reminders are answered from the database in the chat, in Connected → Overview and on Alexa. The same applies to the Alexa morning and evening updates and the welcome-home greeting.
- **Short time limits:** chat waits up to 10 s for Gemini to start answering, food logging 20 s, short summaries 8 s, and report analysis 60 s. After that the user gets a clear "the AI is busy" message, and the chat also shows the next meal and reminder from saved data.
- **Optional Claude Haiku backup:** if `ANTHROPIC_API_KEY` is set while `AI_PROVIDER=gemini`, requests that fail because Gemini is busy, rate-limited or unreachable are retried once on Claude Haiku (`claude-haiku-5-5`; change it with `AI_BACKUP_MODEL`). Set the key yourself; it stays a server secret:
  `npx supabase secrets set ANTHROPIC_API_KEY=<your key>`
  Without the key, the backup is skipped.
- **Testing:** `GEMINI_SIMULATE=down` (or `slow`) makes the Gemini client fail without calling Google. Use it only on local copies (`supabase/functions/_dev/serve-one.ts`), not on the live server.
