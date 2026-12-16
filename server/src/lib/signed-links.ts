import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../env.ts";

// Links in emails can't carry a login, so they carry a signature instead: an HMAC of
// what the link is for, keyed by the server's secret. Each purpose has its own prefix,
// so a signature for one kind of link is useless for another.

const sign = (message: string) => createHmac("sha256", env.JWT_SECRET).update(message).digest("base64url");

function check(message: string, sig: unknown): boolean {
  if (typeof sig !== "string") return false;
  const expected = Buffer.from(sign(message));
  const given = Buffer.from(sig);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// Photos shown in an email, valid for 60 days (long enough to scroll back to last month).
const PHOTO_LINK_DAYS = 60;

export function photoLink(photoId: string, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + PHOTO_LINK_DAYS * 24 * 60 * 60;
  const sig = sign(`email-photo:${photoId}:${exp}`);
  return `${env.PUBLIC_URL}/api/email/photos/${photoId}?exp=${exp}&sig=${sig}`;
}

export function checkPhotoLink(photoId: string, exp: unknown, sig: unknown, now = Date.now()): boolean {
  const expNum = Number(exp);
  if (!Number.isInteger(expNum) || expNum * 1000 < now) return false;
  return check(`email-photo:${photoId}:${expNum}`, sig);
}

// Unsubscribe from one project's weekly email. Doesn't expire: old emails must keep working.
export function unsubscribeLink(projectId: string, userId: string): string {
  const sig = sign(`unsubscribe:${projectId}:${userId}`);
  return `${env.PUBLIC_URL}/api/email/unsubscribe?p=${projectId}&u=${userId}&sig=${sig}`;
}

export function checkUnsubscribe(projectId: string, userId: string, sig: unknown): boolean {
  return check(`unsubscribe:${projectId}:${userId}`, sig);
}
