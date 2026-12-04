# Privacy, security and medical safety

## Data protection

| Control | Implementation |
|---|---|
| Isolation between people | Row Level Security on every table. Default: a person reads only their own rows. Tested in `tests/db/rls.test.ts` |
| Partner access | Only inside a household, only for categories the owner grants (`share_grants`), only after partner-sharing consent. Withdrawing consent deletes every grant immediately. Partners never get raw report files |
| Encryption in transit | HTTPS everywhere (GitHub Pages, Supabase, OpenAI, Gemini or Claude API, Web Push) |
| Encryption at rest | Supabase encrypts databases and storage at rest (AES-256). Android stores its device token with a Keystore-held AES-256-GCM key |
| Private files | `medical-documents` and `food-photos` buckets are private; paths are `<user id>/...`; storage policies allow only the owner. Originals open through 2-minute signed URLs |
| Secrets | AI provider API keys (OpenAI, Gemini, Claude), secret key, cron secret and VAPID private key live only in Supabase function secrets. CI refuses to build the web app with a secret key |
| Connected services | WHOOP and Oura sign in with OAuth and PKCE; tokens are AES-256-GCM encrypted with `TOKEN_ENC_KEY` and stored in a table with no access policies (server only), never sent to the browser or included in exports. Disconnecting or deleting the account revokes access at the service. Details: [connectors.md](connectors.md) |
| Sessions | Supabase Auth with PKCE, 1-hour access tokens, rotating refresh tokens, email verification, password recovery |
| AI providers | Health information goes only to an AI provider an admin has approved for health data after checking its terms; a free tier that may use content to improve products can never be approved (enforced in the database). Fallback never moves health data to an unapproved provider. OpenAI requests use `store: false` and a hashed user id. See [ai-setup.md](ai-setup.md) |
| AI actions | The assistant changes data only through validated tools scoped to the signed-in person, once per message (idempotency key), recorded in `ai_actions` and undoable; never medicines |
| Consent | Append-only consent history for health data, AI processing, wearable sync, partner sharing and notifications. Every AI and sync path checks consent server-side |
| Audit | Triggers record changes to documents, lab results, conditions, medicines, consents, sharing, household membership and devices (what and when, never the health values). Edge Functions log AI analyses, exports and device links |
| Your rights | Export everything as JSON (Settings → Your data). Delete the account: storage files are removed and the auth user deletion cascades through every table |
| Caching | The service worker caches only static app files, never API responses. Query data stays in memory only |
| Least privilege | The web app can execute only the RPCs it needs. Queue and budget functions are service-role only |

## Medical safety guardrails

1. **No diagnosis, no medication changes.** Every AI prompt carries these rules, and medication reminders are scheduled only from what the person entered.
2. **Deterministic lab checks** (`core/safety.ts`): dangerous values (for example potassium above 6.0, HbA1c of 10 or more, haemoglobin below 7) are flagged "urgent" regardless of the AI's output. A report's own reference range always applies.
3. **Unconfirmed vs clinical.** AI-extracted lab values are marked "From report · unconfirmed" until the person confirms them.
4. **Name check.** If the name on a report doesn't match the profile, the app warns that the report may belong to someone else.
5. **Calorie floors.** Plans never go below 1,200 kcal (women) or 1,500 kcal (men), and deficits are capped.
6. **Allergy and diet enforcement.** Any planned ingredient that conflicts with an allergy or diet type is removed by code after generation.
7. **Provenance everywhere.** "Clinical", "Wearable estimate", "AI estimate", "AI suggestion" and "You entered" chips distinguish sources.
8. **Escalation.** Urgent findings produce high-priority notifications and banners that advise contacting a doctor. The assistant is instructed to put safety first for red-flag symptoms.

## Regulatory notes (India)

Ojas is designed as a personal tool for two people. If you ever offer it to others, review your obligations under the Digital Personal Data Protection Act 2023 (notice, purpose limitation, data-principal rights) and medical-device rules before doing so.
