import { childLogger } from "@/lib/logger";
import { graphBaseUrl } from "@/server/meta/graph";
import type { ProfileDataProvider, ProfileLookupResult, ProviderAvailability, ProviderProfile } from "./types";

const log = childLogger("provider.meta-business-discovery");

export type MetaCredentials = { accessToken: string; igUserId: string; apiVersion: string };

type GraphMedia = {
  id: string;
  caption?: string;
  like_count?: number;
  comments_count?: number;
  timestamp?: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
};

type GraphBusinessDiscovery = {
  id?: string;
  ig_id?: number;
  username: string;
  name?: string;
  biography?: string;
  website?: string;
  profile_picture_url?: string;
  followers_count?: number;
  follows_count?: number;
  media_count?: number;
  media?: { data?: GraphMedia[] };
};

const MEDIA_LIMIT = 25;

/**
 * Instagram Graph API — Business Discovery.
 * Documentação: GET /{ig-user-id}?fields=business_discovery.username(<alvo>){...}
 *
 * Limitações oficiais (tratadas aqui):
 *  - só retorna contas Business ou Creator; contas pessoais/inexistentes → erro 110;
 *  - curtidas podem estar ocultas (like_count ausente) → nunca estimamos;
 *  - sujeito a rate limit (códigos 4, 17, 32, 613) → devolvemos "rate_limited".
 */
export class MetaBusinessDiscoveryProvider implements ProfileDataProvider {
  readonly id = "meta_business_discovery" as const;
  readonly name = "Meta · Business Discovery";

  constructor(
    private readonly credentials: MetaCredentials | null,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async availability(): Promise<ProviderAvailability> {
    if (!this.credentials)
      return {
        available: false,
        reason: "Integração com a Meta não conectada. Conecte uma conta Instagram Business em Configurações para buscar dados públicos.",
      };
    return { available: true };
  }

  async lookupProfile(username: string): Promise<ProfileLookupResult> {
    if (!this.credentials) return { ok: false, code: "unavailable", message: "Integração com a Meta não configurada." };
    const { accessToken, igUserId, apiVersion } = this.credentials;
    const fields =
      `business_discovery.username(${username}){id,ig_id,username,name,biography,website,profile_picture_url,` +
      `followers_count,follows_count,media_count,media.limit(${MEDIA_LIMIT}){id,caption,like_count,comments_count,timestamp,media_type,media_url,thumbnail_url,permalink}}`;
    const url = new URL(`${graphBaseUrl()}/${apiVersion}/${igUserId}`);
    url.searchParams.set("fields", fields);

    let res: Response;
    try {
      res = await this.fetchImpl(url, { headers: { Authorization: `Bearer ${accessToken}` }, cache: "no-store" });
    } catch (err) {
      log.error({ err }, "network error calling Graph API");
      return { ok: false, code: "error", message: "Falha de rede ao consultar a Meta. Tente novamente." };
    }

    const body = (await res.json().catch(() => ({}))) as { business_discovery?: GraphBusinessDiscovery; error?: { code?: number; message?: string; error_subcode?: number } };
    if (!res.ok || body.error) {
      const code = body.error?.code;
      log.warn({ status: res.status, code, subcode: body.error?.error_subcode }, "graph api error");
      if (code === 110 || (code === 100 && /business|user|username/i.test(body.error?.message ?? "")))
        return {
          ok: false,
          code: "not_found_or_private",
          message: "Perfil não encontrado ou não é uma conta Business/Creator. A API oficial só expõe dados públicos desse tipo de conta.",
        };
      if (code === 4 || code === 17 || code === 32 || code === 613 || res.status === 429)
        return { ok: false, code: "rate_limited", message: "Limite de requisições da Meta atingido. Tente novamente mais tarde.", retryAfterSeconds: 3600 };
      if (code === 190 || res.status === 401) return { ok: false, code: "auth", message: "Token da Meta inválido ou expirado. Reconecte a integração." };
      return { ok: false, code: "error", message: `Erro da Meta: ${body.error?.message ?? res.statusText}` };
    }

    const bd = body.business_discovery;
    if (!bd) return { ok: false, code: "not_found_or_private", message: "A Meta não retornou dados para este perfil." };
    return { ok: true, profile: mapBusinessDiscovery(bd) };
  }
}

export function mapBusinessDiscovery(bd: GraphBusinessDiscovery): ProviderProfile {
  return {
    igUserId: bd.ig_id != null ? String(bd.ig_id) : (bd.id ?? null),
    username: bd.username.toLowerCase(),
    fullName: bd.name ?? null,
    biography: bd.biography ?? null,
    website: bd.website ?? null,
    profilePictureUrl: bd.profile_picture_url ?? null,
    // Business Discovery só funciona para contas profissionais, mas não diz se é Business ou Creator.
    accountType: "unknown",
    followersCount: bd.followers_count ?? null,
    followsCount: bd.follows_count ?? null,
    mediaCount: bd.media_count ?? null,
    posts: (bd.media?.data ?? []).map((m) => ({
      igMediaId: m.id,
      permalink: m.permalink ?? null,
      caption: m.caption ?? null,
      mediaType: m.media_type ?? null,
      mediaUrl: m.thumbnail_url ?? m.media_url ?? null,
      likeCount: typeof m.like_count === "number" ? m.like_count : null,
      commentsCount: typeof m.comments_count === "number" ? m.comments_count : null,
      postedAt: m.timestamp ?? null,
    })),
  };
}
