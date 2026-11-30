/**
 * Fontes de dados de perfis. Cada fonte (Meta Business Discovery, provedores
 * licenciados como Modash/HypeAuditor/Phyllo) implementa esta interface — o
 * restante do sistema não sabe de onde os dados vieram.
 *
 * Regra: um provedor NUNCA inventa dados. Campo desconhecido → null.
 */
export type ProviderPost = {
  igMediaId: string;
  permalink: string | null;
  caption: string | null;
  mediaType: string | null;
  mediaUrl: string | null;
  likeCount: number | null;
  commentsCount: number | null;
  postedAt: string | null;
};

export type ProviderProfile = {
  igUserId: string | null;
  username: string;
  fullName: string | null;
  biography: string | null;
  website: string | null;
  profilePictureUrl: string | null;
  accountType: "business" | "creator" | "personal" | "unknown";
  followersCount: number | null;
  followsCount: number | null;
  mediaCount: number | null;
  posts: ProviderPost[];
};

export type ProviderAvailability = { available: true } | { available: false; reason: string };

export type ProfileLookupResult =
  | { ok: true; profile: ProviderProfile }
  | { ok: false; code: "not_found_or_private" | "rate_limited" | "auth" | "unavailable" | "error"; message: string; retryAfterSeconds?: number };

export interface ProfileDataProvider {
  readonly id: "meta_business_discovery" | "licensed_provider";
  readonly name: string;
  availability(): Promise<ProviderAvailability>;
  lookupProfile(username: string): Promise<ProfileLookupResult>;
}
