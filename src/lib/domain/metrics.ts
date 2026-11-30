export type PostMetricsInput = {
  likeCount?: number | null;
  commentsCount?: number | null;
  postedAt?: Date | string | null;
};

export type ProfileMetrics = {
  avgLikes: number | null;
  avgComments: number | null;
  /** % (ex.: 3.25). Nulo quando os dados são insuficientes. */
  engagementRate: number | null;
  postsPerWeek: number | null;
  lastPostAt: Date | null;
  sampleSize: number;
};

/** Mínimo de posts com métricas visíveis para considerar o engajamento confiável. */
export const MIN_POSTS_FOR_ENGAGEMENT = 3;

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/**
 * Calcula métricas a partir de posts recentes. Posts com curtidas ocultas
 * (like_count ausente) são ignorados no cálculo — nunca estimados.
 */
export function computeProfileMetrics(posts: PostMetricsInput[], followers: number | null | undefined): ProfileMetrics {
  const withLikes = posts.filter((p) => typeof p.likeCount === "number" && p.likeCount >= 0);
  const sampleSize = withLikes.length;

  const dates = posts
    .map((p) => (p.postedAt ? new Date(p.postedAt) : null))
    .filter((d): d is Date => d !== null && !Number.isNaN(d.getTime()))
    .sort((a, b) => b.getTime() - a.getTime());

  let postsPerWeek: number | null = null;
  if (dates.length >= 2) {
    const spanDays = (dates[0].getTime() - dates[dates.length - 1].getTime()) / 86_400_000;
    // usa (n-1) intervalos; span mínimo de 1 dia para evitar divisões absurdas
    postsPerWeek = round(((dates.length - 1) / Math.max(spanDays, 1)) * 7);
  }

  if (sampleSize === 0) {
    return { avgLikes: null, avgComments: null, engagementRate: null, postsPerWeek, lastPostAt: dates[0] ?? null, sampleSize };
  }

  const avgLikes = withLikes.reduce((s, p) => s + (p.likeCount ?? 0), 0) / sampleSize;
  const avgComments = withLikes.reduce((s, p) => s + (p.commentsCount ?? 0), 0) / sampleSize;

  const engagementRate =
    sampleSize >= MIN_POSTS_FOR_ENGAGEMENT && followers && followers > 0
      ? round(((avgLikes + avgComments) / followers) * 100, 3)
      : null;

  return {
    avgLikes: round(avgLikes),
    avgComments: round(avgComments),
    engagementRate,
    postsPerWeek,
    lastPostAt: dates[0] ?? null,
    sampleSize,
  };
}

/** Faixas de seguidores usadas em filtros, benchmarks e no ranking. */
export function followerTier(followers: number | null | undefined) {
  if (followers == null) return "unknown" as const;
  if (followers < 10_000) return "nano" as const;
  if (followers < 50_000) return "micro" as const;
  if (followers < 500_000) return "mid" as const;
  if (followers < 1_000_000) return "macro" as const;
  return "mega" as const;
}
