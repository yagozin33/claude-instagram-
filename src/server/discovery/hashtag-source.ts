import { GraphClient } from "@/server/meta/graph";

export type HashtagPost = {
  id: string;
  caption: string | null;
  likeCount: number | null;
  commentsCount: number | null;
  permalink: string | null;
  timestamp: string | null;
  mediaType: string | null;
};

export type MediaPage = { posts: HashtagPost[]; nextCursor: string | null };

/**
 * Fonte de posts por hashtag. A implementação oficial usa a Instagram Graph API
 * (Hashtag Search). IMPORTANTE: a API NÃO informa o autor dos posts — os
 * candidatos vêm das @menções nas legendas.
 */
export interface HashtagMediaSource {
  /** Resolve "#moda" → ID da hashtag na Meta. CONTA para a cota de 30 hashtags/7 dias. */
  searchHashtagId(tag: string): Promise<string | null>;
  fetchMedia(hashtagId: string, edge: "top" | "recent", cursor: string | null, limit: number): Promise<MediaPage>;
  /** Uso de cota informado pela Meta na última chamada (0–100). */
  readonly usagePercent: number;
  readonly calls: number;
}

const MEDIA_FIELDS = "id,caption,like_count,comments_count,permalink,timestamp,media_type";

export class MetaHashtagSource implements HashtagMediaSource {
  constructor(
    private readonly graph: GraphClient,
    private readonly igUserId: string,
  ) {}

  get usagePercent() {
    return this.graph.usagePercent;
  }
  get calls() {
    return this.graph.calls;
  }

  async searchHashtagId(tag: string) {
    const r = await this.graph.get<{ data: { id: string }[] }>("ig_hashtag_search", { user_id: this.igUserId, q: tag });
    return r.data[0]?.id ?? null;
  }

  async fetchMedia(hashtagId: string, edge: "top" | "recent", cursor: string | null, limit: number): Promise<MediaPage> {
    const r = await this.graph.get<{
      data: { id: string; caption?: string; like_count?: number; comments_count?: number; permalink?: string; timestamp?: string; media_type?: string }[];
      paging?: { cursors?: { after?: string }; next?: string };
    }>(`${hashtagId}/${edge === "top" ? "top_media" : "recent_media"}`, {
      user_id: this.igUserId,
      fields: MEDIA_FIELDS,
      limit,
      after: cursor ?? undefined,
    });
    return {
      posts: r.data.map((m) => ({
        id: m.id,
        caption: m.caption ?? null,
        likeCount: m.like_count ?? null,
        commentsCount: m.comments_count ?? null,
        permalink: m.permalink ?? null,
        timestamp: m.timestamp ?? null,
        mediaType: m.media_type ?? null,
      })),
      nextCursor: r.paging?.next && r.paging.cursors?.after ? r.paging.cursors.after : null,
    };
  }
}
