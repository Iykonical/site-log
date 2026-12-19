import cors from "cors";
import express from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { fileURLToPath } from "node:url";
import { env } from "./env.ts";
import { HttpError } from "./lib/http-error.ts";
import { errorHandler } from "./middleware/error-handler.ts";
import { authRouter } from "./routes/auth.ts";
import { entriesRouter } from "./routes/entries.ts";
import { feedbackRouter } from "./routes/feedback.ts";
import { invitesRouter } from "./routes/invites.ts";
import { reportRouter } from "./routes/report.ts";
import { stagesRouter } from "./routes/stages.ts";
import { privacyRouter } from "./routes/privacy.ts";
import { emailRouter, jobsRouter, projectEmailRouter } from "./routes/email.ts";
import { photosRouter } from "./routes/photos.ts";
import { projectsRouter } from "./routes/projects.ts";
import { planRouter } from "./routes/plan.ts";
import { accountRouter } from "./routes/account.ts";
import { firmsRouter } from "./routes/firms.ts";
import { materialsRouter } from "./routes/materials.ts";
import { snagsRouter } from "./routes/snags.ts";
import { pushRouter } from "./routes/push.ts";

const PORTAL_DIR = fileURLToPath(new URL("../public/portal", import.meta.url));
// The office web app: the phone app's web build (npm run build:web in app/), for owners,
// admins and managers at a desk. Logging is phone-only, so it never needs a camera.
const WEB_APP_DIR = fileURLToPath(new URL("../public/app", import.meta.url));

type AppOptions = {
  // Limit auth attempts per IP. Off in most tests, which sign up many users from one IP.
  rateLimit?: boolean;
};

// Builds the Express app without starting a server, so tests can use it directly.
export function createApp({ rateLimit: limitAuth = env.NODE_ENV !== "test" }: AppOptions = {}) {
  const app = express();

  // Behind a hosting proxy, req.ip must come from X-Forwarded-For so each phone is
  // rate-limited separately. UNVERIFIED for the eventual host: 1 hop is typical.
  if (env.NODE_ENV === "production") app.set("trust proxy", 1);

  app.use(helmet());
  // Off unless CORS_ORIGINS is set: the client is a native app, which isn't subject to CORS.
  // credentials: a web app running on its own dev server keeps its sign-in in a cookie.
  if (env.CORS_ORIGINS.length > 0) app.use(cors({ origin: env.CORS_ORIGINS, credentials: true }));
  app.use(express.json({ limit: "100kb" }));

  if (limitAuth) {
    const limiter = (windowMinutes: number, limit: number, message: string, skipSuccessfulRequests = false) =>
      rateLimit({
        windowMs: windowMinutes * 60 * 1000,
        limit,
        skipSuccessfulRequests,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        message: { error: message },
      });
    app.use("/api/auth/login", limiter(15, 10, "Too many login attempts. Try again in 15 minutes.", true));
    app.use("/api/auth/web/login", limiter(15, 10, "Too many login attempts. Try again in 15 minutes.", true));
    app.use("/api/auth/web/refresh", limiter(15, 60, "Too many refresh attempts. Try again later."));
    // Covers looking up invite tokens too, so they can't be guessed at speed (they're 256-bit anyway).
    // Invite codes are guessed here if anywhere: about 59 bits each, and few tries allowed.
    app.use("/api/client-invites", limiter(15, 20, "Too many attempts. Try again in 15 minutes."));
    app.use("/api/auth/signup", limiter(60, 5, "Too many accounts created from this network. Try again later."));
    app.use("/api/auth/refresh", limiter(15, 60, "Too many refresh attempts. Try again later."));
    // Codes are 6 digits: each challenge allows 5 guesses, and these cap the guessing per network.
    app.use("/api/auth/challenge", limiter(15, 30, "Too many attempts. Try again in 15 minutes."));
    app.use("/api/auth/web/challenge", limiter(15, 30, "Too many attempts. Try again in 15 minutes."));
    app.use("/api/auth/password", limiter(15, 10, "Too many attempts. Try again in 15 minutes."));
    app.use("/api/firms/join", limiter(15, 10, "Too many attempts. Try again in 15 minutes."));
    app.use("/api/auth/firm-code", limiter(15, 10, "Too many attempts. Try again in 15 minutes."));
  }

  // API answers are private and change often: no phone, browser or proxy should keep or
  // reuse one. Routes that are safe to cache (photos) set their own header after this.
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });
  app.use("/api/auth", authRouter);
  app.use("/api/client-invites", invitesRouter);
  app.use("/api/firms", firmsRouter);
  app.use("/api/plan", planRouter);
  app.use("/api/account", accountRouter);
  app.use("/api/push", pushRouter);
  app.use("/api/projects", projectsRouter);
  app.use("/api/projects/:projectId", entriesRouter);
  app.use("/api/projects/:projectId", reportRouter);
  app.use("/api/projects/:projectId", stagesRouter);
  app.use("/api/projects/:projectId", feedbackRouter);
  app.use("/api/projects/:projectId", materialsRouter);
  app.use("/api/projects/:projectId", snagsRouter);
  app.use("/api/projects/:projectId", projectEmailRouter);
  app.use("/api/email", emailRouter);
  app.use("/api/jobs", jobsRouter);
  app.use("/api", photosRouter);

  // The client web page: plain HTML, CSS and JS from public/portal, same origin as the API.
  // Photos are fetched with the access token and shown as blob: URLs, hence img-src blob:.
  app.use(
    "/portal",
    helmet.contentSecurityPolicy({
      directives: { "img-src": ["'self'", "blob:"], "frame-ancestors": ["'none'"] },
    }),
    express.static(PORTAL_DIR, { index: "index.html", maxAge: "5m" }),
  );

  // The office web app. Its local database (SQLite compiled to WebAssembly, in a worker)
  // needs cross-origin isolation for SharedArrayBuffer, and wasm compiled in the page.
  const webApp = [
    helmet.contentSecurityPolicy({
      directives: {
        "script-src": ["'self'", "'wasm-unsafe-eval'"],
        "worker-src": ["'self'", "blob:"],
        "img-src": ["'self'", "blob:", "data:"],
        "frame-ancestors": ["'none'"],
      },
    }),
    (_req: express.Request, res: express.Response, next: express.NextFunction) => {
      res.set("Cross-Origin-Embedder-Policy", "credentialless");
      res.set("Cross-Origin-Opener-Policy", "same-origin");
      next();
    },
  ];
  // Bundles have content hashes in their names, so they can be kept; index.html can't.
  app.use("/app", ...webApp, express.static(WEB_APP_DIR, { index: false, redirect: false, maxAge: "7d", immutable: true }));
  // Every other /app address is a screen of the app: it routes in the browser.
  app.get(["/app", "/app/{*rest}"], ...webApp, (_req, res, next) => {
    res.set("Cache-Control", "no-cache");
    res.sendFile("index.html", { root: WEB_APP_DIR }, (err) => (err ? next(new HttpError(404, "Not found")) : undefined));
  });

  app.use(privacyRouter);

  app.use(() => {
    throw new HttpError(404, "Not found");
  });
  app.use(errorHandler);

  return app;
}
