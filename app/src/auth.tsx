import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, clearTokens, refreshSession, saveTokens, setSignedOutHandler } from "./lib/api";
import { tokenStore } from "./lib/token-store";
import type { Challenge, Tokens, User } from "./lib/types";

type SignIn = (Tokens & { user: User }) | { challenge: Challenge };

type AuthState =
  | { status: "loading" }
  | { status: "signedOut" }
  // offline: opened from the cached user because the server couldn't be reached.
  | { status: "signedIn"; user: User; offline: boolean };

type AuthContextValue = AuthState & {
  // Each resolves to a challenge when an emailed code must be entered first, else null.
  login: (email: string, password: string) => Promise<Challenge | null>;
  signup: (name: string, email: string, password: string) => Promise<Challenge | null>;
  verifyCode: (challengeId: string, code: string) => Promise<void>;
  resendCode: (challengeId: string) => Promise<Challenge>;
  forgotPassword: (email: string) => Promise<Challenge>;
  resetPassword: (challengeId: string, code: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: "loading" });

  const signOutLocally = useCallback(async () => {
    await clearTokens();
    setState({ status: "signedOut" });
  }, []);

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

  // A session, or the challenge to show. Servers before email codes always send a session.
  const signIn = useCallback(
    async (res: SignIn): Promise<Challenge | null> => {
      if ("challenge" in res) return res.challenge;
      await start(res);
      return null;
    },
    [start],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      ...state,
      login: async (email, password) =>
        signIn(await api<SignIn>("/auth/login", { method: "POST", body: { email, password }, auth: false })),
      signup: async (name, email, password) =>
        signIn(await api<SignIn>("/auth/signup", { method: "POST", body: { name, email, password }, auth: false })),
      verifyCode: async (challengeId, code) => {
        await signIn(await api<SignIn>("/auth/challenge/verify", { method: "POST", body: { challengeId, code }, auth: false }));
      },
      resendCode: async (challengeId) =>
        (await api<{ challenge: Challenge }>("/auth/challenge/resend", { method: "POST", body: { challengeId }, auth: false }))
          .challenge,
      forgotPassword: async (email) =>
        (await api<{ challenge: Challenge }>("/auth/password/forgot", { method: "POST", body: { email }, auth: false })).challenge,
      resetPassword: async (challengeId, code, password) => {
        await api("/auth/password/reset", { method: "POST", body: { challengeId, code, password }, auth: false });
      },
      logout: async () => {
        const refreshToken = await tokenStore.getRefreshToken();
        // Revoke on the server if we can; log out locally either way.
        if (refreshToken) {
          await api("/auth/logout", { method: "POST", body: { refreshToken }, auth: false }).catch(() => {});
        }
        await signOutLocally();
      },
    }),
    [state, signIn, signOutLocally],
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
