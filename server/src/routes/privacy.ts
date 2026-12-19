import { Router } from "express";
import { env } from "../env.ts";

// The privacy policy, at /privacy. Google asks for one before an app that sends Gmail
// can be published. Keep it true to what the code does: change it when the data does.
export const privacyRouter = Router();

const UPDATED = "19 December 2026";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// The address people can write to: the one the weekly email comes from, if set.
function contactAddress(): string | null {
  const from = env.EMAIL_FROM;
  if (!from) return null;
  return /<([^>]+)>/.exec(from)?.[1] ?? from;
}

privacyRouter.get("/privacy", (_req, res) => {
  const contact = contactAddress();
  const write = contact
    ? `email <a href="mailto:${esc(contact)}">${esc(contact)}</a>`
    : "contact the building firm that invited you";
  res.type("html").set("Cache-Control", "public, max-age=3600").send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Site Log: privacy policy</title>
<style>
body{margin:0;background:#F4F5F7;color:#1C2430;font:15px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:720px;margin:0 auto;padding:24px 16px 48px}
h1{font-size:26px;margin:8px 0 4px}h2{font-size:17px;margin:28px 0 6px}
.brand{font-weight:700;color:#E07B00}.muted{color:#667085}a{color:#B54708}
</style></head><body><main>
<div class="brand">Site Log</div>
<h1>Privacy policy</h1>
<p class="muted">Last updated ${UPDATED}</p>

<p>Site Log is a site diary for building projects. Site managers record daily progress with notes and photos, and the clients who are paying for the building can follow it. This page explains what Site Log stores, who can see it, and how to have it removed.</p>

<h2>What Site Log stores</h2>
<ul>
<li><strong>Your account:</strong> your name, email address, and your password in a scrambled (hashed) form that can't be read back.</li>
<li><strong>Projects you belong to</strong> and your role in each: manager, supervisor or client.</li>
<li><strong>Site entries</strong> made by the building team: the date, a note, the building stage, photos taken with the app's camera, the phone's location and accuracy when the entry was made, whether the phone reported a simulated (fake) location, the time on the phone and the time the server received it.</li>
<li><strong>History:</strong> earlier versions of edited entries, who deleted an entry and when, and stage sign-offs and reopenings with their notes.</li>
<li><strong>Your email settings</strong>, such as whether you get the weekly summary, and a record of which weekly emails were sent.</li>
</ul>

<h2>Who can see it</h2>
<p>Only members of a project see that project. The building team sees all of it. Clients see the entries, photos, history and warnings, and the names of the building team, but not other clients or anyone's email address. Site Log does not sell data, show ads, or use tracking or analytics.</p>

<h2>Email</h2>
<p>Clients get a weekly summary of their project by email, unless they turn it off. Every email has a link to stop it, and the setting is also on the project's web page. The emails are sent from a Google (Gmail) account that belongs to Site Log, using Google's Gmail API with permission to send email only. Site Log never reads, stores or changes the messages in that mailbox. Site Log's use of information received from Google APIs adheres to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>

<h2>Where it is kept</h2>
<p>Data is stored with the service providers Site Log runs on: Render (the server), Neon (the database) and Cloudflare R2 (photos). Weekly emails pass through Google. These providers process the data only to run the service.</p>

<h2>Cookies</h2>
<p>The client web page sets one cookie, which keeps you signed in. It is used for nothing else.</p>

<h2>Keeping and removing data</h2>
<p>A site's record is kept while the project exists, because its value is that it can't quietly change. Entries that are deleted stay listed as deleted, so the record stays honest.</p>
<p>You can <a href="/delete-account">delete your account</a> yourself at any time, in the app (Account › Delete account) or on the web page. Deleting it erases your name, email address and password, signs you out everywhere, removes you from every project and firm, and deletes any project and its photos that only you were on. What you did on projects that carry on (entries you logged with their photos and locations, stage sign-offs, approvals, questions and replies) stays on those projects' records, because the other people on them rely on it, and shows as "Former team member" or "Former client" instead of your name. Before you can delete it, a firm you own with other staff must be handed to one of them, and a project outside a firm that other people are on must have another manager.</p>
<p>For anything else, such as a copy of your data, ${write}. Requests are handled within 30 days.</p>

<h2>Changes</h2>
<p>If this policy changes, the date above changes with it.</p>
</main></body></html>`);
});

// How to delete an account, for people who no longer have the app (Google Play asks for
// a page like this). The deleting itself happens after signing in, in the app or on
// the web page, so nobody can delete someone else's account from here.
privacyRouter.get("/delete-account", (_req, res) => {
  const contact = contactAddress();
  res.type("html").set("Cache-Control", "public, max-age=3600").send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Site Log: delete your account</title>
<style>
body{margin:0;background:#F4F5F7;color:#1C2430;font:15px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:720px;margin:0 auto;padding:24px 16px 48px}
h1{font-size:26px;margin:8px 0 12px}h2{font-size:17px;margin:28px 0 6px}
.brand{font-weight:700;color:#E07B00}.muted{color:#667085}a{color:#B54708}
.button{display:inline-block;background:#E07B00;color:#fff;text-decoration:none;font-weight:700;padding:10px 18px;border-radius:8px}
</style></head><body><main>
<div class="brand">Site Log</div>
<h1>Delete your Site Log account</h1>
<p>You can delete your account yourself, without the app:</p>
<ol>
<li>Sign in on the Site Log web page with your email and password.</li>
<li>Choose <strong>Delete account</strong> at the bottom of the page.</li>
<li>Enter your password, then the code we email you.</li>
</ol>
<p><a class="button" href="/portal/#delete">Sign in to delete your account</a></p>
<p>In the app, it's under Account › Delete account.</p>

<h2>What is deleted</h2>
<p>Your name, email address and password; every device you're signed in on; your place on every project and firm; and any project, with its photos, that only you were on. You can then make a new account with the same email address.</p>

<h2>What is kept</h2>
<p>What you did on projects that carry on stays on their record, because the other people on them rely on it: entries you logged with their photos and locations, stage sign-offs, approvals, questions and replies. They show as "Former team member" or "Former client" instead of your name.</p>

<h2>Before you can delete it</h2>
<p>If you own a firm with other staff, make one of them the owner first. If you're the only manager of a project that other people are on, make one of them a manager first.</p>
${contact ? `<p class="muted">Can't sign in? Email <a href="mailto:${esc(contact)}">${esc(contact)}</a> from the address on the account and we'll delete it within 30 days.</p>` : ""}
<p class="muted"><a href="/privacy">Privacy policy</a></p>
</main></body></html>`);
});
