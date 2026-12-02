import nodemailer from "nodemailer";
import { env } from "@/lib/env";
import { childLogger } from "@/lib/logger";

const log = childLogger("email.sender");

export type OutgoingEmail = { to: string; subject: string; text: string; headers?: Record<string, string> };
export type SendResult =
  | { ok: true; providerMessageId: string | null }
  /** permanent = o endereço não existe / foi recusado: não adianta tentar de novo. */
  | { ok: false; error: string; permanent: boolean };

/** Abstração do envio: SMTP real em produção; um envio falso nos testes. */
export interface EmailSender {
  readonly from: string;
  send(email: OutgoingEmail): Promise<SendResult>;
  verify(): Promise<{ ok: true } | { ok: false; error: string }>;
}

export function smtpConfigured() {
  const e = env();
  return Boolean(e.SMTP_HOST && e.SMTP_USER && e.SMTP_PASS);
}

export class SmtpSender implements EmailSender {
  private readonly transport: nodemailer.Transporter;
  readonly from: string;
  constructor() {
    const e = env();
    this.from = e.EMAIL_FROM || e.SMTP_USER!;
    this.transport = nodemailer.createTransport({
      host: e.SMTP_HOST,
      port: e.SMTP_PORT,
      secure: e.SMTP_SECURE,
      auth: { user: e.SMTP_USER, pass: e.SMTP_PASS },
      connectionTimeout: 20_000,
      greetingTimeout: 20_000,
      socketTimeout: 30_000,
    });
  }

  async send(email: OutgoingEmail): Promise<SendResult> {
    try {
      const info = await this.transport.sendMail({ from: this.from, to: email.to, subject: email.subject, text: email.text, headers: email.headers });
      if (info.rejected?.length) return { ok: false, error: `Endereço recusado pelo servidor: ${email.to}`, permanent: true };
      return { ok: true, providerMessageId: info.messageId ?? null };
    } catch (err) {
      const e = err as { responseCode?: number; code?: string; message?: string };
      // 5xx do servidor de e-mail = falha definitiva (endereço inexistente, recusado); demais = temporária.
      const permanent = typeof e.responseCode === "number" && e.responseCode >= 500 && e.responseCode !== 535;
      const auth = e.code === "EAUTH" || e.responseCode === 535;
      log.warn({ code: e.code, responseCode: e.responseCode }, "smtp send failed");
      return {
        ok: false,
        permanent,
        error: auth
          ? "O servidor de e-mail recusou o login. Confira SMTP_USER e SMTP_PASS (no Gmail, use uma senha de app)."
          : `Falha no envio (${e.responseCode ?? e.code ?? "erro"}): ${String(e.message ?? "").slice(0, 200)}`,
      };
    }
  }

  async verify() {
    try {
      await this.transport.verify();
      return { ok: true as const };
    } catch (err) {
      const e = err as { responseCode?: number; code?: string; message?: string };
      return {
        ok: false as const,
        error:
          e.code === "EAUTH" || e.responseCode === 535
            ? "Login recusado pelo servidor de e-mail. No Gmail, ative a verificação em 2 etapas e use uma senha de app."
            : `Não foi possível conectar ao servidor de e-mail (${e.code ?? e.responseCode ?? "erro"}).`,
      };
    }
  }
}

/** Remetente real, ou null se o SMTP não estiver configurado nas variáveis do servidor. */
export function getEmailSender(): EmailSender | null {
  return smtpConfigured() ? new SmtpSender() : null;
}
