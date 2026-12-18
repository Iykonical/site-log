# Site Log

<img src="app/assets/logo/site-log-wordmark.svg" alt="Site Log: Build it. Log it. Prove it." width="360" />

An offline-first app for logging daily progress on construction sites. Supervisors record notes, photos and GPS location on their phones, even with no signal; entries sync to the server when the phone reconnects, and managers see every site's progress.

**Status:** All 4 milestones built. Live deployment and the Android APK: see [DEPLOY.md](DEPLOY.md).

**Android APK:** [install from Expo](https://expo.dev/accounts/ikedinachi/projects/site-log/builds/c4208949-ce68-4698-95d2-21f98989dc6b) (open on an Android phone) · **Live API:** [site-log-api.onrender.com](https://site-log-api.onrender.com/api/health) (free tier: the first request after 15 idle minutes takes about a minute)

<!-- Add when recorded: · **Demo video:** link -->

| Milestone | Scope | Status |
|---|---|---|
| 1. API | Token auth for phones, projects and roles, offline-safe entries, change feed, photo upload | Done |
| 2. The app | React Native (Expo): login, projects, entry form with camera and location | Done |
| 3. Offline sync | Local database on the phone, upload queue, retries, conflict handling | Done |
| 4. Ship it | Cloudflare R2 photo storage, PDF progress report, Render deploy, Android build (EAS), CI | Done |

## Features

- Sign up and log in; the session survives app restarts and refreshes itself
- **Email codes:** a 6-digit code by email confirms the address at signup and resets a forgotten password (app and client web page)
- **Opening:** the logo and tagline while the app checks the saved sign-in, then (first time on a phone only) a five-slide feature tour with Skip, then the welcome choices. The logo's icons are drawn by `app/scripts/make-icons.mjs`; vector masters are in `app/assets/logo/`
- **Welcome screen:** new people first choose "We're a building firm", "I'm joining my firm" (invite code, checked before the account is made), "I work on my own" or "I'm a client" (the code from their builder's email), so firm staff don't end up with personal accounts
- **Firms:** a building firm signs up with an owner, invites staff (admin, manager, supervisor) with one-time codes, and chooses who works on which project. Owners and admins see and manage every project of the firm; removing someone takes them off all of its projects
- **Sign-in codes (2FA) by email:** required for firm owners and admins, optional for everyone else
- Projects with managers, supervisors and read-only clients
- **Adding a client, by email only:** a manager enters the client's name and email in the app; the server emails a one-time code (and a link to the web page) that works for 7 days and only for that email. The manager never sees or forwards the code. Adding the same email again sends a new code and cancels the old one; unused invites can be cancelled
- **Client approvals:** a client approves a signed-off stage, recorded with their name and the time. If the stage is reopened and signed off again, it needs approving again. Managers get an email
- **Client queries:** a client asks the builder a question about the project, a stage or an entry. Managers get an email; anyone on the team answers in the app, and the client gets an email. The person who asked or a manager marks it resolved; a later reply opens it again. Everything stays on record
- A timeline of each site's entries, grouped by day
- **Building stages** (site preparation, foundation, blockwork, roofing… editable per project): every entry is tagged with its stage; each stage shows day N of its planned duration and whether it's behind; a manager signs a stage off with the photos that show it finished, and can reopen it only with a recorded reason
- New entries with a note, camera photos (no gallery uploads), and the phone's GPS position
- Photos are shrunk to 1600 px JPEGs on the phone before upload (a 12 MP photo goes from several MB to a few hundred KB)
- **Works with no signal.** Entries, edits, deletions and photos save on the phone instantly and upload in the background when there's a connection. The app opens and shows every project offline.
- Edit and delete entries (managers: any entry; supervisors: their own). Every earlier version is kept, and deleted entries stay visible as deleted
- **Evidence checks clients can see:** entries logged outside the site's radius, a simulated (fake) GPS location, or no location are flagged; each entry shows both the phone's time and the time the server received it; the exact same photo can't be uploaded twice
- **Client web page** (`/portal`): the same as the client's view in the app, in a browser with no app to install: the timeline, photos, warnings, edit history, PDF reports, approvals and queries. The invite email's link opens it with the code filled in
- When the same entry was changed on two devices, the app shows both versions and you choose
- A status line on every screen says whether everything has reached the server
- **PDF progress reports** for any period up to 31 days: stages and sign-offs, every entry with its stage, warnings and photos, grouped by day, and a list of deleted entries; shared from the phone by email, WhatsApp or Files
- **Weekly client email** every Monday: last week's updates, the current stage, sign-offs, warnings, deletions and up to six photos. Clients can stop it with one click or from the web page. Sent through Resend, or through a Gmail account (Gmail API) until there's a domain
- A project that clients follow can't be deleted until they're removed from it

## Tech stack

- **App:** React Native with Expo (SDK 58), Expo Router, expo-sqlite (local database), NetInfo, expo-secure-store, expo-image-picker, expo-location

- **API:** Node.js, Express 5, TypeScript, Zod validation
- **Database:** PostgreSQL with Prisma ORM 7
- **Auth:** bcrypt, short-lived JWT access tokens, rotating refresh tokens stored hashed
- **Photos:** Cloudflare R2 (S3 API) in production, local disk in development
- **Reports:** PDFKit, built on the server
- **Hosting:** Render (API), Neon (Postgres), EAS Build (Android APK), GitHub Actions (CI)
- **Tests:** Vitest + Supertest against a real test database, including concurrency tests, and sync tests that run the app's sync engine against the real API

## Running locally

Requires Node.js 22+ and PostgreSQL.

```bash
createdb sitelog_dev
createdb sitelog_test
cd server
npm install
cp .env.example .env          # then set DATABASE_URL and JWT_SECRET
npx prisma migrate dev        # creates the tables
npm run dev                   # http://localhost:4010
```

Checks:

```bash
npm test && npm run typecheck
```

### The app on your phone

1. Install **Expo Go** from the App Store or Google Play.
2. Find your Mac's Wi-Fi address: System Settings → Wi-Fi → Details → IP address (e.g. `192.168.1.20`). Phone and Mac must be on the same Wi-Fi.
3. In `app/`, copy `.env.example` to `.env` and set `EXPO_PUBLIC_API_URL=http://192.168.1.20:4010` (your address).
4. Start the API (above), then:

```bash
cd app
npm install
npx expo start
```

5. Scan the QR code: with the Camera app on iPhone, or from inside Expo Go on Android.

### The app in a browser (for development)

Set `CORS_ORIGINS="http://localhost:8081"` in `server/.env`, keep `EXPO_PUBLIC_API_URL=http://localhost:4010` in `app/.env`, then `npx expo start --web`. Camera and GPS behave differently in a browser, so test those on a phone. The local database works in the browser too (SQLite compiled to WebAssembly); `app/metro.config.js` adds the headers it needs.

## API

All routes are under `/api`. Except the sign-in routes under `/auth`, requests need `Authorization: Bearer <accessToken>`. Errors are `{ "error": "message" }`.

| Method | Path | What it does |
|---|---|---|
| POST | `/auth/signup` | Create account → `{ challenge }`: a code is emailed to confirm the address. Optional `firmName` (set up a firm) or `inviteCode` (join one), done once the email is confirmed |
| POST | `/auth/firm-code` | `{ code }` → the firm and role an invite code is for, before signing up |
| POST | `/auth/login` | Log in → user, access token, refresh token; or `{ challenge }` when a code is needed (unconfirmed email, 2FA) |
| POST | `/auth/challenge/verify` | `{ challengeId, code }` → user and tokens, plus `firm` or `setupError` after a signup with a firm step (`/auth/web/challenge/verify` sets the web cookie instead) |
| POST | `/auth/challenge/resend` | `{ challengeId }` → a new code (once a minute, 3 resends) |
| POST | `/auth/password/forgot` | `{ email }` → `{ challenge }`, the same answer whether or not the account exists |
| POST | `/auth/password/reset` | `{ challengeId, code, password }` → new password; signs out every device |
| POST | `/auth/two-factor` | `{ enabled, password }` → turn your sign-in codes on or off (not allowed off for firm owners and admins) |
| POST | `/auth/refresh` | `{ refreshToken }` → a new token pair (each refresh token works once) |
| POST | `/auth/logout` | `{ refreshToken }` → revokes it |
| POST | `/auth/web/login`, `/auth/web/refresh`, `/auth/web/logout` | The same for the client web page: the refresh token is an httpOnly, SameSite=Strict cookie |
| GET | `/auth/me` | Current user, and whether sign-in codes are on or required |
| GET | `/firms/mine` | My firm and role, or null |
| POST | `/firms` | `{ name }` → create a firm; you're its owner (one firm per person) |
| GET | `/firms/:id/staff` | Owners and admins: staff with their projects, open invites, the firm's projects |
| POST | `/firms/:id/invites` | `{ role }` → a one-time 12-character code, valid 7 days (only the owner invites admins) |
| DELETE | `/firms/:id/invites/:inviteId` | Cancel an unused code |
| POST | `/firms/join` | `{ code }` → join the firm with the code's role |
| POST | `/firms/:id/projects/:projectId` | Move a project you manage (made outside the firm) into it; owners, admins and managers only, and there's no moving out |
| PATCH / DELETE | `/firms/:id/staff/:userId` | Change a role / remove someone (also from every firm project); anyone but the owner can remove themselves |
| GET | `/projects` | My projects (and all my firm's, for owners and admins), with my role, firm, entry count, last entry and newest photo |
| POST | `/projects` | Create a project (you become its manager); firm owners, admins and managers create it in their firm |
| GET | `/projects/:id` | Project with members |
| PATCH / DELETE | `/projects/:id` | Rename, set the site location `{ site: { latitude, longitude, radiusM } }` / delete (managers; 409 while clients follow it) |
| POST | `/projects/:id/members` | Add a manager or supervisor by email (managers). Clients are added with an invite instead |
| GET / POST | `/projects/:id/invites` | Clients invited but not joined yet / `{ name, email }` → emails the client a one-time code, valid 7 days (managers). 409 if that email already follows the project; 502 if the email couldn't be sent (nothing is saved) |
| DELETE | `/projects/:id/invites/:inviteId` | Cancel an unused invite (managers) |
| POST | `/client-invites/check` | `{ code }` → the project, builder and invited email, and whether that email has an account |
| POST | `/client-invites/accept`, `/client-invites/web/accept` | `{ code, password, name? }`: create the account (or check the existing one's password) and join as a read-only client; signs in (app tokens / web cookie) |
| POST | `/client-invites/redeem` | `{ code }`: a signed-in client adds another project; the code must be for their email |
| PATCH / DELETE | `/projects/:id/members/:userId` | Change role (managers) / remove (managers, or yourself to leave) |
| PUT | `/projects/:id/entries/:entryId` | Create or update an entry; send `baseVersion` when updating |
| DELETE | `/projects/:id/entries/:entryId` | Delete an entry (optional `?baseVersion=`). It stays visible to readers as deleted, with who deleted it |
| GET | `/projects/:id/entries/:entryId/history` | Earlier versions of an edited entry |
| GET / POST | `/projects/:id/stages` | The project's stages with entry counts and first/last site days / add a stage (managers) |
| PATCH / DELETE | `/projects/:id/stages/:stageId` | Rename or set `plannedDays` / remove a stage nothing was logged against (managers) |
| POST | `/projects/:id/stages/:stageId/move` | `{ direction: "up" \| "down" }` (managers) |
| POST | `/projects/:id/stages/:stageId/complete` | Sign off with `{ photoIds, note }`; photos must come from the stage's own entries (managers) |
| POST | `/projects/:id/stages/:stageId/reopen` | `{ reason }` (managers) |
| GET | `/projects/:id/stages/:stageId/events` | Every sign-off and reopening |
| POST | `/projects/:id/stages/:stageId/approve` | A client approves the current sign-off (clients; 409 if not signed off; repeating it is harmless) |
| GET / POST | `/projects/:id/queries` | Queries, open first, with replies / ask one `{ body, stageId?, entryId? }` (clients) |
| GET | `/projects/:id/queries/:queryId` | One query and its replies |
| POST | `/projects/:id/queries/:queryId/replies` | `{ body }`: anyone on the project; opens a resolved query again |
| POST | `/projects/:id/queries/:queryId/resolve` | Managers, or the person who asked |
| GET | `/projects/:id/changes?since=N` | Every entry changed after change number N, including deletions |
| PUT | `/entries/:entryId/photos/:photoId` | Upload a photo (raw JPEG, PNG or WebP body, max 8 MB). 422 if the exact image was uploaded before |
| GET | `/photos/:photoId` | Download a photo. Single photos can't be deleted; they go only with their entry |
| GET | `/projects/:id/report?from&to&tz` | PDF progress report for up to 31 days, times in the given time zone |
| PATCH | `/projects/:id/membership` | Your own settings for the project: `{ weeklyEmail }` |
| GET | `/projects/:id/weekly-email/preview?week=current\|last` | The weekly email as a client would get it (managers) |
| POST | `/jobs/weekly-email` | Sends last week's emails; `Authorization: Bearer <JOBS_SECRET>`. Started by GitHub Actions on Mondays |
| GET | `/email/photos/:photoId?exp&sig` | A photo in an email, through a signed link that expires after 60 days |
| GET / POST | `/email/unsubscribe?p&u&sig` | Asks / stops one project's weekly email (one-click unsubscribe sends the POST) |

**Roles:** managers edit the project, its members and any entry. Supervisors log entries and edit their own.

## Design decisions

**Tokens, not cookies.** Phones don't have a browser's cookie handling, so each request carries a 15-minute access token. A 30-day refresh token gets a new pair. Refresh tokens are random (not JWTs) and stored only as a SHA-256 hash, so the server can revoke them and a leaked database doesn't contain usable tokens.

**Refresh tokens rotate and detect theft.** Each refresh token works once. If a used one comes back more than 30 seconds later, someone copied it, so every session of that user is revoked. Within 30 seconds it's just refused: a phone on a bad network often repeats a request whose response it never got, and that shouldn't log anyone out.

**The phone chooses ids.** Entries and photos get a UUID on the phone when they're created, possibly offline. Saving is `PUT` to that id, so a retry after a lost response can't create a duplicate. A retried create is treated as an edit of version 1.

**Conflicts are detected, never overwritten.** Each entry has a `version`. An update says which version it was based on (`baseVersion`). If someone else changed the entry since, the server answers 409 with its current copy, and the app decides what to do. A test fires five edits of the same version at once and checks exactly one wins.

**A change feed that can't skip changes.** Phones sync by asking for "everything after change N". A timestamp cursor can miss a change whose transaction started earlier but committed later. Instead, every change locks its project's row and takes the next number from a per-project counter, so numbers are handed out in commit order. A test fires 20 simultaneous saves and checks the numbers are exactly 1 to 20.

**Deletes are tombstones.** A deleted entry keeps its row with `deletedAt`, so other phones learn about the deletion from the change feed.

**Photos are checked by their bytes.** The `Content-Type` header is only the client's claim. The server reads the file's first bytes and accepts only real JPEG, PNG or WebP files of the claimed type.

**Photo storage behind an interface.** Routes only use a three-method storage interface: local disk in development and tests, a private Cloudflare R2 bucket in production (Render's disk is wiped on every deploy). Bytes are written before the database row, so a row never points at a missing file. The API refuses to start in production without R2 settings, so photos can't silently end up on the temporary disk. The bucket is private: photos go through the API, which checks project membership.

**Reports are built on the server.** The server already has every entry and photo, so the phone downloads one finished PDF instead of fetching every photo to build it. Periods are capped at 31 days and photos at 120 per report, so a report can't exhaust a small server's memory. Times are printed in the phone's time zone (the server runs in UTC). The layout keeps a day's heading with its first entry and a note with its first row of photos across page breaks.

**Requests time out.** A request on a weak or wrong network often hangs instead of failing. Every request gives up after 15 s (photos and reports: 60 s) and counts as "offline", so the app shows that and retries, instead of spinning forever.

**The app saves a refresh token, not a password.** On phones it's stored in the iOS Keychain / Android Keystore via expo-secure-store; the access token lives only in memory. When an access token is about to expire, the app refreshes it first. Simultaneous requests share one refresh, because each refresh token works only once and a second parallel refresh would fail.

**The phone's database is the source of truth for the screens.** Every screen reads from SQLite on the phone, never directly from the API, so the app behaves the same with or without signal. Saving writes to SQLite and an *outbox* table in one transaction, then returns immediately. A background sync sends the outbox, then pulls everyone else's changes through the change feed, starting from the last position it saw.

**Sync runs in a specific order, and retries are safe.** Changes go out oldest first, and an entry's photos wait until the entry itself is on the server. The outbox stores *what* changed, not a copy of the data, so five offline edits of one entry go out as a single request with the latest text. Because ids come from the phone, a request whose response was lost can simply be sent again: the server never creates a duplicate. And if a resent edit comes back as a "conflict" whose server copy is identical to ours, it was our own earlier attempt, so the app accepts it quietly.

**Two kinds of failure.** No connection, server errors (5xx) and rate limits stop the sync and keep everything queued; it retries after 5 s, then 10 s, 20 s… up to 5 minutes, and also when the connection returns, when the app comes back to the foreground, and every minute while it's open. A change the server refuses (for example, a supervisor editing someone else's entry) can't succeed by retrying, so it's taken out of the queue and the entry is marked for the user to retry or discard, without holding up other entries.

**Conflicts are the user's decision, and nothing is lost silently.** If someone else changed an entry you edited offline, the entry shows both versions: *keep mine* sends yours on top of theirs, *use theirs* drops yours. If someone *deleted* it while you were editing, you can keep your text as a new entry. Deletions made on another device otherwise win.

**Photos are kept until they've uploaded.** A picked photo is moved out of the image picker's cache (which the OS may clear) into the app's documents folder. Photos you took show from that file, even offline; photos from other people load from the server.

**One person's data per phone.** If someone else logs in on the same phone, the previous user's local data is wiped first. Logging out also wipes it, and warns first if anything hasn't reached the server yet.

**Photos are re-encoded as JPEG on the phone.** Besides shrinking them, this turns iPhone HEIC photos into JPEG, which the API accepts.

## Project structure

```
app/
  src/app/                 screens (Expo Router: one file per screen)
  src/auth.tsx             sign-in state, session restore on launch
  src/lib/api.ts           requests, token refresh
  src/lib/media.ts         camera/library, resizing, GPS
  src/lib/upload.ts        raw photo upload (upload.web.ts: browser version)
  src/lib/report.ts        download the PDF report and open the share sheet
  src/sync/db.ts           local database schema
  src/sync/store.ts        every local read and write the screens use
  src/sync/engine.ts       one sync: push the outbox, pull the change feed
  src/sync/sync-service.ts when to sync: triggers, retries with backoff, status
server/
  prisma/schema.prisma     data model
  src/app.ts               Express app (routes, security headers, rate limits)
  src/lib/sessions.ts      refresh token rotation and theft detection
  src/lib/access.ts        membership, roles, change counter
  src/lib/storage.ts       photo storage: local disk and Cloudflare R2
  src/lib/report.ts        PDF report layout
  src/routes/              auth, projects, entries, photos, report
  tests/                   API tests against a real database
  tests/sync/              the app's sync engine against the real API, with
                           simulated phones that go offline or lose responses
render.yaml                Render deploy (API)
app/eas.json               Android build profiles
DEPLOY.md                  deploy steps: R2, Neon, Render, EAS
DEMO.md                    demo video script
```
