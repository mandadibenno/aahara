// Data for wellness activities and the couple space. Row Level Security decides what is visible.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabase.ts";
import { useHousehold, useSettings, useUserId } from "./hooks.ts";

export interface Checkin { id: string; user_id: string; checkin_date: string; habit: string }
export interface CoupleChallenge { id: string; household_id: string; kind: string; title: string; target: number; starts_on: string; ends_on: string; created_by: string | null }
export interface CoupleEntry { id: string; challenge_id: string; user_id: string; entry_date: string; note: string | null }
export interface Cheer { id: string; from_user: string; to_user: string; emoji: string | null; message: string; read_at: string | null; created_at: string }

async function rows<T>(q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data as T;
}

/** Game features are on unless the person switched them off in Settings. */
export function useGamification(): boolean {
  const s = useSettings();
  return s.data?.gamification ?? true;
}

export function useCheckins(from: string, userId?: string) {
  const uid = useUserId();
  const who = userId ?? uid;
  return useQuery({
    queryKey: ["checkins", who, from],
    enabled: !!who,
    queryFn: () => rows<Checkin[]>(supabase.from("habit_checkins").select("id, user_id, checkin_date, habit").eq("user_id", who).gte("checkin_date", from).order("checkin_date")),
  });
}

export function useMindfulCount() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["mindful", uid],
    enabled: !!uid,
    queryFn: async () => {
      const { count, error } = await supabase.from("mindful_sessions").select("id", { count: "exact", head: true }).eq("user_id", uid);
      if (error) throw new Error(error.message);
      return count ?? 0;
    },
  });
}

export function useAchievements(userId?: string) {
  const uid = useUserId();
  const who = userId ?? uid;
  return useQuery({
    queryKey: ["achievements", who],
    enabled: !!who,
    queryFn: () => rows<{ badge: string; earned_at: string }[]>(supabase.from("achievements").select("badge, earned_at").eq("user_id", who)),
  });
}

export function usePartner() {
  const h = useHousehold();
  const members = h.data ?? [];
  const me = members.find((m) => m.is_me);
  const partner = members.find((m) => !m.is_me);
  return { household: me?.household_id ?? null, me, partner, loading: h.isLoading };
}

export function useCoupleChallenges(householdId: string | null) {
  return useQuery({
    queryKey: ["couple_challenges", householdId],
    enabled: !!householdId,
    queryFn: async () => {
      const challenges = await rows<CoupleChallenge[]>(supabase.from("couple_challenges").select("*").eq("household_id", householdId).order("ends_on", { ascending: false }).limit(12));
      const ids = challenges.map((c) => c.id);
      const entries = ids.length ? await rows<CoupleEntry[]>(supabase.from("couple_challenge_entries").select("*").in("challenge_id", ids)) : [];
      return { challenges, entries };
    },
  });
}

export function useCheers() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["cheers", uid],
    enabled: !!uid,
    queryFn: () => rows<Cheer[]>(supabase.from("encouragements").select("*").or(`to_user.eq.${uid},from_user.eq.${uid}`).order("created_at", { ascending: false }).limit(30)),
  });
}

/** Toggles a habit for a date. Returns true when it was just completed. */
export function useToggleCheckin() {
  const uid = useUserId();
  const qc = useQueryClient();
  return async (habit: string, date: string, done: boolean): Promise<boolean> => {
    if (done) {
      const { error } = await supabase.from("habit_checkins").delete().eq("user_id", uid).eq("checkin_date", date).eq("habit", habit);
      if (error) throw new Error(error.message);
    } else {
      const { error } = await supabase.from("habit_checkins").insert({ user_id: uid, checkin_date: date, habit });
      if (error && !/duplicate/i.test(error.message)) throw new Error(error.message);
    }
    await qc.invalidateQueries({ queryKey: ["checkins"] });
    return !done;
  };
}

/** Marks an automatic ritual (hydration, logged meals, breathing, quiz) as done once per day. */
export async function markRitual(userId: string, habit: string, date: string): Promise<boolean> {
  const { error } = await supabase.from("habit_checkins").insert({ user_id: userId, checkin_date: date, habit });
  return !error;
}
