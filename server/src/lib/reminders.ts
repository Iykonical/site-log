import { prisma } from "../db.ts";
import { pushTo } from "./push.ts";
import { localToday } from "./weekly.ts";

// "Nothing logged today": one push, late afternoon, to the building team of each site
// that is being worked on but has no entry for today. The pilot's measure is whether
// sites are logged every day; this is the nudge. Push only, never email: a daily email
// would soon be ignored, and so would the weekly one.

// A site counts as being worked on if it was started, or logged, in the last two weeks.
// Paused or finished sites aren't nagged.
const RECENT_DAYS = 14;

export async function sendDailyReminders(now: Date) {
  const today = localToday(now);
  const date = new Date(`${today}T00:00:00Z`);
  const recent = new Date(now.getTime() - RECENT_DAYS * 86_400_000);

  const projects = await prisma.project.findMany({
    where: {
      OR: [{ createdAt: { gte: recent } }, { entries: { some: { deletedAt: null, createdAt: { gte: recent } } } }],
      entries: { none: { deletedAt: null, date } },
      reminders: { none: { date } },
    },
    select: {
      id: true,
      name: true,
      members: { where: { role: { in: ["MANAGER", "SUPERVISOR"] } }, select: { userId: true } },
    },
  });

  let sent = 0;
  for (const p of projects) {
    // Claim the day first: if the job runs twice at once, only one sends.
    const claimed = await prisma.dailyReminder
      .create({ data: { projectId: p.id, date } })
      .then(() => true)
      .catch((err: unknown) => {
        if ((err as { code?: string })?.code === "P2002") return false;
        throw err;
      });
    if (!claimed || p.members.length === 0) continue;
    await pushTo(
      p.members.map((m) => m.userId),
      {
        title: "Nothing logged today",
        body: `${p.name}: add today's entry before you leave site.`,
        data: { projectId: p.id, screen: "entry" },
      },
    );
    sent++;
  }
  return { date: today, projects: sent };
}
