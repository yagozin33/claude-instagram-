import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "@/db";
import {
  campaignInfluencers,
  campaigns,
  influencerSnapshots,
  influencers,
  notes,
  statusHistory,
} from "@/db/schema";
import { setInfluencerStatus, upsertInfluencer } from "@/server/influencers/repository";
import { db, truncateAll } from "./helpers";

beforeEach(truncateAll);
afterAll(closeDb);

const count = async () => (await db().select({ n: sql<number>`count(*)::int` }).from(influencers))[0].n;

describe("deduplicação de influenciadores", () => {
  it("mesmo username em formatos diferentes não duplica", async () => {
    const a = await upsertInfluencer(db(), { username: "@Maria.Silva", source: "manual" });
    const b = await upsertInfluencer(db(), { username: "https://instagram.com/maria.silva/", source: "csv_import" });
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.influencer.id).toBe(a.influencer.id);
    expect(b.influencer.source).toBe("manual"); // origem da primeira descoberta é preservada
    expect(await count()).toBe(1);
  });

  it("enriquecimento com ig_user_id vincula ao registro existente", async () => {
    const a = await upsertInfluencer(db(), { username: "ana", source: "manual" });
    const b = await upsertInfluencer(db(), {
      username: "ana",
      igUserId: "1789",
      followersCount: 12000,
      source: "meta_business_discovery",
    });
    expect(b.influencer.id).toBe(a.influencer.id);
    expect(b.influencer.igUserId).toBe("1789");
    expect(b.influencer.followersCount).toBe(12000);
    const snaps = await db().select().from(influencerSnapshots).where(eq(influencerSnapshots.influencerId, a.influencer.id));
    expect(snaps).toHaveLength(1);
  });

  it("troca de username com mesmo ig_user_id atualiza o registro", async () => {
    const a = await upsertInfluencer(db(), { username: "ana_old", igUserId: "1789", source: "meta_business_discovery" });
    const b = await upsertInfluencer(db(), { username: "ana_new", igUserId: "1789", source: "meta_business_discovery" });
    expect(b.influencer.id).toBe(a.influencer.id);
    expect(b.influencer.username).toBe("ana_new");
    expect(await count()).toBe(1);
  });

  it("mescla quando o perfil existia só pelo username novo, preservando histórico", async () => {
    const withId = await upsertInfluencer(db(), { username: "bia_old", igUserId: "42", source: "meta_business_discovery" });
    const manual = await upsertInfluencer(db(), { username: "bia_new", source: "manual" });
    await db().insert(notes).values({ influencerId: manual.influencer.id, body: "Conversamos no evento" });
    const [camp] = await db().insert(campaigns).values({ name: "Beauty Brasil" }).returning();
    await db().insert(campaignInfluencers).values({ campaignId: camp.id, influencerId: manual.influencer.id });
    await setInfluencerStatus(db(), manual.influencer.id, "contacted");

    const r = await upsertInfluencer(db(), { username: "bia_new", igUserId: "42", source: "meta_business_discovery" });
    expect(r.merged).toBe(true);
    expect(r.influencer.id).toBe(withId.influencer.id);
    expect(await count()).toBe(1);

    const [row] = await db().select().from(influencers).where(eq(influencers.id, withId.influencer.id));
    expect(row.username).toBe("bia_new");
    expect(row.status).toBe("contacted"); // status mais avançado é mantido
    expect(await db().select().from(notes).where(eq(notes.influencerId, row.id))).toHaveLength(1);
    expect(await db().select().from(campaignInfluencers).where(eq(campaignInfluencers.influencerId, row.id))).toHaveLength(1);
  });

  it("username reutilizado por outra conta marca o registro antigo como obsoleto", async () => {
    const old = await upsertInfluencer(db(), { username: "carla", igUserId: "1", source: "meta_business_discovery" });
    const fresh = await upsertInfluencer(db(), { username: "carla", igUserId: "2", source: "meta_business_discovery" });
    expect(fresh.created).toBe(true);
    expect(fresh.influencer.id).not.toBe(old.influencer.id);
    const [stale] = await db().select().from(influencers).where(eq(influencers.id, old.influencer.id));
    expect(stale.usernameStale).toBe(true);
    expect(stale.username).not.toBe("carla");
  });

  it("não sobrescreve dado conhecido com nulo", async () => {
    await upsertInfluencer(db(), { username: "duda", fullName: "Duda Lima", followersCount: 5000, source: "manual" });
    const r = await upsertInfluencer(db(), { username: "duda", fullName: null, followersCount: null, source: "csv_import" });
    expect(r.influencer.fullName).toBe("Duda Lima");
    expect(r.influencer.followersCount).toBe(5000);
  });

  it("upserts concorrentes do mesmo perfil geram um único registro", async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, () => upsertInfluencer(db(), { username: "concorrente", source: "meta_hashtag" })),
    );
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(await count()).toBe(1);
  });

  it("rejeita usernames inválidos", async () => {
    await expect(upsertInfluencer(db(), { username: "nome inválido", source: "manual" })).rejects.toThrow(/inválido/);
  });

  it("dados demo ficam marcados", async () => {
    const r = await upsertInfluencer(db(), { username: "demo_user", source: "demo" });
    expect(r.influencer.isDemo).toBe(true);
  });
});

describe("status e histórico", () => {
  it("registra criação e cada mudança de status", async () => {
    const { influencer } = await upsertInfluencer(db(), { username: "eva", source: "manual" });
    expect((await setInfluencerStatus(db(), influencer.id, "approved", { reason: "Bom fit" })).changed).toBe(true);
    expect((await setInfluencerStatus(db(), influencer.id, "approved")).changed).toBe(false);
    const hist = await db().select().from(statusHistory).where(eq(statusHistory.influencerId, influencer.id));
    expect(hist.map((h) => [h.fromStatus, h.toStatus])).toEqual([
      [null, "new_profile"],
      ["new_profile", "approved"],
    ]);
  });
});

describe("integridade do banco", () => {
  it("rejeita username não normalizado direto no SQL", async () => {
    await expect(db().insert(influencers).values({ username: "Maiusculo", source: "manual" })).rejects.toThrow();
  });
  it("rejeita score fora de 0–100", async () => {
    await expect(db().insert(influencers).values({ username: "x1", source: "manual", potentialScore: 150 })).rejects.toThrow();
  });
  it("RLS está habilitado em todas as tabelas públicas", async () => {
    const rows = await db().execute<{ relname: string; relrowsecurity: boolean }>(sql`
      SELECT c.relname, c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'`);
    expect(rows.length).toBeGreaterThanOrEqual(20);
    expect(rows.filter((r) => !r.relrowsecurity).map((r) => r.relname)).toEqual([]);
  });
  it("updated_at é atualizado automaticamente", async () => {
    const { influencer } = await upsertInfluencer(db(), { username: "fabi", source: "manual" });
    await new Promise((r) => setTimeout(r, 20));
    await db().update(influencers).set({ city: "São Paulo" }).where(eq(influencers.id, influencer.id));
    const [after] = await db().select().from(influencers).where(eq(influencers.id, influencer.id));
    expect(after.updatedAt.getTime()).toBeGreaterThan(influencer.updatedAt.getTime());
  });
});
