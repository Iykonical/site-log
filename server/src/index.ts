import { createApp } from "./app.ts";
import { prisma } from "./db.ts";
import { env } from "./env.ts";

// 0.0.0.0: every IPv4 interface. Render requires it (it doesn't support IPv6, and
// Node's default is IPv6 "::"); the phone on your Wi-Fi reaches it the same way.
const server = createApp().listen(env.PORT, "0.0.0.0", () => {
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
