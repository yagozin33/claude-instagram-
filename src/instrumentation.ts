/**
 * Com DISCOVERY_WORKER=inline, o worker roda dentro do próprio servidor Next.js
 * (útil localmente ou num único servidor no Railway). Na Vercel, use o worker
 * dedicado (`npm run worker`) — funções serverless não mantêm processos vivos.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./instrumentation-node");
  }
}
