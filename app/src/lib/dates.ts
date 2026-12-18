import { localDate } from "./media";

const DAY_MS = 24 * 60 * 60 * 1000;
const asDay = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y!, m! - 1, d!);
};

// "2026-12-15" → "Today", "Yesterday", "Tue 15 Dec", or "Tue 15 Dec 2025" in another year.
// Read as a calendar day, so there is no time zone shift.
export function formatDay(ymd: string, today = localDate()): string {
  const days = Math.round((asDay(today).getTime() - asDay(ymd).getTime()) / DAY_MS);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  const date = asDay(ymd);
  return date.toLocaleDateString([], {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(date.getFullYear() !== asDay(today).getFullYear() && { year: "numeric" }),
  });
}

// A moment in time as "today", "yesterday", "3 days ago" or "on 2 Dec".
export function relativeDay(iso: string, now = new Date()): string {
  const days = Math.round((asDay(localDate(now)).getTime() - asDay(localDate(new Date(iso))).getTime()) / DAY_MS);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return `on ${new Date(iso).toLocaleDateString([], { day: "numeric", month: "short" })}`;
}
