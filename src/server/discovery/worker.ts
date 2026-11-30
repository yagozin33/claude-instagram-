import type { Database } from "@/db";
import { childLogger } from "@/lib/logger";
import { aiConfigured, getAnalyzer, processAnalysisQueue } from "@/server/ai/service";
import { makeMetaEngineDeps } from "./deps";
import { runWorkerTick } from "./engine";

const log = childLogger("discovery.worker");
const IDLE_MS = 5000;
const BUSY_MS = 100;

/**
 * Loop do worker (descoberta por hashtag + fila de análise com IA). Cada tique executa um passo curto e salva o progresso,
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
      // Fila de análise com IA (só com a chave configurada).
      if (aiConfigured()) {
        const a = await processAnalysisQueue(db, getAnalyzer());
        if (a) {
          log.info({ influencerId: a.id, status: a.status }, "analysis step");
          delay = BUSY_MS;
        }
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
