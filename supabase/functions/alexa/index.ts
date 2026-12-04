// Ojas Alexa skill endpoint (two-way voice): "Alexa, ask Ojas what happened today."
// Every request is verified as coming from Amazon (certificate chain + signature + timestamp)
// and from this skill (ALEXA_SKILL_ID). Answers are filtered for shared speakers.
// The certificate library (tsyringe inside) needs the Reflect metadata polyfill loaded first.
import "reflect-metadata";
import * as x509 from "@peculiar/x509";
import { env, HttpError, serve } from "../_shared/http.ts";
import { adminClient, hasConsent } from "../_shared/supabase.ts";
import type { Admin } from "../_shared/supabase.ts";
import { answer } from "../_shared/answers.ts";
import { habitsForDate } from "../_shared/core/habits.ts";
import { localDate } from "../_shared/core/time.ts";
import { parseGroceryCommand } from "../_shared/core/grocery.ts";
import type { FoodLike } from "../_shared/core/nutrition.ts";
import type { MealSlot } from "../_shared/core/planner.ts";
import { addToList, groceryList, listSentence, markAtHome, mealIngredients } from "../_shared/grocery.ts";
import { loadFoods } from "../_shared/health.ts";
import { currentPlan } from "../_shared/plans.ts";

const certCache = new Map<string, { certs: x509.X509Certificate[]; at: number }>();
const TRUSTED_ROOT_ISSUERS = [/Amazon Root CA/i, /DigiCert/i, /Starfield/i];

function validCertUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    const path = new URL(u.pathname, "https://x").pathname; // normalises ../
    return u.protocol === "https:" && u.hostname.toLowerCase() === "s3.amazonaws.com" && (u.port === "" || u.port === "443") && path.startsWith("/echo.api/");
  } catch {
    return false;
  }
}

async function verifyAmazon(req: Request, rawBody: string): Promise<void> {
  const certUrl = req.headers.get("SignatureCertChainUrl") ?? "";
  const signature = req.headers.get("Signature-256") ?? "";
  if (!validCertUrl(certUrl) || !signature) throw new HttpError(401, "Not an Alexa request.");
  let cached = certCache.get(certUrl);
  if (!cached || Date.now() - cached.at > 3_600_000) {
    const pem = await (await fetch(certUrl)).text();
    const blocks = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
    cached = { certs: blocks.map((b) => new x509.X509Certificate(b)), at: Date.now() };
    certCache.set(certUrl, cached);
  }
  const [leaf, ...chain] = cached.certs;
  if (!leaf) throw new HttpError(401, "No certificate.");
  const now = new Date();
  if (leaf.notBefore > now || leaf.notAfter < now) throw new HttpError(401, "Certificate expired.");
  const san = leaf.getExtension(x509.SubjectAlternativeNameExtension);
  if (!san || !JSON.stringify(san.names.toJSON()).includes("echo-api.amazon.com")) throw new HttpError(401, "Wrong certificate subject.");
  // Each certificate must be signed by the next, ending at a well-known root authority.
  const all = [leaf, ...chain];
  for (let i = 0; i < all.length - 1; i++) {
    if (!(await all[i].verify({ publicKey: all[i + 1].publicKey, date: now }))) throw new HttpError(401, "Broken certificate chain.");
  }
  if (!TRUSTED_ROOT_ISSUERS.some((r) => r.test(all[all.length - 1].issuer))) throw new HttpError(401, "Untrusted certificate issuer.");
  const key = await crypto.subtle.importKey("spki", leaf.publicKey.rawData, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const sig = Uint8Array.from(atob(signature), (c) => c.charCodeAt(0));
  if (!(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, sig, new TextEncoder().encode(rawBody)))) throw new HttpError(401, "Bad signature.");
}

function speak(text: string, end = true, reprompt?: string) {
  return new Response(JSON.stringify({
    version: "1.0",
    response: {
      outputSpeech: { type: "PlainText", text: text.slice(0, 7000) },
      ...(reprompt ? { reprompt: { outputSpeech: { type: "PlainText", text: reprompt } } } : {}),
      shouldEndSession: end,
    },
  }), { headers: { "Content-Type": "application/json;charset=UTF-8" } });
}

const QUESTION: Record<string, string> = {
  TodayIntent: "What happened today?",
  WeekIntent: "How was my week?",
  // Kept so older phrasings still get a useful answer: places are no longer tracked.
  OfficeTimeIntent: "How active was I this week?",
  OfficeTodayIntent: "How active was I today?",
  GymVisitsIntent: "How active was I this week?",
  TomorrowPlanIntent: "What is my plan for tomorrow?",
  WellnessIntent: "Summarise our weekly wellness activities",
};

async function linkedUser(a: Admin, alexaUserId: string): Promise<string | null> {
  const { data } = await a.from("voice_links").select("user_id").eq("alexa_user_id", alexaUserId).maybeSingle();
  return data?.user_id ?? null;
}

serve(async (req) => {
  if (req.method !== "POST") throw new HttpError(405, "POST only.");
  const raw = await req.text();
  await verifyAmazon(req, raw);
  const body = JSON.parse(raw);
  if (Math.abs(Date.now() - Date.parse(body?.request?.timestamp ?? "")) > 150_000) throw new HttpError(401, "Stale request.");
  const appId = body?.session?.application?.applicationId ?? body?.context?.System?.application?.applicationId;
  if (appId !== env("ALEXA_SKILL_ID")) throw new HttpError(401, "Wrong skill.");

  const a = adminClient();
  const alexaUser: string = body?.session?.user?.userId ?? body?.context?.System?.user?.userId ?? "";
  const type: string = body.request.type;
  const intent: string = body.request.intent?.name ?? "";
  const slots = body.request.intent?.slots ?? {};

  if (type === "SessionEndedRequest") return speak("", true);
  if (intent === "AMAZON.StopIntent" || intent === "AMAZON.CancelIntent") return speak("Okay.");

  if (intent === "LinkAccountIntent") {
    const code = String(slots.code?.value ?? "").replace(/\D/g, "").padStart(6, "0");
    const { data: row } = await a.from("voice_link_codes").select("user_id, expires_at").eq("code", code).maybeSingle();
    if (!row || Date.parse(row.expires_at) < Date.now()) return speak("That code didn't work. Get a new one in the Ojas app, under Me, Alexa.", false, "What's the six-digit code?");
    await a.from("voice_link_codes").delete().eq("code", code);
    await a.from("voice_links").upsert({ alexa_user_id: alexaUser, user_id: row.user_id, linked_at: new Date().toISOString() }, { onConflict: "alexa_user_id" });
    return speak("Linked. You can now ask me what groceries you need, what's for dinner, tomorrow's plan, or say: add eggs to my grocery list.");
  }

  const userId = await linkedUser(a, alexaUser);
  if (!userId) {
    return speak("Welcome to Ojas. To link your account, open the Ojas app, go to Me, Alexa, and get a code. Then say: link code, followed by the six digits.", false, "Say: link code, and your six digits.");
  }
  if (!(await hasConsent(a, userId, "voice_assistant"))) return speak("Voice access is turned off in Ojas settings.");

  if (type === "LaunchRequest" || intent === "AMAZON.HelpIntent" || intent === "AMAZON.FallbackIntent") {
    return speak("Hi! Ask me what groceries you need, what's for dinner, or tomorrow's plan. Or say: add eggs to my grocery list, or, I already have rice at home.", false, "What would you like to know?");
  }

  const { data: prof } = await a.from("profiles").select("timezone").eq("id", userId).single();
  const today = localDate(new Date(), prof?.timezone ?? "Asia/Kolkata");

  if (intent === "LogWaterIntent") {
    const glasses = Math.max(1, Math.min(4, Number(slots.count?.value ?? 1) || 1));
    await a.from("water_logs").insert({ user_id: userId, amount_ml: glasses * 250, log_date: today });
    return speak(`Logged ${glasses === 1 ? "a glass" : `${glasses} glasses`} of water. Nice.`);
  }
  if (intent === "GroceryIntent") {
    // Today's shop is for tomorrow's meals: the same list the app and the evening reminder show.
    const list = await groceryList(a, userId, today, "tomorrow");
    const open = list.lines.filter((l) => l.status !== "in_cart" && l.status !== "unavailable");
    if (!list.days_planned.length && !list.lines.length) return speak("Tomorrow's meal plan isn't ready yet, so there's nothing to buy. It's made automatically in the evening.");
    if (!open.length) return speak("You have everything for tomorrow's meals. Nothing to buy.");
    return speak(`For tomorrow's meals, you need ${open.length} item${open.length === 1 ? "" : "s"}: ${listSentence(list)}.`);
  }
  if (intent === "AddGroceryIntent" || intent === "HaveItemIntent") {
    const raw = String(slots.item?.value ?? "").trim();
    if (!raw) return speak(intent === "AddGroceryIntent" ? "What should I add?" : "What do you have at home?", false, "Say, for example: eggs.");
    const parsed = parseGroceryCommand(intent === "AddGroceryIntent" ? `add ${raw} to my grocery list` : `I have ${raw} at home`);
    const items = parsed?.items ?? [{ name: raw, qty: null, unit: null }];
    if (intent === "AddGroceryIntent") {
      const added = await addToList(a, userId, items, "alexa");
      return speak(added.length ? `Added ${added.join(", ")} to your grocery list.` : "Sorry, I couldn't add that.");
    }
    const { done, unknown } = await markAtHome(a, userId, items, "alexa");
    if (!done.length) return speak(`I couldn't find ${unknown.join(", ")} in the Ojas food list. You can add it in the app, under Kitchen.`);
    return speak(`Okay. ${done.join(", ")} ${done.length === 1 ? "is" : "are"} marked as at home, and your shopping list is updated.${unknown.length ? ` I couldn't find ${unknown.join(", ")}.` : ""}`);
  }
  if (intent === "MealIngredientsIntent") {
    const word = String(slots.meal?.resolutions?.resolutionsPerAuthority?.[0]?.values?.[0]?.value?.name ?? slots.meal?.value ?? "dinner").toLowerCase();
    const slot = (word === "snack" ? "evening" : ["breakfast", "lunch", "dinner"].includes(word) ? word : "dinner") as MealSlot;
    const [row, foods] = await Promise.all([currentPlan(a, userId, today), loadFoods(a, [userId])]);
    const said = mealIngredients(row?.content ?? null, slot, foods as Map<string, FoodLike>);
    return speak(said ? `For ${word}, ${said}` : `There's no ${word} in today's plan.`);
  }
  if (intent === "DinnerIntent") {
    const { data: plan } = await a.from("meal_plans").select("content").contains("member_ids", [userId]).eq("plan_date", today).eq("status", "ready").order("created_at", { ascending: false }).limit(1).maybeSingle();
    const dinner = (plan?.content?.meals ?? []).find((m: { slot: string }) => m.slot === "dinner") as { title: string; dishes: { name: string }[] } | undefined;
    if (!dinner) return speak("There's no dinner in today's plan yet.");
    return speak(`Tonight's dinner is ${dinner.title}: ${dinner.dishes.map((d) => d.name).join(", ")}. Portions for each of you are in the app.`);
  }
  if (intent === "HabitsIntent") {
    return speak(`Today's three habits are: ${habitsForDate(today).map((h) => h.title.toLowerCase()).join(", ")}.`);
  }

  const q = QUESTION[intent];
  if (!q) return speak("Sorry, I can't help with that yet. Ask me what happened today.", false, "What would you like to know?");
  const ans = await answer(a, userId, q, { allowAi: false, forSpeaker: true });
  return speak(ans.speech);
});
