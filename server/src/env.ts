import { config } from "dotenv";
import { z } from "zod";

// Loads .env into process.env (variables already set win). Not under tests: they
// get only .env.test, so a setting in your development .env can't leak into them.
if (process.env.NODE_ENV !== "test") config({ quiet: true });

export const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(4010),
    DATABASE_URL: z.string().min(1),
    JWT_SECRET: z.string().min(32, "must be at least 32 characters"),
    // Where uploaded photos are kept by the local disk storage (development and tests).
    UPLOAD_DIR: z.string().min(1).default("./uploads"),
    // Cloudflare R2 bucket for photos. Set all four to use it; required in production,
    // because Render's disk is wiped on every deploy.
    R2_ACCOUNT_ID: z.string().min(1).optional(),
    R2_ACCESS_KEY_ID: z.string().min(1).optional(),
    R2_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    R2_BUCKET: z.string().min(1).optional(),
    // Browser origins allowed to call the API, comma-separated. Only needed for the
    // Expo web build during development; phones aren't browsers and need no CORS.
    CORS_ORIGINS: z
      .string()
      .default("")
      .transform((v) => v.split(",").map((o) => o.trim()).filter(Boolean)),
    // Where this API is reached from outside, for links and images in emails.
    PUBLIC_URL: z
      .url()
      .default("http://localhost:4010")
      .transform((v) => v.replace(/\/$/, "")),
    // Weekly emails go through Resend when both are set. EMAIL_FROM must be on a domain
    // verified in Resend, e.g. "Site Log <updates@example.com>".
    RESEND_API_KEY: z.string().min(1).optional(),
    EMAIL_FROM: z.string().min(3).optional(),
    // Or, with no domain yet, through a Gmail account (Gmail API; see DEPLOY.md). Then
    // EMAIL_FROM is that account, e.g. "Site Log <sitelog.updates@gmail.com>".
    GMAIL_CLIENT_ID: z.string().min(1).optional(),
    GMAIL_CLIENT_SECRET: z.string().min(1).optional(),
    GMAIL_REFRESH_TOKEN: z.string().min(1).optional(),
    // Where plan requests from the app go. Unset: the address in EMAIL_FROM.
    SALES_EMAIL: z.string().trim().pipe(z.email()).optional(),
    // Development: write emails as HTML files here instead of sending them.
    EMAIL_PREVIEW_DIR: z.string().min(1).optional(),
    // Shared with the scheduler (GitHub Actions) that starts the Monday email job.
    JOBS_SECRET: z.string().min(32, "must be at least 32 characters").optional(),
  })
  .superRefine((env, ctx) => {
    const sends = Boolean(env.RESEND_API_KEY || env.GMAIL_REFRESH_TOKEN);
    if (sends && env.NODE_ENV === "production" && env.PUBLIC_URL.includes("localhost")) {
      ctx.addIssue({ code: "custom", path: ["PUBLIC_URL"], message: "must be the API's public address when emails are sent" });
    }
    if (sends && !env.EMAIL_FROM) {
      ctx.addIssue({ code: "custom", path: ["EMAIL_FROM"], message: "required when sending email" });
    }
    if (Boolean(env.GMAIL_CLIENT_ID) !== Boolean(env.GMAIL_REFRESH_TOKEN)) {
      const missing = env.GMAIL_CLIENT_ID ? "GMAIL_REFRESH_TOKEN" : "GMAIL_CLIENT_ID";
      ctx.addIssue({ code: "custom", path: [missing], message: "Gmail sending needs both GMAIL_CLIENT_ID and GMAIL_REFRESH_TOKEN" });
    }
    const r2 = [env.R2_ACCOUNT_ID, env.R2_ACCESS_KEY_ID, env.R2_SECRET_ACCESS_KEY, env.R2_BUCKET];
    const set = r2.filter(Boolean).length;
    if (set > 0 && set < 4) {
      ctx.addIssue({ code: "custom", path: ["R2_BUCKET"], message: "set all four R2_* variables, or none" });
    }
    if (env.NODE_ENV === "production" && set === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["R2_BUCKET"],
        message: "photo storage must be R2 in production (the server's disk is wiped on deploy)",
      });
    }
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const problems = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
  console.error(`Invalid environment variables:\n${problems.join("\n")}`);
  process.exit(1);
}

export const env = parsed.data;
