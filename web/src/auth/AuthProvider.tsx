import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase.ts";
import { isConfigured } from "../env.ts";

interface AuthState {
  session: Session | null;
  loading: boolean;
  recovering: boolean;
}

const AuthContext = createContext<AuthState>({ session: null, loading: true, recovering: false });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ session: null, loading: isConfigured, recovering: false });

  useEffect(() => {
    if (!isConfigured) return;
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (active) setState((s) => ({ ...s, session: data.session, loading: false }));
    });
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      // The kitchen keeps a copy of the grocery list and stock for offline use: it leaves with you.
      if (event === "SIGNED_OUT") for (const k of Object.keys(localStorage)) if (k.startsWith("ojas-kitchen")) localStorage.removeItem(k);
      setState((s) => ({ session, loading: false, recovering: event === "PASSWORD_RECOVERY" ? true : s.recovering && event !== "USER_UPDATED" }));
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  return <AuthContext.Provider value={state}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  return useContext(AuthContext);
}
