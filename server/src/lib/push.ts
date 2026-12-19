import { prisma } from "../db.ts";

// Push notifications to phones, through Expo's push service: the app registers the
// token Expo gives it (routes/push.ts), and we post messages to Expo, which hands them
// to Google (Android) or Apple (iPhone). Like email notices, pushes are best-effort:
// the action they announce is already saved, so a failed push is logged, never an error.
//
// Expo's rules (docs.expo.dev/push-notifications/sending-notifications): up to 100
// messages a request; a ticket with the error DeviceNotRegistered means the app was
// uninstalled or notifications were turned off, so that token is dropped.

export type PushMessage = {
  title: string;
  body: string;
  // Where a tap opens the app: a project, and optionally a screen in it.
  data: { projectId?: string; screen?: "queries" | "stages" | "snags" | "materials" | "entry" };
};

type ExpoMessage = PushMessage & { to: string; sound: "default"; channelId: "default" };
type Ticket = { status: "ok" | "error"; message?: string; details?: { error?: string } };

export interface PushSender {
  send(messages: ExpoMessage[]): Promise<Ticket[]>;
}

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const BATCH = 100;

export const expoPushSender: PushSender = {
  async send(messages) {
    const res = await fetch(EXPO_PUSH_URL, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(messages),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Expo push ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const body = (await res.json()) as { data?: Ticket[] };
    return body.data ?? [];
  },
};

// Tests swap in a recorder; nothing leaves the machine.
export class MemoryPushSender implements PushSender {
  sent: ExpoMessage[] = [];
  // Tokens that answer DeviceNotRegistered, to test that they're dropped.
  gone = new Set<string>();
  async send(messages: ExpoMessage[]): Promise<Ticket[]> {
    this.sent.push(...messages);
    return messages.map((m) =>
      this.gone.has(m.to) ? { status: "error", details: { error: "DeviceNotRegistered" } } : { status: "ok" },
    );
  }
}

let sender: PushSender = expoPushSender;
export function setPushSender(s: PushSender) {
  sender = s;
}

// Sends one message to every phone of these people. Never throws.
export async function pushTo(userIds: string[], message: PushMessage): Promise<void> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return;
  try {
    const tokens = await prisma.pushToken.findMany({ where: { userId: { in: ids } }, select: { token: true } });
    for (let i = 0; i < tokens.length; i += BATCH) {
      const batch = tokens.slice(i, i + BATCH).map(
        (t): ExpoMessage => ({ ...message, to: t.token, sound: "default", channelId: "default" }),
      );
      const tickets = await sender.send(batch);
      const gone = batch.filter((_, j) => tickets[j]?.details?.error === "DeviceNotRegistered").map((m) => m.to);
      if (gone.length > 0) await prisma.pushToken.deleteMany({ where: { token: { in: gone } } });
      tickets.forEach((t, j) => {
        if (t.status === "error" && t.details?.error !== "DeviceNotRegistered") {
          console.error(`push to ${batch[j]?.to.slice(0, 24)}… failed: ${t.message ?? t.details?.error}`);
        }
      });
    }
  } catch (err) {
    console.error("push failed", err);
  }
}
