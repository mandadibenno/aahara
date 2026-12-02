// "Look now": Gemini describes one home-camera snapshot. The image is used for this one request and
// never stored; only the text description is kept. Names come only from the hub's local face
// recognition of household members who opted in; the AI is told never to guess identities.
import { z } from "zod";
import { structured } from "./ai.ts";
import { hasConsent } from "./supabase.ts";
import type { Admin } from "./supabase.ts";

const Scene = z.object({
  people: z.number().int().min(0).max(20).describe("How many people are visible"),
  description: z.string().describe("1-3 short sentences, plain English"),
  activities: z.array(z.string()).max(5).describe("Short activity phrases, e.g. 'watching TV', 'exercising'"),
});

const SYSTEM = `You describe a single still image from a home security camera in a family's shared living area, for the family themselves.
- Say how many people are visible and what they appear to be doing, plus anything notable (lights on, TV on, someone exercising or cooking, the room empty).
- Never identify or guess who anyone is from their face, body or clothing. If recognised names are provided, you may use exactly those names for the people present; otherwise say "someone" or "two people".
- Do not describe bodies, clothing, intimate or embarrassing details, or anything on screens or papers.
- If the image is dark, blurry or empty, say so briefly. Do not invent anything you cannot see.
- 1 to 3 short sentences.`;

export async function describeSnapshot(a: Admin, userId: string, imageB64: string, mime: "image/jpeg" | "image/png", names: string[]) {
  if (!(await hasConsent(a, userId, "ai_processing"))) throw new Error("AI is turned off in your privacy settings.");
  const { data } = await structured({
    admin: a,
    task: "home_look",
    billTo: [userId],
    system: SYSTEM,
    content: [
      { type: "image", source: { type: "base64", media_type: mime, data: imageB64 } },
      { type: "text", text: `Local time: ${new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" })}. ${names.length ? `Recognised household members in view: ${names.join(", ")}.` : "No one has been recognised by name."}` },
    ],
    schema: Scene,
    effort: "low",
    maxTokens: 2000,
    fast: true,
  });
  return { people: data.people, description: data.description.trim().slice(0, 500), activities: data.activities.slice(0, 5) };
}
