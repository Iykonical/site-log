import { config } from "dotenv";
import { defineConfig } from "vitest/config";

// Tests always use .env.test (a separate database), never your dev .env.
const testEnv = config({ path: ".env.test", quiet: true }).parsed ?? {};

export default defineConfig({
  test: {
    env: testEnv,
    globalSetup: "./tests/global-setup.ts",
    // All test files share one database, so run them one at a time.
    fileParallelism: false,
  },
});
