import { config } from "dotenv";
import { z } from "zod";

// Loads .env into process.env (variables already set win). Not under tests: they
// get only .env.test, so a setting in your development .env can't leak into them.
if (process.env.NODE_ENV !== "test") config({ quiet: true });

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4010),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, "must be at least 32 characters"),
  // Where uploaded photos are kept by the local disk storage.
  UPLOAD_DIR: z.string().min(1).default("./uploads"),
  // Browser origins allowed to call the API, comma-separated. Only needed for the
  // Expo web build during development; phones aren't browsers and need no CORS.
  CORS_ORIGINS: z
    .string()
    .default("")
    .transform((v) => v.split(",").map((o) => o.trim()).filter(Boolean)),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const problems = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
  console.error(`Invalid environment variables:\n${problems.join("\n")}`);
  process.exit(1);
}

export const env = parsed.data;
