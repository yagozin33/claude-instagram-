import type { Database } from "@/db";
import { childLogger } from "@/lib/logger";
import { aiConfigured, getAnalyzer, processAnalysisQueue } from "@/server/ai/service";
import { runCampaignTick } from "@/server/campaigns/orchestrator";
import { processActivityQueue } from "@/server/activity/service";
import { saveProviderProfile } from "@/server/influencers/service";
import { makeMetaEngineDeps } from "./deps";
import { getEmailSender } from "@/server/email/sender";
import { processEmailRobot } from "@/server/email/robot";
import { getPersonalizer } from "@/server/messages/generate";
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
  /** Pausa da fila de atividade após limite da Meta (evita insistir e ser bloqueado). */
  let activityBackoffUntil = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const loop = async () => {
    if (stopped) return;
    let delay = IDLE_MS;
    try {
      // Prospecções iniciadas pelo usuário (orquestram sessões e qualificação).
      const c = await runCampaignTick(db, { aiConfigured: aiConfigured() });
      if (c) {
        log.info({ campaignId: c.campaignId, action: c.action, qualified: c.qualified, linked: c.linked }, "campaign step");
        delay = BUSY_MS;
      }
      const r = await runWorkerTick(db, () => makeMetaEngineDeps(db));
      if (r) {
        log.info({ sessionId: r.sessionId, action: r.action, detail: r.detail }, "step");
        if (r.action !== "idle") delay = BUSY_MS;
      }
      // Fila de atualização de atividade (Business Discovery; sem custo de IA).
      if (Date.now() >= activityBackoffUntil) {
        const deps = await makeMetaEngineDeps(db);
        if (deps) {
          const act = await processActivityQueue(db, deps.profiles, (_u, p) => saveProviderProfile(db, p, { source: "meta_business_discovery" }));
          if (act) {
            log.info({ influencerId: act.id, status: act.status }, "activity step");
            if (act.status === "rate_limited") activityBackoffUntil = Date.now() + 60 * 60_000;
            else delay = BUSY_MS;
          }
        }
      }
      // Fila de análise com IA (só com a chave configurada).
      if (aiConfigured()) {
        const a = await processAnalysisQueue(db, getAnalyzer());
        if (a) {
          log.info({ influencerId: a.id, status: a.status }, "analysis step");
          delay = BUSY_MS;
        }
      }
      // Robô de e-mail (só com a chave geral ligada, SMTP configurado e dentro dos limites).
      const e = await processEmailRobot(db, getEmailSender(), getPersonalizer());
      if ("influencerId" in e) log.info({ influencerId: e.influencerId, status: e.status }, "email robot step");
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
