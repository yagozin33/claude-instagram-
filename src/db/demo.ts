import "dotenv/config";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { closeDb, getDb } from "@/db";
import { aiAnalyses, contactEvents, influencers, outreachMessages, statusHistory } from "@/db/schema";
import type { Niche } from "@/lib/domain/labels";
import { upsertInfluencer } from "@/server/influencers/repository";

/**
 * DADOS DE DEMONSTRAÇÃO — apenas para visualizar o painel antes de existirem dados reais.
 * Todos os perfis têm username "demo_*", source = 'demo' e is_demo = true.
 * O painel os oculta por padrão. Remova com `npm run demo:clear`.
 *
 *   npm run demo:seed     cria ~80 perfis de demonstração
 *   npm run demo:clear    remove todos (cascata em análises, mensagens e eventos)
 */

let seed = 42;
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);
const pick = <T,>(arr: readonly T[]) => arr[Math.floor(rand() * arr.length)];
const DAY = 86_400_000;

const NICHES: Niche[] = ["lifestyle", "lifestyle", "fashion", "fashion", "beauty", "beauty", "entertainment", "general_creator", "fitness", "travel", "food"];
const PLACES = [["MX", "Ciudad de México"], ["MX", "Guadalajara"], ["BR", "São Paulo"], ["BR", "Rio de Janeiro"], ["AR", "Buenos Aires"], ["CO", "Bogotá"], ["ES", "Madrid"], ["US", "Miami"]] as const;

export async function seedDemo(count = 80) {
  const db = getDb();
  const now = Date.now();
  for (let i = 0; i < count; i++) {
    const niche = pick(NICHES);
    const [country, city] = pick(PLACES);
    const followers = Math.round(5000 + rand() ** 2 * 600_000);
    const er = Math.round((0.8 + rand() * 6) * 100) / 100;
    const { influencer } = await upsertInfluencer(db, {
      username: `demo_${niche}_${i}`,
      fullName: `Perfil Demo ${i + 1}`,
      followersCount: followers,
      source: "demo",
      isDemo: true,
    });
    const discoveredAt = new Date(now - Math.floor(rand() * 120) * DAY - Math.floor(rand() * DAY));
    const lang: "pt" | "es" | "en" = country === "BR" ? "pt" : country === "US" ? "en" : "es";
    await db
      .update(influencers)
      .set({
        discoveredAt,
        primaryNiche: niche,
        niches: [niche],
        country,
        city,
        locationSource: "manual",
        language: lang,
        engagementRate: er,
        avgLikes: Math.round((followers * er) / 100),
        avgComments: Math.round((followers * er) / 3000),
      })
      .where(eq(influencers.id, influencer.id));
    await db.update(statusHistory).set({ createdAt: discoveredAt }).where(eq(statusHistory.influencerId, influencer.id));

    let t = discoveredAt.getTime();
    let current: typeof influencers.$inferSelect.status = "new_profile";
    /** Avança o relógio; retorna null se a próxima etapa cairia no futuro (a jornada para aí). */
    const step = () => {
      t += (0.5 + rand() * 4) * DAY;
      return t < now ? new Date(t) : null;
    };
    const move = async (to: typeof influencers.$inferSelect.status, at: Date) => {
      await db.insert(statusHistory).values({ influencerId: influencer.id, fromStatus: current, toStatus: to, createdAt: at, reason: "demo" });
      await db.update(influencers).set({ status: to }).where(eq(influencers.id, influencer.id));
      current = to;
    };

    if (rand() < 0.15) continue; // nunca analisado
    const analyzedAt = step();
    if (!analyzedAt) continue;
    const score = Math.max(5, Math.min(98, Math.round((niche === "fitness" ? 35 : 55) + (rand() - 0.4) * 60)));
    const category = score >= 70 ? "high" : score >= 40 ? "medium" : "low";
    await db.insert(aiAnalyses).values({
      influencerId: influencer.id, score, category, explanation: "Análise de demonstração.", model: "demo-seed", promptVersion: "demo", createdAt: analyzedAt,
    });
    await db.update(influencers).set({ potentialScore: score, potentialCategory: category, lastAnalyzedAt: analyzedAt, priorityScore: score }).where(eq(influencers.id, influencer.id));
    if (score < 45 || rand() < 0.2) continue;

    const approvedAt = step();
    if (!approvedAt) continue;
    await move("approved", approvedAt);
    const batch = randomUUID();
    const chosen = pick(["professional", "casual", "strategic"] as const);
    const msgs = await db
      .insert(outreachMessages)
      .values(
        (["professional", "casual", "strategic"] as const).map((style) => ({
          influencerId: influencer.id, generationBatchId: batch, style, language: lang, originalText: `[demo] mensagem ${style}`,
          isSelected: style === chosen, status: style === chosen ? ("approved" as const) : ("draft" as const),
          model: "demo-seed", promptVersion: "demo", createdAt: approvedAt,
        })),
      )
      .returning();
    await move("message_generated", approvedAt);
    if (rand() < 0.2) continue;

    const sentAt = step();
    if (!sentAt) continue;
    const msg = msgs.find((m) => m.isSelected)!;
    await db.update(outreachMessages).set({ status: "sent", sentAt }).where(eq(outreachMessages.id, msg.id));
    await db.insert(contactEvents).values({ influencerId: influencer.id, messageId: msg.id, type: "message_sent", occurredAt: sentAt, notes: "demo" });
    await move("contacted", sentAt);

    const replyChance = { professional: 0.3, casual: 0.45, strategic: 0.55 }[chosen];
    if (rand() > replyChance) continue;
    const replyAt = step();
    if (!replyAt) continue;
    await db.insert(contactEvents).values({ influencerId: influencer.id, type: "reply_received", occurredAt: replyAt, notes: "demo" });
    await move("replied", replyAt);
    const decidedAt = step();
    if (!decidedAt) continue;
    if (rand() < 0.35) {
      await move("not_interested", decidedAt);
      continue;
    }
    await move("interested", decidedAt);
    const closedAt = step();
    if (closedAt && rand() < 0.5) await move("partnership_closed", closedAt);
  }
}

export async function clearDemo() {
  const res = await getDb().execute(sql`DELETE FROM influencers WHERE is_demo`);
  return res.count;
}

const cmd = process.argv[2];
if (cmd === "seed" || cmd === "clear") {
  (async () => {
    if (cmd === "seed") {
      await clearDemo();
      await seedDemo();
      console.log("✓ Dados de demonstração criados (marcados como demo).");
    } else {
      console.log(`✓ ${await clearDemo()} perfis de demonstração removidos.`);
    }
    await closeDb();
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
