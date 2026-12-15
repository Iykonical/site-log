import { execSync } from "node:child_process";
import { config } from "dotenv";

// Runs once before the whole suite: brings the test database schema up to date.
export default function setup() {
  const testEnv = config({ path: ".env.test", quiet: true }).parsed ?? {};
  if (!testEnv.DATABASE_URL?.includes("test")) {
    throw new Error("Refusing to run: .env.test DATABASE_URL must point at a test database");
  }
  execSync("npx prisma migrate deploy", {
    stdio: "ignore",
    env: { ...process.env, ...testEnv },
  });
}
