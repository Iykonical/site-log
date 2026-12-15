import { createApp } from "./app.ts";
import { prisma } from "./db.ts";
import { env } from "./env.ts";

const server = createApp().listen(env.PORT, () => {
  console.log(`Site Log API listening on http://localhost:${env.PORT}`);
});

// Finish in-flight requests and close database connections on shutdown.
function shutdown() {
  server.close(() => {
    prisma.$disconnect().finally(() => process.exit(0));
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
