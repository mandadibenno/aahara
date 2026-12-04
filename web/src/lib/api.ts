// Calls to Supabase Edge Functions. All AI work and privileged actions run
// server-side; the browser only sends the user's own session token.
import { FunctionRegion, FunctionsHttpError } from "@supabase/supabase-js";
import { sniffImage, stripImageMetadata } from "./imageMeta.ts";
import { config } from "../env.ts";
import { supabase } from "./supabase.ts";

export class ApiError extends Error {
  constructor(message: string, public code: string | null = null, public status = 0) {
    super(message);
  }
}

// The database lives in Sydney; running functions there cuts each request by ~0.5-4 s.
const REGION = FunctionRegion.ApSoutheast2;

export async function callFunction<T>(name: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body, region: REGION });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      let payload: { error?: string; code?: string } = {};
      try {
        payload = await error.context.json();
      } catch {
        /* not JSON */
      }
      throw new ApiError(payload.error ?? "Request failed.", payload.code ?? null, error.context.status);
    }
    throw new ApiError("Could not reach the server. Check your connection.");
  }
  return data as T;
}

export type AssistantEvent =
  | { type: "text"; text: string }
  | { type: "memories"; items: { kind: string; content: string }[] }
  | { type: "done"; conversation_id: string }
  | { type: "error"; message: string }
  | { type: "status"; text: string }
  | { type: "source"; text: string }
  | { type: "action"; id: string; tool: string; summary: string; undoable: boolean }
  | { type: "alert"; text: string };

/** Streams the assistant's reply. requestId stays the same if the same message is sent again, so its actions happen once. */
export async function streamAssistant(message: string, conversationId: string | null, onEvent: (e: AssistantEvent) => void, signal?: AbortSignal, requestId: string = crypto.randomUUID()) {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new ApiError("Please sign in again.");
  const res = await fetch(`${config.supabaseUrl}/functions/v1/assistant?forceFunctionRegion=${REGION}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, apikey: config.supabaseKey },
    body: JSON.stringify({ message, conversation_id: conversationId, request_id: requestId }),
    signal,
  });
  if (!res.ok || !res.body) {
    let msg = "The assistant is unavailable right now.";
    try {
      msg = (await res.json()).error ?? msg;
    } catch {
      /* ignore */
    }
    throw new ApiError(msg, null, res.status);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf("\n\n")) >= 0) {
      const chunk = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 2);
      if (chunk.startsWith("data:")) {
        try {
          onEvent(JSON.parse(chunk.slice(5).trim()) as AssistantEvent);
        } catch {
          /* ignore malformed chunk */
        }
      }
    }
  }
}

/** Uploads a file into the person's own folder of a private bucket. */
export async function uploadPrivate(bucket: "medical-documents" | "food-photos", userId: string, file: File): Promise<string> {
  const ext = (file.name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "");
  const path = `${userId}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from(bucket).upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw new ApiError(error.message.includes("mime") ? "That file type isn't supported." : "Upload failed. Please try again.");
  return path;
}

export async function sha256File(file: File): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const UNSUPPORTED_PHOTO = "This photo's format isn't supported here. Please choose a JPEG, PNG or WebP photo (on iPhone: Settings → Camera → Formats → Most Compatible).";

/** The same file with hidden metadata (location, camera details) removed and the picture unchanged; throws if that isn't possible. */
async function withoutMetadata(file: File): Promise<File> {
  const clean = stripImageMetadata(new Uint8Array(await file.arrayBuffer()));
  if (!clean) throw new ApiError(UNSUPPORTED_PHOTO);
  const format = sniffImage(clean)!;
  return new File([clean as Uint8Array<ArrayBuffer>], file.name, { type: `image/${format}` });
}

/**
 * Re-encodes every photo before upload: at most `max` px on the long side, JPEG. Faster uploads and AI calls,
 * less storage, and the re-encode drops EXIF metadata such as the phone's GPS location. 1280 px is above what
 * OpenAI and Gemini use for a food photo (both work at about 768 px on the short side); labels pass 2000 so
 * small print stays readable. If the browser can't decode the photo, a JPEG, PNG or WebP still has its
 * metadata removed byte by byte; anything else is refused. A photo is never uploaded with its metadata.
 */
export async function downscaleImage(file: File, max = 1280, quality = 0.82): Promise<File> {
  if (!file.type.startsWith("image/") && !/\.(heic|heif|jpe?g|png|webp)$/i.test(file.name)) throw new ApiError(UNSUPPORTED_PHOTO);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return withoutMetadata(file);
  }
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));
  return blob ? new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : withoutMetadata(file);
}

/** Medical report images lose their metadata but keep every pixel (no re-encoding); PDFs are unchanged. */
export async function cleanReportFile(file: File): Promise<File> {
  return file.type === "application/pdf" ? file : withoutMetadata(file);
}

/** Undoes something the assistant did (only rows it created, only your own). */
export const undoAssistantAction = (actionId: string) => callFunction<{ undone: boolean; message: string }>("assistant", { action: "undo", action_id: actionId });
