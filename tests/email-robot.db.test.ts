import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "@/db";
import { agencySettings, auditLog, campaignInfluencers, campaigns, contactEvents, emailSends, emailSuppressions, influencers, outreachMessages } from "@/db/schema";
import { extractEmail } from "@/lib/domain/instagram";
import { createCampaign } from "@/server/campaigns/service";
import { processEmailRobot, sendMessageByEmail, sendingWindow, setEmailRobotEnabled, unsubscribeLinks, updateEmailSettings, verifyUnsubscribe } from "@/server/email/robot";
import type { EmailSender, OutgoingEmail, SendResult } from "@/server/email/sender";
import { setInfluencerStatus } from "@/server/influencers/repository";
import { registerInfluencer, saveProviderProfile } from "@/server/influencers/service";
import { generateMessages } from "@/server/messages/generate";
import { approveMessage, RecontactRequiredError } from "@/server/messages/review";
import { createTemplate } from "@/server/messages/templates";
import { getAgencySettings, updateAgencySettings } from "@/server/settings";
import { db, truncateAll } from "./helpers";

beforeEach(truncateAll);
afterAll(closeDb);

// 12h em São Paulo (dentro da janela padrão 9h–19h).
const NOW = new Date("2026-12-02T15:00:00Z");
const at = (min: number) => new Date(NOW.getTime() + min * 60_000);

class FakeSender implements EmailSender {
  from = "Ana <ana@studio.test>";
  sent: OutgoingEmail[] = [];
  constructor(private result: (e: OutgoingEmail) => SendResult = () => ({ ok: true, providerMessageId: "id-1" })) {}
  async send(e: OutgoingEmail) {
    const r = this.result(e);
    if (r.ok) this.sent.push(e);
    return r;
  }
  async verify() {
    return { ok: true as const };
  }
}

async function setup(opts: { hourly?: number; daily?: number; body?: string } = {}) {
  await updateAgencySettings(db(), { ...(await getAgencySettings(db())), agencyName: "Studio Aurora", signature: "Ana", contactEmail: "", website: "" } as never);
  await updateEmailSettings(db(), { emailHourlyLimit: opts.hourly ?? 15, emailDailyLimit: opts.daily ?? 80, emailWindowStart: 9, emailWindowEnd: 19, emailSubject: "[[nome]], parceria com a [[agência]]" });
  await setEmailRobotEnabled(db(), true, true);
  await createTemplate(db(), { name: "Pro", style: "professional", language: "pt", body: opts.body ?? "Olá [[nome]]! Sou da [[agência]].", isDefault: true });
  const c = await createCampaign(db(), { name: "Beleza", hashtags: ["make"] });
  await db().update(campaigns).set({ status: "running", autoEmail: true, autoEmailStyle: "professional" }).where(eq(campaigns.id, c.id));
  return c.id;
}
async function qualified(campaignId: string, username: string, email: string | null, extra: Partial<typeof influencers.$inferInsert> = {}) {
  const { influencer } = await registerInfluencer(db(), { username });
  await db().update(influencers).set({ fullName: "Camila Torres", publicEmail: email, ...extra }).where(eq(influencers.id, influencer.id));
  await db().insert(campaignInfluencers).values({ campaignId, influencerId: influencer.id, qualified: true, qualification: "qualified", qualifiedAt: NOW });
  return influencer.id;
}

describe("e-mail comercial da bio do Instagram", () => {
  it("extrai só e-mail válido e não sobrescreve o informado por você", async () => {
    expect(extractEmail("📩 Parcerias: Contato.Camila@Gmail.com · SP")).toBe("contato.camila@gmail.com");
    expect(extractEmail("sem e-mail aqui @camila")).toBeNull();
    expect(extractEmail("foto@2x.png")).toBeNull();
    const prof = (bio: string) => ({ igUserId: "1", username: "camila", fullName: "Camila", biography: bio, website: null, profilePictureUrl: null, accountType: "unknown" as const, followersCount: 1000, followsCount: 1, mediaCount: 1, posts: [] });
    const { influencer } = await saveProviderProfile(db(), prof("Parcerias: camila@agencia.com"), { source: "meta_business_discovery" });
    expect((await db().select().from(influencers).where(eq(influencers.id, influencer.id)))[0].publicEmail).toBe("camila@agencia.com");
    await db().update(influencers).set({ publicEmail: "manual@meu.com" }).where(eq(influencers.id, influencer.id));
    await saveProviderProfile(db(), prof("novo: outro@x.com"), { source: "meta_business_discovery" });
    expect((await db().select().from(influencers).where(eq(influencers.id, influencer.id)))[0].publicEmail).toBe("manual@meu.com");
  });
});

describe("configuração do robô", () => {
  it("valida limites, janela e assunto; ligar exige SMTP e configuração", async () => {
    await expect(updateEmailSettings(db(), { emailHourlyLimit: 0, emailDailyLimit: 5, emailWindowStart: 9, emailWindowEnd: 19, emailSubject: "x" })).rejects.toMatchObject({ fieldErrors: { emailHourlyLimit: "Mínimo 1." } });
    await expect(updateEmailSettings(db(), { emailHourlyLimit: 20, emailDailyLimit: 10, emailWindowStart: 9, emailWindowEnd: 19, emailSubject: "x" })).rejects.toMatchObject({ fieldErrors: { emailDailyLimit: expect.stringMatching(/não pode ser menor/) } });
    await expect(updateEmailSettings(db(), { emailHourlyLimit: 5, emailDailyLimit: 10, emailWindowStart: 19, emailWindowEnd: 9, emailSubject: "x" })).rejects.toMatchObject({ fieldErrors: { emailWindowEnd: expect.any(String) } });
    await expect(updateEmailSettings(db(), { emailHourlyLimit: 5, emailDailyLimit: 10, emailWindowStart: 9, emailWindowEnd: 19, emailSubject: "Vi [[conteúdo recente]]" })).rejects.toMatchObject({ fieldErrors: { emailSubject: expect.stringMatching(/use só/) } });
    await expect(setEmailRobotEnabled(db(), true, true)).rejects.toThrow(/Defina os limites/);
    await updateEmailSettings(db(), { emailHourlyLimit: 5, emailDailyLimit: 10, emailWindowStart: 9, emailWindowEnd: 19, emailSubject: "Oi [[nome]]" });
    await expect(setEmailRobotEnabled(db(), true, false)).rejects.toThrow(/SMTP/);
    await setEmailRobotEnabled(db(), true, true);
    expect((await getAgencySettings(db())).emailAutoEnabled).toBe(true);
  });
});

describe("robô de e-mail", () => {
  it("envia para qualificado com e-mail, prepara a mensagem, registra o contato e não repete", async () => {
    const c = await setup();
    const id = await qualified(c, "camila", "camila@agencia.com");
    const s = new FakeSender();
    const r = await processEmailRobot(db(), s, null, NOW);
    expect(r).toMatchObject({ status: "sent", to: "camila@agencia.com", influencerId: id });
    const e = s.sent[0];
    expect(e.subject).toBe("Camila, parceria com a Studio Aurora");
    expect(e.text).toMatch(/^Olá Camila! Sou da Studio Aurora\.\n\n—\nSe não quiser receber outras mensagens, é só clicar aqui: http.*\/descadastro\?e=camila%40agencia\.com&t=/);
    expect(e.headers?.["List-Unsubscribe"]).toMatch(/\/api\/email\/unsubscribe\?e=/);
    expect(e.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    const [ev] = await db().select().from(contactEvents);
    expect(ev).toMatchObject({ type: "message_sent", channel: "email", campaignId: c });
    const [inf] = await db().select().from(influencers).where(eq(influencers.id, id));
    expect(inf.status).toBe("contacted");
    const [m] = await db().select().from(outreachMessages).where(eq(outreachMessages.status, "sent"));
    expect(m.approvedAt).not.toBeNull();
    // nunca de novo para o mesmo perfil
    expect(await processEmailRobot(db(), s, null, at(60))).toEqual({ status: "idle" });
    expect(s.sent).toHaveLength(1);
    expect((await db().select().from(auditLog).where(eq(auditLog.action, "email.sent_auto")))).toHaveLength(1);
  });

  it("espaça os envios e respeita os limites por hora e por dia", async () => {
    const c = await setup({ hourly: 2, daily: 3 });
    for (const u of ["a1", "a2", "a3", "a4"]) await qualified(c, u, `${u}@x.com`);
    const s = new FakeSender();
    expect((await processEmailRobot(db(), s, null, NOW)).status).toBe("sent");
    expect(await processEmailRobot(db(), s, null, at(5))).toMatchObject({ status: "waiting", reason: expect.stringMatching(/Espaçando/) });
    expect((await processEmailRobot(db(), s, null, at(31))).status).toBe("sent");
    expect(await processEmailRobot(db(), s, null, at(45))).toMatchObject({ status: "waiting", reason: expect.stringMatching(/Limite por hora atingido \(2\/2\)/) });
    // created_at real é agora (relógio do banco); simula envios em horários diferentes ajustando o registro
    await db().execute(sql`UPDATE email_sends SET created_at = ${NOW.toISOString()}::timestamptz - interval '2 hours'`);
    expect((await processEmailRobot(db(), s, null, at(70))).status).toBe("sent");
    expect(await processEmailRobot(db(), s, null, at(200))).toMatchObject({ status: "waiting", reason: expect.stringMatching(/Limite diário atingido \(3\/3\)/) });
    expect(s.sent).toHaveLength(3);
  });

  it("fora da janela, chave geral desligada ou prospecção sem o robô: nada sai", async () => {
    const c = await setup();
    await qualified(c, "camila", "camila@agencia.com");
    const s = new FakeSender();
    expect(await processEmailRobot(db(), s, null, new Date("2026-12-02T23:30:00Z"))).toMatchObject({ status: "waiting", reason: expect.stringMatching(/Fora da janela/) });
    await db().update(campaigns).set({ autoEmail: false }).where(eq(campaigns.id, c));
    expect(await processEmailRobot(db(), s, null, NOW)).toEqual({ status: "idle" });
    await db().update(campaigns).set({ autoEmail: true }).where(eq(campaigns.id, c));
    await setEmailRobotEnabled(db(), false, true);
    expect(await processEmailRobot(db(), s, null, NOW)).toEqual({ status: "off" });
    expect(await processEmailRobot(db(), null, null, NOW)).toEqual({ status: "off" });
    expect(s.sent).toHaveLength(0);
  });

  it("nunca envia para quem já foi contatado, se descadastrou, não tem e-mail ou não é qualificado", async () => {
    const c = await setup();
    const a = await qualified(c, "ja.contatado", "a@x.com");
    await setInfluencerStatus(db(), a, "contacted");
    await qualified(c, "sem.email", null);
    await qualified(c, "descadastrado", "d@x.com");
    await db().insert(emailSuppressions).values({ email: "d@x.com", reason: "unsubscribe" });
    const n = await qualified(c, "nao.qualificado", "n@x.com");
    await db().update(campaignInfluencers).set({ qualified: false, qualification: "not_qualified" }).where(eq(campaignInfluencers.influencerId, n));
    const s = new FakeSender();
    expect(await processEmailRobot(db(), s, null, NOW)).toEqual({ status: "idle" });
    expect(s.sent).toHaveLength(0);
  });

  it("mensagem com marcador sem dado não sai: fica para revisão e não é retentada no mesmo dia", async () => {
    const c = await setup({ body: "Oi [[nome]], você é de [[cidade]]?" });
    const id = await qualified(c, "sem.cidade", "c@x.com");
    const s = new FakeSender();
    expect(await processEmailRobot(db(), s, null, NOW)).toMatchObject({ status: "skipped", reason: expect.stringMatching(/\[\[cidade\]\].*revisão manual/), influencerId: id });
    expect(await processEmailRobot(db(), s, null, at(10))).toEqual({ status: "idle" });
    expect(s.sent).toHaveLength(0);
  });

  it("falha temporária: registra e tenta no dia seguinte; endereço inexistente vai para a lista de bloqueio", async () => {
    const c = await setup();
    await qualified(c, "temp", "t@x.com");
    const tmp = new FakeSender(() => ({ ok: false, error: "timeout", permanent: false }));
    expect(await processEmailRobot(db(), tmp, null, NOW)).toMatchObject({ status: "failed" });
    expect(await processEmailRobot(db(), tmp, null, at(30))).toEqual({ status: "idle" });
    await truncateAll();
    const c2 = await setup();
    await qualified(c2, "bounce", "b@x.com");
    const perm = new FakeSender(() => ({ ok: false, error: "550 no such user", permanent: true }));
    await processEmailRobot(db(), perm, null, NOW);
    expect((await db().select().from(emailSuppressions)).map((x) => [x.email, x.reason])).toEqual([["b@x.com", "bounce"]]);
  });

  it("envio manual: exige aprovação e confirmação para quem já foi contatado; trava contra duplicidade", async () => {
    await setup();
    await db().update(agencySettings).set({ emailAutoEnabled: false });
    const { influencer } = await registerInfluencer(db(), { username: "manual" });
    await db().update(influencers).set({ fullName: "Bia Lima", publicEmail: "bia@x.com" }).where(eq(influencers.id, influencer.id));
    const r = await generateMessages(db(), influencer.id, null);
    const msg = r.messages[0];
    const s = new FakeSender();
    await expect(sendMessageByEmail(db(), s, msg.id, { now: NOW })).rejects.toThrow(/Aprove a mensagem/);
    await approveMessage(db(), msg.id);
    expect(await sendMessageByEmail(db(), s, msg.id, { now: NOW })).toMatchObject({ status: "sent", to: "bia@x.com" });
    await expect(sendMessageByEmail(db(), s, msg.id, { now: NOW })).rejects.toThrow(/já foi enviada/);
    const r2 = await generateMessages(db(), influencer.id, null, { force: true });
    await approveMessage(db(), r2.messages[0].id, { confirmRecontact: true });
    await expect(sendMessageByEmail(db(), s, r2.messages[0].id, { now: NOW })).rejects.toBeInstanceOf(RecontactRequiredError);
    expect(await sendMessageByEmail(db(), s, r2.messages[0].id, { now: NOW, confirmRecontact: true })).toMatchObject({ status: "skipped", reason: expect.stringMatching(/Já existe um envio/) });
    expect(s.sent).toHaveLength(1);
  });
});

describe("descadastro", () => {
  it("link assinado; GET não descadastra; POST (um clique) descadastra e o robô nunca mais envia", async () => {
    const links = unsubscribeLinks("Camila@Agencia.com");
    const u = new URL(links.oneClick);
    expect(verifyUnsubscribe("camila@agencia.com", u.searchParams.get("t")!)).toBe(true);
    expect(verifyUnsubscribe("outra@agencia.com", u.searchParams.get("t")!)).toBe(false);
    const { GET, POST } = await import("@/app/api/email/unsubscribe/route");
    const g = await GET(new NextRequest(links.oneClick));
    expect(g.status).toBe(303);
    expect(await db().select().from(emailSuppressions)).toHaveLength(0);
    const bad = await POST(new NextRequest(links.oneClick.replace(/t=[^&]+/, "t=errado"), { method: "POST" }));
    expect(bad.status).toBe(400);
    const p = await POST(new NextRequest(links.oneClick, { method: "POST", body: "List-Unsubscribe=One-Click", headers: { "content-type": "application/x-www-form-urlencoded" } }));
    expect(p.status).toBe(200);
    expect((await db().select().from(emailSuppressions))[0]).toMatchObject({ email: "camila@agencia.com", reason: "unsubscribe" });
    const c = await setup();
    await qualified(c, "camila", "camila@agencia.com");
    expect(await processEmailRobot(db(), new FakeSender(), null, NOW)).toEqual({ status: "idle" });
  });

  it("tabelas novas com RLS (sem acesso público)", async () => {
    await db().insert(emailSuppressions).values({ email: "x@x.com", reason: "manual" });
    await db().execute(sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rls_probe') THEN CREATE ROLE rls_probe NOLOGIN; END IF; END $$`);
    await db().execute(sql`GRANT USAGE ON SCHEMA public TO rls_probe`);
    await db().execute(sql`GRANT SELECT ON email_suppressions, email_sends TO rls_probe`);
    const rows = await db().transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL ROLE rls_probe`);
      return tx.execute(sql`SELECT (SELECT count(*) FROM email_suppressions)::int AS a, (SELECT count(*) FROM email_sends)::int AS b`);
    });
    expect(rows).toEqual([{ a: 0, b: 0 }]);
    expect((await sendingWindow(db(), NOW)).sentToday).toBe(0);
    void emailSends;
  });
});
