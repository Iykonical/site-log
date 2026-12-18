// A client's question to the builder and the replies (the server's routes/feedback.ts).
export type QueryPerson = { id: string; name: string; isClient: boolean };
export type Query = {
  id: string;
  body: string;
  createdAt: string;
  lastActivity: string;
  resolvedAt: string | null;
  resolvedBy: { id: string; name: string } | null;
  author: QueryPerson;
  stage: { id: string; name: string } | null;
  entry: { id: string; date: string; note: string; deleted: boolean } | null;
  replies: { id: string; body: string; createdAt: string; author: QueryPerson }[];
};

export const whenShort = (iso: string) =>
  new Date(iso).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// "About Foundation" / "About the entry of 15 Dec" / null for the whole project.
export function aboutText(q: Pick<Query, "stage" | "entry">): string | null {
  if (q.stage) return `About ${q.stage.name}`;
  if (q.entry) {
    const day = new Date(`${q.entry.date}T12:00:00Z`).toLocaleDateString([], { day: "numeric", month: "short", timeZone: "UTC" });
    return `About the entry of ${day}`;
  }
  return null;
}

