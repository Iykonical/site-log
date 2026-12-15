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
  })
  .superRefine((env, ctx) => {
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
