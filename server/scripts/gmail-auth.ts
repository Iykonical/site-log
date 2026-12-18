// One-time setup for sending the weekly email from a Gmail account.
//
//   npm run gmail:auth
//
// Asks for the OAuth client from Google Cloud, opens Google's sign-in in your browser,
// and prints the long-lived key (refresh token) to put in Render as GMAIL_REFRESH_TOKEN.
// It can send you a test email first. Nothing is saved to disk.
// Flow: https://developers.google.com/identity/protocols/oauth2/native-app (loopback + PKCE).
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createInterface } from "node:readline/promises";
import { GMAIL_SCOPE, gmailMailer } from "../src/lib/gmail.ts";

const rl = createInterface({ input: process.stdin, output: process.stdout });
const ask = async (q: string) => (await rl.question(q)).trim();

console.log("\nSite Log: connect a Gmail account for the weekly email.\n");
const clientId = process.env.GMAIL_CLIENT_ID || (await ask("OAuth client ID: "));
const clientSecret = process.env.GMAIL_CLIENT_SECRET || (await ask("OAuth client secret: "));
if (!clientId || !clientSecret) throw new Error("Both the client ID and secret are needed.");

const verifier = randomBytes(48).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");
const state = randomBytes(16).toString("base64url");

// Google sends the browser back to this address on your own machine.
const code = await new Promise<{ code: string; redirectUri: string }>((resolve, reject) => {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/") return void res.writeHead(404).end();
    const done = (message: string) => {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end(`${message}\nYou can close this tab.`);
      server.close();
    };
    if (url.searchParams.get("state") !== state) return done("Unexpected response; run the script again.");
    const error = url.searchParams.get("error");
    if (error) {
      done(`Google said: ${error}`);
      return reject(new Error(`Google refused: ${error}`));
    }
    done("Connected. Go back to the terminal.");
    resolve({ code: url.searchParams.get("code") ?? "", redirectUri });
  });
  let redirectUri = "";
  server.listen(0, "127.0.0.1", () => {
    redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    auth.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: GMAIL_SCOPE,
      code_challenge: challenge,
      code_challenge_method: "S256",
      state,
      access_type: "offline",
      prompt: "consent",
    }).toString();
    console.log("\nSign in with the Gmail account that should send the emails.");
    console.log("If the browser doesn't open, paste this link into it:\n");
    console.log(auth.toString(), "\n");
    if (process.platform === "darwin") spawn("open", [auth.toString()], { stdio: "ignore" });
  });
});

const res = await fetch("https://oauth2.googleapis.com/token", {
  method: "POST",
  body: new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    code: code.code,
    code_verifier: verifier,
    grant_type: "authorization_code",
    redirect_uri: code.redirectUri,
  }),
});
const tokens = (await res.json()) as { refresh_token?: string; scope?: string; error?: string; error_description?: string };
if (!res.ok || !tokens.refresh_token) {
  throw new Error(`No key from Google (${res.status}): ${tokens.error ?? ""} ${tokens.error_description ?? ""}`);
}
if (!tokens.scope?.includes(GMAIL_SCOPE)) {
  throw new Error("Google didn't grant permission to send email. Run again and tick the Gmail box.");
}

const from = await ask("\nThe Gmail address you signed in with (e.g. sitelog.updates@gmail.com): ");
const testTo = await ask("Send a test email to (press Enter to skip): ");
if (testTo) {
  const mailer = gmailMailer({ clientId, clientSecret, refreshToken: tokens.refresh_token }, `Site Log <${from}>`);
  const { id } = await mailer.send({
    to: testTo,
    subject: "Site Log test email",
    text: "If you can read this, Site Log can send the weekly email from this Gmail account.",
    html: "<p>If you can read this, Site Log can send the weekly email from this Gmail account.</p>",
    idempotencyKey: "gmail-auth-test",
  });
  console.log(`Sent (Gmail message ${id}). Check the inbox, and the spam folder.`);
}

console.log(`
Put these in Render → site-log-api → Environment (never in chat, code or GitHub):

  GMAIL_CLIENT_ID      ${clientId}
  GMAIL_CLIENT_SECRET  (the client secret you entered)
  GMAIL_REFRESH_TOKEN  ${tokens.refresh_token}
  EMAIL_FROM           Site Log <${from}>
`);
rl.close();
