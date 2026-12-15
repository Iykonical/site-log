import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, clearTokens, refreshSession, saveTokens, setSignedOutHandler } from "./lib/api";
import { tokenStore } from "./lib/token-store";
import type { Tokens, User } from "./lib/types";

type AuthState =
  | { status: "loading" }
  | { status: "signedOut" }
  // offline: opened from the cached user because the server couldn't be reached.
  | { status: "signedIn"; user: User; offline: boolean };

type AuthContextValue = AuthState & {
  login: (email: string, password: string) => Promise<void>;
  signup: (name: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [state, setState] = useState<AuthState>({ status: "loading" });

  const signOutLocally = useCallback(async () => {
    await clearTokens();
    qc.clear();
    setState({ status: "signedOut" });
  }, [qc]);

  useEffect(() => {
    setSignedOutHandler(() => void signOutLocally());

    // On launch: swap the saved refresh token for a fresh session.
    (async () => {
      const cached = await tokenStore.getUser();
      const result = await refreshSession();
      if (result === "ok") {
        const { user } = await api<{ user: User }>("/auth/me");
        await tokenStore.setUser(JSON.stringify(user));
        setState({ status: "signedIn", user, offline: false });
      } else if (result === "offline" && cached) {
        setState({ status: "signedIn", user: JSON.parse(cached) as User, offline: true });
      } else {
        setState({ status: "signedOut" });
      }
    })().catch(() => setState({ status: "signedOut" }));
  }, [signOutLocally]);

  const start = useCallback(async (res: Tokens & { user: User }) => {
    await saveTokens(res);
    await tokenStore.setUser(JSON.stringify(res.user));
    setState({ status: "signedIn", user: res.user, offline: false });
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      ...state,
      login: async (email, password) =>
        start(await api("/auth/login", { method: "POST", body: { email, password }, auth: false })),
      signup: async (name, email, password) =>
        start(await api("/auth/signup", { method: "POST", body: { name, email, password }, auth: false })),
      logout: async () => {
        const refreshToken = await tokenStore.getRefreshToken();
        // Revoke on the server if we can; log out locally either way.
        if (refreshToken) {
          await api("/auth/logout", { method: "POST", body: { refreshToken }, auth: false }).catch(() => {});
        }
        await signOutLocally();
      },
    }),
    [state, start, signOutLocally],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}

export function useUser(): User {
  const auth = useAuth();
  if (auth.status !== "signedIn") throw new Error("useUser needs a signed-in user");
  return auth.user;
}
