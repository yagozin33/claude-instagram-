import { verifyUnsubscribe } from "@/server/email/robot";

export const dynamic = "force-dynamic";
export const metadata = { title: "Descadastro", robots: { index: false } };

/** Página pública: confirma o descadastro (botão), para que leitores automáticos de link não descadastrem ninguém. */
export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<{ e?: string; t?: string; feito?: string }> }) {
  const sp = await searchParams;
  const e = (sp.e ?? "").trim().toLowerCase();
  const valid = Boolean(e && sp.t && verifyUnsubscribe(e, sp.t));
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4 text-center">
      {!valid ? (
        <>
          <h1 className="text-xl font-semibold">Link inválido</h1>
          <p className="text-sm text-muted-foreground">Use o link que veio no e-mail. / Usa el enlace del correo. / Please use the link from the email.</p>
        </>
      ) : sp.feito ? (
        <>
          <h1 className="text-xl font-semibold">Pronto, você não receberá mais mensagens.</h1>
          <p className="text-sm text-muted-foreground">Listo, no recibirás más mensajes. · Done, you won&apos;t hear from us again.</p>
        </>
      ) : (
        <>
          <h1 className="text-xl font-semibold">Não quer receber mais mensagens?</h1>
          <p className="text-sm text-muted-foreground">
            {e}
            <br />¿No quieres recibir más mensajes? · Don&apos;t want to receive more messages?
          </p>
          <form method="post" action={`/api/email/unsubscribe?e=${encodeURIComponent(e)}&t=${encodeURIComponent(sp.t!)}`}>
            <button type="submit" className="h-10 rounded-lg bg-primary px-4 text-sm font-medium text-white">
              Confirmar descadastro · Confirmar · Confirm
            </button>
          </form>
        </>
      )}
    </main>
  );
}
