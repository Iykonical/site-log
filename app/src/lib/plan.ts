import { ApiError } from "./api";

// The plan of the caller's firm, or their own when they work alone. Matches the server's
// GET /api/plan (server/src/routes/plan.ts).
export type PlanId = "FREE" | "SOLO" | "FIRM" | "ENTERPRISE";

export type PlanLimits = {
  name: string;
  priceNgn: number | null; // a month, before VAT; null = agreed with each firm
  sites: number | null; // null = no limit
  staff: number | null;
  clientsPerSite: number | null;
  reports: boolean;
  weeklyEmail: boolean;
  admins: boolean;
};

export type PlanInfo = {
  owner: { kind: "firm"; name: string; role: string } | { kind: "personal" };
  canChange: boolean;
  plan: PlanId;
  paidUntil: string | null;
  lapsed: boolean;
  limits: PlanLimits;
  usage: { activeSites: number; staff: number | null };
  activeDays: number;
  lastRequest: { plan: PlanId; createdAt: string } | null;
  plans: (PlanLimits & { id: PlanId })[];
};

// The server refuses something because of the plan (402, code plan_limit).
export const isPlanLimit = (err: unknown) => err instanceof ApiError && err.body.code === "plan_limit";

export const PLAN_RANK: Record<PlanId, number> = { FREE: 0, SOLO: 1, FIRM: 2, ENTERPRISE: 3 };

export const naira = (n: number) => `₦${n.toLocaleString("en-NG")}`;

export const priceLabel = (p: PlanLimits) =>
  p.priceNgn === null ? "From ₦150,000 a month" : p.priceNgn === 0 ? "Free" : `${naira(p.priceNgn)} a month`;

// What each plan includes, in plain words, for the plan cards.
export function planFeatures(p: PlanLimits): string[] {
  const n = (value: number | null, one: string, many: string) =>
    value === null ? `Unlimited ${many}` : `${value} ${value === 1 ? one : many}`;
  return [
    p.sites === null ? "7 or more active sites, agreed with you" : `${n(p.sites, "active site", "active sites")}`,
    p.staff === null ? "Unlimited staff" : `${p.staff} staff`,
    p.clientsPerSite === null ? "Unlimited clients" : `${n(p.clientsPerSite, "client", "clients")} per site`,
    "Every trust check, stages, approvals and questions",
    ...(p.reports ? ["PDF reports", "Monday email to clients"] : []),
    ...(p.admins ? ["Firm admins"] : []),
  ];
}
