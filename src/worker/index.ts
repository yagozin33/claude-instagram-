import "dotenv/config";
import { closeDb, getDb } from "@/db";
import { logger } from "@/lib/logger";
import { startDiscoveryWorker } from "@/server/discovery/worker";

/** Processo dedicado do worker de descoberta (Railway: `npm run worker`). */
const stop = startDiscoveryWorker(getDb());

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    logger.info({ sig }, "shutting down worker");
    stop();
    await closeDb();
    process.exit(0);
  });
}
