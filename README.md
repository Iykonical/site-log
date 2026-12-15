# Site Log

An offline-first app for logging daily progress on construction sites. Supervisors record notes, photos and GPS location on their phones, even with no signal; entries sync to the server when the phone reconnects, and managers see every site's progress.

**Status:** Milestone 1 of 4 complete (the API).

| Milestone | Scope | Status |
|---|---|---|
| 1. API | Token auth for phones, projects and roles, offline-safe entries, change feed, photo upload | Done |
| 2. The app | React Native (Expo): login, projects, entry form with camera and location | Next |
| 3. Offline sync | Local database on the phone, upload queue, retries, conflict handling | Planned |
| 4. Ship it | Deploy, cloud photo storage, PDF progress report, Android build, demo video | Planned |

## Tech stack

- **API:** Node.js, Express 5, TypeScript, Zod validation
- **Database:** PostgreSQL with Prisma ORM 7
- **Auth:** bcrypt, short-lived JWT access tokens, rotating refresh tokens stored hashed
- **Tests:** Vitest + Supertest against a real test database, including concurrency tests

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

## API

All routes are under `/api`. Except signup, login, refresh and logout, requests need `Authorization: Bearer <accessToken>`. Errors are `{ "error": "message" }`.

| Method | Path | What it does |
|---|---|---|
| POST | `/auth/signup` | Create account → user, access token, refresh token |
| POST | `/auth/login` | Log in → same as signup |
| POST | `/auth/refresh` | `{ refreshToken }` → a new token pair (each refresh token works once) |
| POST | `/auth/logout` | `{ refreshToken }` → revokes it |
| GET | `/auth/me` | Current user |
| GET | `/projects` | My projects, with my role and entry count |
| POST | `/projects` | Create a project (you become its manager) |
| GET | `/projects/:id` | Project with members |
| PATCH / DELETE | `/projects/:id` | Rename / delete (managers) |
| POST | `/projects/:id/members` | Add someone by email (managers) |
| PATCH / DELETE | `/projects/:id/members/:userId` | Change role (managers) / remove (managers, or yourself to leave) |
| PUT | `/projects/:id/entries/:entryId` | Create or update an entry; send `baseVersion` when updating |
| DELETE | `/projects/:id/entries/:entryId` | Delete an entry (optional `?baseVersion=`) |
| GET | `/projects/:id/changes?since=N` | Every entry changed after change number N, including deletions |
| PUT | `/entries/:entryId/photos/:photoId` | Upload a photo (raw JPEG, PNG or WebP body, max 8 MB) |
| GET / DELETE | `/photos/:photoId` | Download / delete a photo |

**Roles:** managers edit the project, its members and any entry. Supervisors log entries and edit their own.

## Design decisions

**Tokens, not cookies.** Phones don't have a browser's cookie handling, so each request carries a 15-minute access token. A 30-day refresh token gets a new pair. Refresh tokens are random (not JWTs) and stored only as a SHA-256 hash, so the server can revoke them and a leaked database doesn't contain usable tokens.

**Refresh tokens rotate and detect theft.** Each refresh token works once. If a used one comes back more than 30 seconds later, someone copied it, so every session of that user is revoked. Within 30 seconds it's just refused: a phone on a bad network often repeats a request whose response it never got, and that shouldn't log anyone out.

**The phone chooses ids.** Entries and photos get a UUID on the phone when they're created, possibly offline. Saving is `PUT` to that id, so a retry after a lost response can't create a duplicate. A retried create is treated as an edit of version 1.

**Conflicts are detected, never overwritten.** Each entry has a `version`. An update says which version it was based on (`baseVersion`). If someone else changed the entry since, the server answers 409 with its current copy, and the app decides what to do. A test fires five edits of the same version at once and checks exactly one wins.

**A change feed that can't skip changes.** Phones sync by asking for "everything after change N". A timestamp cursor can miss a change whose transaction started earlier but committed later. Instead, every change locks its project's row and takes the next number from a per-project counter, so numbers are handed out in commit order. A test fires 20 simultaneous saves and checks the numbers are exactly 1 to 20.

**Deletes are tombstones.** A deleted entry keeps its row with `deletedAt`, so other phones learn about the deletion from the change feed.

**Photos are checked by their bytes.** The `Content-Type` header is only the client's claim. The server reads the file's first bytes and accepts only real JPEG, PNG or WebP files of the claimed type.

**Photo storage behind an interface.** Photos are on local disk for development. Routes only use a small storage interface, so production can use a cloud bucket (Milestone 4) without changing routes. Bytes are written before the database row, so a row never points at a missing file.

## Project structure

```
server/
  prisma/schema.prisma     data model
  src/app.ts               Express app (routes, security headers, rate limits)
  src/lib/sessions.ts      refresh token rotation and theft detection
  src/lib/access.ts        membership, roles, change counter
  src/lib/storage.ts       photo storage interface + local disk version
  src/routes/              auth, projects, entries, photos
  tests/                   API tests against a real database
```
