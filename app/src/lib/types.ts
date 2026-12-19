// Shapes the auth endpoints return. Project and entry shapes live in src/sync/types.ts.
export type User = { id: string; email: string; name: string };
// refreshToken: absent on the web, where the server keeps it in an httpOnly cookie.
export type Tokens = { accessToken: string; refreshToken?: string; accessTokenExpiresIn: number };

// A code was emailed and must be entered before signing in (or to reset a password).
export type Challenge = {
  id: string;
  purpose: "VERIFY_EMAIL" | "LOGIN" | "RESET_PASSWORD" | "DELETE_ACCOUNT";
  email: string; // masked: "a**@example.com"
  expiresAt: string;
};
export type Security = { twoFactorEnabled: boolean; twoFactorRequiredBy: string | null };
export type FirmRole = "OWNER" | "ADMIN" | "MANAGER" | "SUPERVISOR";
export type Firm = { id: string; name: string; role: FirmRole };
