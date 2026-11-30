import type { Niche } from "@/lib/domain/labels";
import { followerTier } from "@/lib/domain/metrics";

/**
 * Score determinístico de métricas (0–100) — calculado SÓ com dados reais.
 * Componentes sem dado são ignorados e os pesos restantes são renormalizados;
 * sem nenhum dado, o score de métricas é null (nunca estimado).
 */

/** Engajamento médio de referência por faixa de seguidores no Instagram (%). */
export const ENGAGEMENT_BENCHMARK = { nano: 4, micro: 2.5, mid: 1.5, macro: 1.2, mega: 1, unknown: 2 } as const;

export type MetricsInput = {
  followersCount: number | null;
  engagementRate: number | null;
  postsPerWeek: number | null;
  lastPostAt: Date | null;
};
export type AgencyFit = { idealMinFollowers: number; idealMaxFollowers: number; targetNiches: Niche[]; deprioritizedNiches: Niche[] };

export type MetricsBreakdown = {
  followerFit: number | null;
  engagement: number | null;
  engagementBenchmark: number | null;
  activity: number | null;
  score: number | null;
  notes: string[];
};

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export function metricsScore(m: MetricsInput, fit: AgencyFit, now = new Date()): MetricsBreakdown {
  const notes: string[] = [];
  let followerFit: number | null = null;
  if (m.followersCount != null && m.followersCount > 0) {
    const f = m.followersCount;
    if (f >= fit.idealMinFollowers && f <= fit.idealMaxFollowers) followerFit = 100;
    else {
      const boundary = f < fit.idealMinFollowers ? fit.idealMinFollowers : fit.idealMaxFollowers;
      followerFit = clamp(100 - 45 * Math.abs(Math.log10(f / boundary)));
      notes.push(f < fit.idealMinFollowers ? "Abaixo da faixa ideal de seguidores" : "Acima da faixa ideal de seguidores");
    }
  }

  let engagement: number | null = null;
  let engagementBenchmark: number | null = null;
  if (m.engagementRate != null) {
    engagementBenchmark = ENGAGEMENT_BENCHMARK[followerTier(m.followersCount)];
    const ratio = m.engagementRate / engagementBenchmark;
    engagement = clamp(50 * ratio);
    if (ratio > 5) {
      engagement = 70;
      notes.push("Engajamento muito acima do normal para a faixa — verificar autenticidade");
    }
  }

  let activity: number | null = null;
  if (m.postsPerWeek != null || m.lastPostAt) {
    const freq = m.postsPerWeek == null ? null : m.postsPerWeek >= 3 ? 100 : m.postsPerWeek >= 1 ? 70 + 15 * (m.postsPerWeek - 1) : clamp(70 * m.postsPerWeek);
    let recency: number | null = null;
    if (m.lastPostAt) {
      const days = (now.getTime() - m.lastPostAt.getTime()) / 86_400_000;
      recency = days <= 7 ? 100 : days <= 30 ? 80 : days <= 60 ? 50 : 15;
      if (days > 60) notes.push("Sem posts há mais de 60 dias");
    }
    activity = freq != null && recency != null ? clamp(freq * 0.6 + recency * 0.4) : (freq ?? recency);
  }

  const parts: [number | null, number][] = [
    [followerFit, 0.3],
    [engagement, 0.45],
    [activity, 0.25],
  ];
  const present = parts.filter(([v]) => v != null) as [number, number][];
  const weight = present.reduce((s, [, w]) => s + w, 0);
  const score = present.length ? clamp(present.reduce((s, [v, w]) => s + v * w, 0) / weight) : null;
  if (engagement == null) notes.push("Engajamento indisponível (dados insuficientes)");
  return { followerFit, engagement, engagementBenchmark, activity, score, notes };
}

export type AiSubscores = { nicheFit: number; contentQuality: number; commercial: number; brandSafety: number };

export function aiScore(s: AiSubscores) {
  return clamp(s.nicheFit * 0.35 + s.commercial * 0.3 + s.contentQuality * 0.2 + s.brandSafety * 0.15);
}

export type FinalScore = { score: number; category: "high" | "medium" | "low"; adjustments: string[] };

/**
 * Score final = 40% métricas + 60% avaliação da IA (ou 100% IA sem métricas),
 * com as regras da agência aplicadas de forma transparente.
 */
export function combineScore(
  metrics: number | null,
  ai: AiSubscores,
  niches: { primary: Niche | null; all: Niche[]; fitnessExclusive: boolean },
  fit: AgencyFit,
): FinalScore {
  const adjustments: string[] = [];
  const base = aiScore(ai);
  let score = metrics != null ? clamp(metrics * 0.4 + base * 0.6) : base;
  if (metrics == null) adjustments.push("Sem métricas públicas: score baseado só na análise de conteúdo");

  const all = niches.all.length ? niches.all : niches.primary ? [niches.primary] : [];
  const onlyDeprioritized = all.length > 0 && all.every((n) => fit.deprioritizedNiches.includes(n));
  if (niches.fitnessExclusive || onlyDeprioritized) {
    // Regra da agência: perfis exclusivamente de nichos despriorizados (ex.: só fitness) nunca são priorizados.
    score = Math.min(clamp(score * 0.6), 39);
    adjustments.push("Nicho exclusivamente despriorizado pela agência (−40%, limitado a baixo potencial)");
  } else if (all.some((n) => fit.targetNiches.includes(n))) {
    // nenhum bônus artificial: a aderência já está no score de nicho da IA
  }
  if (ai.brandSafety < 40 && score >= 40) {
    score = 39;
    adjustments.push("Risco de segurança de marca: limitado a baixo potencial");
  }
  return { score, category: categoryFor(score), adjustments };
}

export const categoryFor = (score: number) => (score >= 70 ? "high" : score >= 40 ? "medium" : "low") as "high" | "medium" | "low";

/**
 * Ranking inteligente de prioridade (0–100): parte do score e premia sinais
 * práticos de prospecção — atividade recente, contato disponível e engajamento acima da média.
 */
export function priorityScore(score: number, p: { lastPostAt: Date | null; publicEmail: string | null; engagement: number | null }, now = new Date()) {
  let bonus = 0;
  if (p.lastPostAt) {
    const days = (now.getTime() - p.lastPostAt.getTime()) / 86_400_000;
    bonus += days <= 14 ? 8 : days <= 30 ? 5 : 0;
  }
  if (p.publicEmail) bonus += 4;
  if (p.engagement != null && p.engagement >= 60) bonus += 3;
  return Math.min(100, Math.round((score * 0.85 + bonus) * 100) / 100);
}
