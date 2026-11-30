import type { Database } from "@/db";
import { childLogger } from "@/lib/logger";
import { makeMetaEngineDeps } from "./deps";
import { runWorkerTick } from "./engine";

const log = childLogger("discovery.worker");
const IDLE_MS = 5000;
const BUSY_MS = 100;

/**
 * Loop do worker. Cada tique executa um passo curto e salva o progresso,
 * então parar o processo a qualquer momento é seguro.
 */
export function startDiscoveryWorker(db: Database) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const loop = async () => {
    if (stopped) return;
    let delay = IDLE_MS;
    try {
      const r = await runWorkerTick(db, () => makeMetaEngineDeps(db));
      if (r) {
        log.info({ sessionId: r.sessionId, action: r.action, detail: r.detail }, "step");
        delay = r.action === "idle" ? IDLE_MS : BUSY_MS;
      }
    } catch (err) {
      log.error({ err }, "worker tick failed");
    }
    if (!stopped) timer = setTimeout(loop, delay);
  };
  log.info("discovery worker started");
  timer = setTimeout(loop, 0);
  return () => {
    stopped = true;
    clearTimeout(timer);
    log.info("discovery worker stopped");
  };
}
