import { describe, expect, it } from "vitest";
import { computeProfileMetrics, followerTier } from "@/lib/domain/metrics";

const day = (n: number) => new Date(Date.UTC(2026, 10, 1 + n));

describe("computeProfileMetrics", () => {
  it("calcula médias, engajamento e frequência", () => {
    const posts = [
      { likeCount: 1000, commentsCount: 50, postedAt: day(14) },
      { likeCount: 800, commentsCount: 30, postedAt: day(7) },
      { likeCount: 1200, commentsCount: 70, postedAt: day(0) },
    ];
    const m = computeProfileMetrics(posts, 50_000);
    expect(m.avgLikes).toBe(1000);
    expect(m.avgComments).toBe(50);
    expect(m.engagementRate).toBe(2.1);
    expect(m.postsPerWeek).toBe(1);
    expect(m.lastPostAt?.toISOString()).toBe(day(14).toISOString());
    expect(m.sampleSize).toBe(3);
  });
  it("ignora curtidas ocultas e não inventa engajamento com amostra pequena", () => {
    const m = computeProfileMetrics([{ likeCount: 100, commentsCount: 5 }, { likeCount: null, commentsCount: 3 }], 10_000);
    expect(m.sampleSize).toBe(1);
    expect(m.engagementRate).toBeNull();
  });
  it("sem seguidores conhecidos → engajamento nulo", () => {
    const posts = Array.from({ length: 5 }, () => ({ likeCount: 10, commentsCount: 1 }));
    expect(computeProfileMetrics(posts, null).engagementRate).toBeNull();
  });
  it("faixas de seguidores", () => {
    expect(followerTier(5_000)).toBe("nano");
    expect(followerTier(20_000)).toBe("micro");
    expect(followerTier(200_000)).toBe("mid");
    expect(followerTier(2_000_000)).toBe("mega");
    expect(followerTier(undefined)).toBe("unknown");
  });
});
