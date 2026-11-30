import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "@/db";
import { aiAnalyses, contactEvents, influencers, outreachMessages, statusHistory } from "@/db/schema";
import {
  getActivitySeries,
  getDistributions,
  getFunnel,
  getKpis,
  getRecentActivity,
  getStylePerformance,
} from "@/server/analytics/dashboard";
import { resolvePeriod } from "@/server/analytics/period";
import { upsertInfluencer } from "@/server/influencers/repository";
import { db, truncateAll } from "./helpers";

beforeEach(truncateAll);
afterAll(closeDb);

const opts = { includeDemo: false, timezone: "America/Sao_Paulo" };
const NOW = new Date("2026-11-30T15:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

async function make(username: string, discoveredDaysAgo: number, extra: Partial<typeof influencers.$inferInsert> = {}) {
  const { influencer } = await upsertInfluencer(db(), { username, source: extra.isDemo ? "demo" : "manual" });
  await db().update(influencers).set({ discoveredAt: daysAgo(discoveredDaysAgo), ...extra }).where(eq(influencers.id, influencer.id));
  await db().update(statusHistory).set({ createdAt: daysAgo(discoveredDaysAgo) }).where(eq(statusHistory.influencerId, influencer.id));
  return influencer.id;
}

async function analyze(id: string, at: Date, score: number, category: "high" | "medium" | "low") {
  await db().insert(aiAnalyses).values({ influencerId: id, score, category, explanation: "x", model: "test", promptVersion: "t", createdAt: at });
  await db().update(influencers).set({ potentialScore: score, potentialCategory: category, lastAnalyzedAt: at }).where(eq(influencers.id, id));
}

async function moveTo(id: string, status: typeof influencers.$inferSelect.status, at: Date) {
  await db().insert(statusHistory).values({ influencerId: id, toStatus: status, createdAt: at });
  await db().update(influencers).set({ status }).where(eq(influencers.id, id));
}

async function messages(id: string, at: Date, selected: "professional" | "casual" | "strategic") {
  const batch = randomUUID();
  const rows = await db()
    .insert(outreachMessages)
    .values(
      (["professional", "casual", "strategic"] as const).map((style) => ({
        influencerId: id, generationBatchId: batch, style, language: "pt" as const, originalText: style,
        isSelected: style === selected, model: "test", promptVersion: "t", createdAt: at,
      })),
    )
    .returning();
  return rows.find((r) => r.isSelected)!.id;
}

async function scenario() {
  // A: jornada completa → parceria (estilo estratégico)
  const a = await make("ana", 20);
  await analyze(a, daysAgo(19), 85, "high");
  await moveTo(a, "approved", daysAgo(18));
  const ma = await messages(a, daysAgo(18), "strategic");
  await db().insert(contactEvents).values({ influencerId: a, messageId: ma, type: "message_sent", occurredAt: daysAgo(17) });
  await db().insert(contactEvents).values({ influencerId: a, type: "reply_received", occurredAt: daysAgo(16) });
  await moveTo(a, "replied", daysAgo(16));
  await moveTo(a, "interested", daysAgo(15));
  await moveTo(a, "partnership_closed", daysAgo(10));

  // B: contatado, sem resposta (estilo profissional)
  const b = await make("bia", 12);
  await analyze(b, daysAgo(11), 60, "medium");
  await moveTo(b, "approved", daysAgo(11));
  const mb = await messages(b, daysAgo(11), "professional");
  await db().insert(contactEvents).values({ influencerId: b, messageId: mb, type: "message_sent", occurredAt: daysAgo(10) });
  await moveTo(b, "contacted", daysAgo(10));

  // C: contatado só por status (sem evento) e marcado "não interessado" → conta como resposta
  const c = await make("carla", 8);
  await moveTo(c, "contacted", daysAgo(7));
  await moveTo(c, "not_interested", daysAgo(5));

  // D: antigo (fora dos 30 dias), analisado baixo
  const d = await make("duda", 60, { primaryNiche: "fitness", country: "MX" });
  await analyze(d, daysAgo(59), 20, "low");

  // E: demo — nunca deve aparecer sem includeDemo
  const e = await make("demo_eva", 3, { isDemo: true });
  await analyze(e, daysAgo(2), 99, "high");
  await moveTo(e, "partnership_closed", daysAgo(1));
  return { a, b, c, d, e };
}

describe("KPIs do painel", () => {
  it("calcula os indicadores do período sem incluir demo", async () => {
    await scenario();
    const p = resolvePeriod("30d", NOW);
    const k = await getKpis(db(), p.from, p.to, opts);
    expect(k).toEqual({
      discovered: 3,
      analyzed: 2,
      highPotential: 1,
      approved: 3, // ana, bia (approved) e carla (contacted ≥ aprovado)
      messagesGenerated: 6,
      contacted: 3,
      replied: 2, // ana (evento) e carla (não interessado)
      responseRate: 66.7,
      partnerships: 1,
    });
  });

  it("período anterior e 'tudo'", async () => {
    await scenario();
    const p = resolvePeriod("30d", NOW);
    const prev = await getKpis(db(), p.prevFrom, p.from!, opts);
    expect(prev.discovered).toBe(1);
    expect(prev.responseRate).toBeNull(); // nenhum contato → sem taxa (não 0%)
    const all = await getKpis(db(), null, NOW, opts);
    expect(all.discovered).toBe(4);
  });

  it("inclui demo apenas quando solicitado", async () => {
    await scenario();
    const k = await getKpis(db(), null, NOW, { ...opts, includeDemo: true });
    expect(k.discovered).toBe(5);
    expect(k.partnerships).toBe(2);
  });
});

describe("funil", () => {
  it("conta quantos da coorte chegaram a cada etapa", async () => {
    await scenario();
    const p = resolvePeriod("30d", NOW);
    const f = Object.fromEntries((await getFunnel(db(), p.from, p.to, opts)).map((s) => [s.key, s.count]));
    expect(f).toEqual({ discovered: 3, analyzed: 2, approved: 3, messaged: 3, contacted: 3, replied: 2, interested: 1, closed: 1 });
  });
});

describe("desempenho por estilo de mensagem", () => {
  it("separa geradas, escolhidas, enviadas e respondidas por estilo", async () => {
    await scenario();
    const s = Object.fromEntries((await getStylePerformance(db(), null, NOW, opts)).map((r) => [r.style, r]));
    expect(s.strategic).toMatchObject({ generated: 2, selected: 1, sent: 1, replied: 1, responseRate: 100 });
    expect(s.professional).toMatchObject({ generated: 2, selected: 1, sent: 1, replied: 0, responseRate: 0 });
    expect(s.casual).toMatchObject({ generated: 2, selected: 0, sent: 0, replied: 0, responseRate: null });
  });
});

describe("série de atividade", () => {
  it("gera um ponto por dia, com zeros onde não houve atividade", async () => {
    await scenario();
    const p = resolvePeriod("30d", NOW);
    const series = await getActivitySeries(db(), p, opts);
    expect(series.length).toBe(31);
    const total = series.reduce((acc, s) => ({ d: acc.d + s.discovered, c: acc.c + s.contacted, r: acc.r + s.replied }), { d: 0, c: 0, r: 0 });
    expect(total).toEqual({ d: 3, c: 3, r: 2 });
    expect(series.at(-1)!.bucket).toBe("2026-11-30");
  });
  it("agrupa por semana e mês", async () => {
    await scenario();
    expect((await getActivitySeries(db(), resolvePeriod("90d", NOW), opts)).length).toBeGreaterThanOrEqual(13);
    const months = await getActivitySeries(db(), resolvePeriod("all", NOW), opts);
    expect(months.map((m) => m.bucket)).toEqual(["2026-10-01", "2026-11-01"]);
  });
});

describe("distribuições e atividade recente", () => {
  it("retrata a base atual", async () => {
    await scenario();
    const d = await getDistributions(db(), opts);
    expect(d.niches).toContainEqual({ key: "fitness", count: 1 });
    expect(d.niches).toContainEqual({ key: "unclassified", count: 3 });
    expect(d.scores).toContainEqual({ key: "8", count: 1 });
    expect(d.countries[0]).toEqual({ key: "unknown", count: 3 });
  });
  it("lista eventos mais recentes primeiro, sem demo", async () => {
    await scenario();
    const feed = await getRecentActivity(db(), opts, 50);
    expect(feed.every((f) => !f.isDemo)).toBe(true);
    expect(feed[0].at.getTime()).toBeGreaterThanOrEqual(feed[1].at.getTime());
    expect(feed.some((f) => f.kind === "contact" && f.detail === "reply_received")).toBe(true);
  });
});
