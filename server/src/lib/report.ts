import PDFDocument from "pdfkit";

// Builds a site progress report as a PDF, in memory. Pure layout: the route gathers
// the data (including photo bytes) and handles access.

export type ReportPhoto = { contentType: string; data: Buffer | null };
export type ReportEntry = {
  date: string; // YYYY-MM-DD
  recordedAt: Date;
  authorName: string;
  note: string;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  stageName: string | null;
  warnings: string[]; // evidence warnings, same rules as the app and web page
  photos: ReportPhoto[];
};
export type ReportStage = {
  name: string;
  status: string; // e.g. "Day 4 of 14 · on track"
  signedOff: { by: string; at: Date; note: string } | null;
};
export type ReportStageEvent = { at: Date; kind: "COMPLETED" | "REOPENED"; stage: string; by: string; note: string };
export type ReportDeletion = { date: string; deletedAt: Date; by: string };
export type ReportInput = {
  projectName: string;
  address: string;
  from: string;
  to: string;
  timeZone: string;
  generatedAt: Date;
  entries: ReportEntry[]; // oldest first
  photosLeftOut: number;
  stages: ReportStage[]; // as they stand now; empty hides the section
  stageEvents: ReportStageEvent[]; // sign-offs and reopenings in the period
  deletions: ReportDeletion[]; // entries in the period that were deleted
};

const ACCENT = "#E07B00";
const WARN = "#B54708";
const MUTED = "#6B7280";
const THUMB_W = 160;
const THUMB_H = 120;
const GAP = 10;

export function buildReport(input: ReportInput, { compress = true } = {}): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: 50, bufferPages: true, compress });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const bottom = () => doc.page.height - doc.page.margins.bottom;
  const ensureSpace = (h: number) => {
    if (doc.y + h > bottom()) doc.addPage();
  };
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: input.timeZone, hour: "2-digit", minute: "2-digit" });
  const dateTime = new Intl.DateTimeFormat("en-GB", { timeZone: input.timeZone, dateStyle: "medium", timeStyle: "short" });

  // Title block
  doc.fillColor(ACCENT).fontSize(10).text("SITE LOG · PROGRESS REPORT", left, doc.y);
  doc.moveDown(0.3).fillColor("#111827").fontSize(22).text(input.projectName);
  if (input.address) doc.fillColor(MUTED).fontSize(11).text(input.address);
  doc.moveDown(0.5).fillColor("#111827").fontSize(11).text(`${formatDay(input.from)} to ${formatDay(input.to)}`);
  const authors = new Set(input.entries.map((e) => e.authorName)).size;
  const photoCount = input.entries.reduce((n, e) => n + e.photos.length, 0);
  doc
    .fillColor(MUTED)
    .fontSize(10)
    .text(
      `${input.entries.length} ${input.entries.length === 1 ? "entry" : "entries"} by ${authors} ${authors === 1 ? "person" : "people"}, ${photoCount} ${photoCount === 1 ? "photo" : "photos"}. Times in ${input.timeZone}.`,
    );
  const warned = input.entries.filter((e) => e.warnings.length > 0).length;
  if (warned || input.deletions.length) {
    const parts = [];
    if (warned) parts.push(`${warned} ${warned === 1 ? "entry has" : "entries have"} evidence warnings`);
    if (input.deletions.length) parts.push(`${input.deletions.length} deleted (listed at the end)`);
    doc.moveDown(0.2).fillColor(WARN).fontSize(10).text(`${parts.join("; ")}.`);
  }
  doc.moveDown(0.5).moveTo(left, doc.y).lineTo(left + width, doc.y).strokeColor("#E5E7EB").stroke();

  if (input.stages.length) {
    const done = input.stages.filter((s) => s.signedOff).length;
    doc.moveDown(1).fillColor(ACCENT).fontSize(13).text("Stages now", left);
    doc.fillColor(MUTED).fontSize(9).text(`${done} of ${input.stages.length} signed off`);
    doc.moveDown(0.3);
    for (const s of input.stages) {
      ensureSpace(30);
      const y = doc.y;
      doc.fillColor("#111827").fontSize(10).text(s.name, left, y, { width: width * 0.55 });
      const after = doc.y;
      doc.fillColor(MUTED).fontSize(9).text(s.status, left + width * 0.55, y, { width: width * 0.45, align: "right" });
      doc.y = Math.max(after, doc.y);
      if (s.signedOff) {
        const note = s.signedOff.note ? `: ${s.signedOff.note}` : "";
        const line = `Signed off by ${s.signedOff.by}, ${dateTime.format(s.signedOff.at)}${note}`;
        doc.fillColor(MUTED).fontSize(8).text(line, left + 10, doc.y, { width: width - 10 });
      }
      doc.moveDown(0.2);
    }
    if (input.stageEvents.length) {
      ensureSpace(40);
      doc.moveDown(0.5).fillColor("#111827").fontSize(10).text("Sign-offs and reopenings in this period", left);
      for (const e of input.stageEvents) {
        const what = e.kind === "COMPLETED" ? "signed off" : "reopened";
        const note = e.note ? `. ${e.kind === "REOPENED" ? "Reason" : "Note"}: ${e.note}` : "";
        doc
          .fillColor(e.kind === "REOPENED" ? WARN : MUTED)
          .fontSize(9)
          .text(`${dateTime.format(e.at)}: ${e.stage} ${what} by ${e.by}${note}`, left, doc.y, { width });
      }
    }
    doc.moveDown(0.5).moveTo(left, doc.y).lineTo(left + width, doc.y).strokeColor("#E5E7EB").stroke();
  }

  if (input.entries.length === 0) {
    doc.moveDown(2).fillColor(MUTED).fontSize(12).text("No entries in this period.", { align: "center" });
  }

  let currentDay = "";
  for (const entry of input.entries) {
    // Space to keep the note together with its first row of photos.
    const noteHeight = Math.min(doc.fontSize(11).heightOfString(entry.note, { width }), 200);
    const entryHeight = 30 + noteHeight + entry.warnings.length * 12 + (entry.photos.length > 0 ? THUMB_H + 10 : 0);
    if (entry.date !== currentDay) {
      currentDay = entry.date;
      ensureSpace(40 + entryHeight); // a day heading never ends a page alone
      doc.moveDown(1).fillColor(ACCENT).fontSize(13).text(formatDay(entry.date, true), left);
      doc.moveDown(0.2);
    }
    const meta = [`${time.format(entry.recordedAt)} · ${entry.authorName}`];
    if (entry.stageName) meta.push(entry.stageName);
    if (entry.latitude !== null && entry.longitude !== null) {
      meta.push(
        `${entry.latitude.toFixed(5)}, ${entry.longitude.toFixed(5)}${entry.accuracyM !== null ? ` (±${Math.round(entry.accuracyM)} m)` : ""}`,
      );
    }
    ensureSpace(entryHeight);
    doc.moveDown(0.4).fillColor(MUTED).fontSize(9).text(meta.join("  ·  "), left, doc.y, { width });
    for (const w of entry.warnings) doc.fillColor(WARN).fontSize(9).text(`Warning: ${w}`, left, doc.y, { width });
    doc.moveDown(0.15).fillColor("#111827").fontSize(11).text(entry.note, left, doc.y, { width });

    // Photos in a grid, three to a row.
    let col = 0;
    let rowTop = 0;
    for (const photo of entry.photos) {
      if (col === 0) {
        doc.moveDown(0.4);
        ensureSpace(THUMB_H);
        rowTop = doc.y;
      }
      const x = left + col * (THUMB_W + GAP);
      if (photo.data && (photo.contentType === "image/jpeg" || photo.contentType === "image/png")) {
        try {
          doc.image(photo.data, x, rowTop, { fit: [THUMB_W, THUMB_H], align: "center", valign: "center" });
        } catch {
          placeholder(doc, x, rowTop, "Photo couldn't be read");
        }
      } else {
        placeholder(doc, x, rowTop, photo.data ? "WebP photo: see the app" : "Photo file missing");
      }
      col = (col + 1) % 3;
      if (col === 0) doc.y = rowTop + THUMB_H;
    }
    if (col !== 0) doc.y = rowTop + THUMB_H;
    doc.x = left;
  }

  if (input.photosLeftOut > 0) {
    doc
      .moveDown(1)
      .fillColor(MUTED)
      .fontSize(9)
      .text(`${input.photosLeftOut} more photos are in the app but not in this report (size limit).`, left);
  }

  if (input.deletions.length) {
    ensureSpace(60);
    doc.moveDown(1.5).fillColor(WARN).fontSize(13).text("Deleted entries", left);
    doc
      .fillColor(MUTED)
      .fontSize(9)
      .text("Entries for days in this period that were deleted. Clients see these too.", left, doc.y, { width });
    doc.moveDown(0.3);
    for (const d of input.deletions) {
      ensureSpace(14);
      const line = `Entry for ${formatDay(d.date)}: deleted by ${d.by}, ${dateTime.format(d.deletedAt)}`;
      doc.fillColor("#111827").fontSize(10).text(line, left, doc.y, { width });
    }
  }

  // Footer on every page. Writing inside the bottom margin would make pdfkit start a
  // new page, so the margin is lifted while writing it.
  const range = doc.bufferedPageRange();
  const generated = new Intl.DateTimeFormat("en-GB", {
    timeZone: input.timeZone,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(input.generatedAt);
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const saved = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc
      .fillColor(MUTED)
      .fontSize(8)
      .text(`Generated ${generated} · Page ${i + 1} of ${range.count}`, left, doc.page.height - 35, {
        width,
        align: "center",
        lineBreak: false,
      });
    doc.page.margins.bottom = saved;
  }

  doc.end();
  return done;
}

function placeholder(doc: PDFKit.PDFDocument, x: number, y: number, text: string) {
  doc.rect(x, y, THUMB_W, THUMB_H).fillAndStroke("#F3F4F6", "#E5E7EB");
  doc.fillColor(MUTED).fontSize(8).text(text, x + 8, y + THUMB_H / 2 - 4, { width: THUMB_W - 16, align: "center" });
}

// "2026-12-15" → "15 Dec 2026" (or "Tuesday 15 December 2026"), as a calendar day.
function formatDay(date: string, long = false): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    ...(long ? { weekday: "long", day: "numeric", month: "long", year: "numeric" } : { day: "numeric", month: "short", year: "numeric" }),
  }).format(new Date(`${date}T00:00:00Z`));
}
