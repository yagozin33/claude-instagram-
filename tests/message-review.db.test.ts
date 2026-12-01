import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "@/db";
import { auditLog, campaignInfluencers, contactEvents, influencers, outreachMessages, statusHistory } from "@/db/schema";
import { createCampaign } from "@/server/campaigns/service";
import { setInfluencerStatus } from "@/server/influencers/repository";
import { registerInfluencer } from "@/server/influencers/service";
import { costPreview, generateMessages } from "@/server/messages/generate";
import {
  approveMessage,
  discardMessage,
  editMessage,
  getContactStatus,
  listQueue,
  markMessageSent,
  markReplied,
  RecontactRequiredError,
  ReviewError,
  unapproveMessage,
} from "@/server/messages/review";
import { createTemplate } from "@/server/messages/templates";
import { getAgencySettings, updateAgencySettings } from "@/server/settings";
import { db, truncateAll } from "./helpers";

beforeEach(truncateAll);
afterAll(closeDb);

async function setup(username = "camila.makeup", city: string | null = null) {
  await updateAgencySettings(db(), { ...(await getAgencySettings(db())), agencyName: "Studio Aurora", signature: "Ana", contactEmail: "", website: "" } as never);
  const { influencer } = await registerInfluencer(db(), { username });
  await db().update(influencers).set({ fullName: "Camila Torres", city, status: "analyzed" }).where(eq(influencers.id, influencer.id));
  const c = await createCampaign(db(), { name: "Beleza BR", hashtags: ["make"] });
  await db().insert(campaignInfluencers).values({ campaignId: c.id, influencerId: influencer.id, qualified: true, qualification: "qualified", qualifiedAt: new Date() });
  return { id: influencer.id, campaignId: c.id };
}
async function templates() {
  await createTemplate(db(), { name: "Pro", style: "professional", language: "pt", body: "Olá [[nome]], sou da [[agência]].", isDefault: true });
  await createTemplate(db(), { name: "Casual", style: "casual", language: "pt", body: "Oi [[nome]]! Você é de [[cidade]]?", isDefault: true });
}
const batch = async (id: string, force = false) => {
  const r = await generateMessages(db(), id, null, { force });
  return Object.fromEntries(r.messages.map((m) => [m.style, m]));
};

describe("Etapa D · revisar e aprovar", () => {
  it("não aprova com marcador sem dado; editar completa e libera; aprovar move para 'Aprovado'", async () => {
    const { id } = await setup();
    await templates();
    const m = await batch(id);
    expect(m.casual.missingMarkers).toEqual(["cidade"]);
    await expect(approveMessage(db(), m.casual.id)).rejects.toThrow(/\[\[cidade\]\] ainda sem dado/);
    const e = await editMessage(db(), m.casual.id, "Oi Camila! Você é de Recife?");
    expect(e).toMatchObject({ editedText: "Oi Camila! Você é de Recife?", missingMarkers: [] });
    await expect(editMessage(db(), m.casual.id, "   ")).rejects.toBeInstanceOf(ReviewError);
    const a = await approveMessage(db(), m.casual.id);
    expect(a).toMatchObject({ status: "approved", isSelected: true });
    const [inf] = await db().select().from(influencers).where(eq(influencers.id, id));
    expect(inf.status).toBe("approved");
    // aprovar outra do mesmo lote troca a aprovada
    await approveMessage(db(), m.professional.id);
    const rows = Object.fromEntries((await db().select().from(outreachMessages)).map((r) => [r.style, r]));
    expect(rows.casual).toMatchObject({ status: "draft", isSelected: false });
    expect(rows.professional).toMatchObject({ status: "approved", isSelected: true });
    await unapproveMessage(db(), m.professional.id);
    expect((await db().select().from(outreachMessages).where(eq(outreachMessages.id, m.professional.id)))[0].status).toBe("draft");
    const acts = (await db().select().from(auditLog).where(eq(auditLog.entityType, "outreach_message"))).map((l) => l.action);
    expect(acts).toEqual(expect.arrayContaining(["message.edited", "message.approved", "message.unapproved"]));
  });

  it("marcar como enviada: só aprovada; registra contato com canal, data e prospecção de origem; perfil vira 'Contatado'", async () => {
    const { id, campaignId } = await setup();
    await templates();
    const m = await batch(id);
    await expect(markMessageSent(db(), m.professional.id)).rejects.toThrow(/Aprove a mensagem antes/);
    await approveMessage(db(), m.professional.id);
    await expect(markMessageSent(db(), m.professional.id, { occurredAt: new Date(Date.now() + 3_600_000) })).rejects.toThrow(/futuro/);
    const at = new Date(Date.now() - 600_000);
    const s = await markMessageSent(db(), m.professional.id, { channel: "instagram_story_reply", occurredAt: at });
    expect(s).toMatchObject({ status: "sent", campaignId });
    const [ev] = await db().select().from(contactEvents);
    expect(ev).toMatchObject({ type: "message_sent", channel: "instagram_story_reply", campaignId, messageId: m.professional.id });
    expect(ev.occurredAt.getTime()).toBe(at.getTime());
    const [inf] = await db().select().from(influencers).where(eq(influencers.id, id));
    expect(inf.status).toBe("contacted");
    await expect(markMessageSent(db(), m.professional.id)).rejects.toThrow(/já foi marcada como enviada/);
    await expect(editMessage(db(), m.professional.id, "outro")).rejects.toThrow(/já enviada/);
    await expect(discardMessage(db(), m.professional.id)).rejects.toThrow(/já enviada/);
  });

  it("dois cliques simultâneos em 'enviada' geram um único registro", async () => {
    const { id } = await setup();
    await templates();
    const m = await batch(id);
    await approveMessage(db(), m.professional.id);
    const r = await Promise.allSettled([markMessageSent(db(), m.professional.id), markMessageSent(db(), m.professional.id)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await db().select().from(contactEvents)).toHaveLength(1);
  });
});

describe("Etapa D · contato duplicado", () => {
  it("perfil já contatado: mostra data, prospecção e mensagem; nova abordagem exige confirmação explícita", async () => {
    const { id } = await setup();
    await templates();
    const m1 = await batch(id);
    await approveMessage(db(), m1.professional.id);
    await markMessageSent(db(), m1.professional.id);

    const h = await getContactStatus(db(), id);
    expect(h.contacted).toBe(true);
    expect(h.records[0]).toMatchObject({ type: "message_sent", channel: "instagram_dm", prospection: "Beleza BR", messageText: "Olá Camila, sou da Studio Aurora." });
    expect((await costPreview(db(), id, {}, false)).contact.contacted).toBe(true);

    const m2 = await batch(id, true);
    const err = await approveMessage(db(), m2.professional.id).catch((e) => e);
    expect(err).toBeInstanceOf(RecontactRequiredError);
    expect((err as RecontactRequiredError).history.records[0].prospection).toBe("Beleza BR");
    expect((await db().select().from(outreachMessages).where(eq(outreachMessages.id, m2.professional.id)))[0].status).toBe("draft");

    await approveMessage(db(), m2.professional.id, { confirmRecontact: true });
    await expect(markMessageSent(db(), m2.professional.id)).rejects.toBeInstanceOf(RecontactRequiredError);
    await markMessageSent(db(), m2.professional.id, { confirmRecontact: true });
    const evs = await db().select().from(contactEvents).orderBy(contactEvents.occurredAt);
    expect(evs.map((e) => e.type)).toEqual(["message_sent", "follow_up_sent"]);
    const [log] = await db().select().from(auditLog).where(eq(auditLog.action, "message.sent_manually")).orderBy(auditLog.id).offset(1);
    expect(log.metadata).toMatchObject({ recontactConfirmed: true });
  });

  it("status 'Contatado' marcado manualmente (sem registro) também exige confirmação", async () => {
    const { id } = await setup();
    await templates();
    await setInfluencerStatus(db(), id, "contacted", { reason: "manual" });
    const h = await getContactStatus(db(), id);
    expect(h).toMatchObject({ contacted: true, records: [], statusOnly: { status: "contacted" } });
    const m = await batch(id);
    await expect(approveMessage(db(), m.professional.id)).rejects.toBeInstanceOf(RecontactRequiredError);
  });

  it("resposta recebida: só depois de contato; perfil vai para 'Respondeu' e não é rebaixado por nova abordagem", async () => {
    const { id } = await setup();
    await templates();
    await expect(markReplied(db(), id)).rejects.toThrow(/Registre o envio antes/);
    const m = await batch(id);
    await approveMessage(db(), m.professional.id);
    await markMessageSent(db(), m.professional.id);
    await markReplied(db(), id, { notes: "pediu mídia kit" });
    const m2 = await batch(id, true);
    await approveMessage(db(), m2.professional.id, { confirmRecontact: true });
    await markMessageSent(db(), m2.professional.id, { confirmRecontact: true });
    const [inf] = await db().select().from(influencers).where(eq(influencers.id, id));
    expect(inf.status).toBe("replied");
    const h = await db().select().from(statusHistory).where(eq(statusHistory.influencerId, id));
    expect(h.map((x) => x.toStatus)).toEqual(expect.arrayContaining(["approved", "contacted", "replied"]));
    expect((await getContactStatus(db(), id)).records.find((r) => r.type === "reply_received")?.notes).toBe("pediu mídia kit");
  });
});

describe("Etapa D · fila de abordagem", () => {
  it("cada perfil aparece na aba certa", async () => {
    await templates();
    const a = (await setup("a.revisar")).id;
    const b = (await setup("b.aprovada")).id;
    const c = (await setup("c.enviada")).id;
    const d = (await setup("d.sem.msg")).id;
    const e = (await setup("e.contatada.manual")).id;
    await setInfluencerStatus(db(), e, "contacted");
    await batch(a);
    const mb = await batch(b);
    await approveMessage(db(), mb.professional.id);
    const mc = await batch(c);
    await approveMessage(db(), mc.professional.id);
    await markMessageSent(db(), mc.professional.id);
    const names = async (t: Parameters<typeof listQueue>[1]) => (await listQueue(db(), t)).map((r) => r.username).sort();
    expect(await names("revisar")).toEqual(["a.revisar"]);
    expect(await names("aprovadas")).toEqual(["b.aprovada"]);
    expect(await names("enviadas")).toEqual(["c.enviada"]);
    expect(await names("sem_mensagem")).toEqual(["d.sem.msg"]);
    const [row] = await listQueue(db(), "enviadas");
    expect(row).toMatchObject({ prospection: "Beleza BR", style: "professional" });
    expect(d).toBeTruthy();
  });
});
