// Alexa linking, Coach history and the plain-language summary questions.
import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabase.ts";
import { callFunction } from "./api.ts";
import { useUserId } from "./hooks.ts";

async function rows<T>(q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []) as T;
}

export function useVoiceLinked() {
  const uid = useUserId();
  return useQuery({ queryKey: ["voice_links", uid], enabled: !!uid, queryFn: () => rows<{ alexa_user_id: string; linked_at: string }[]>(supabase.from("voice_links").select("alexa_user_id, linked_at").eq("user_id", uid)) });
}

export function useRepSessions() {
  const uid = useUserId();
  return useQuery({ queryKey: ["rep_sessions", uid], enabled: !!uid, queryFn: () => rows<{ id: string; exercise: string; reps: number; duration_s: number; started_at: string }[]>(supabase.from("rep_sessions").select("id, exercise, reps, duration_s, started_at").eq("user_id", uid).order("started_at", { ascending: false }).limit(20)) });
}

export const contextCall = <T>(action: string, body: Record<string, unknown> = {}) => callFunction<T>("context", { action, ...body });

export interface AnswerResult { confirmed: string[]; interpretation: string | null; range: { label: string } }
