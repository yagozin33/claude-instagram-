import { Lock, Sparkles } from "lucide-react";
import { redirect } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { accessMode } from "@/lib/auth/session";
import { env } from "@/lib/env";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Entrar" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const mode = accessMode(env());
  if (mode === "open-dev") redirect("/");
  const { next } = await searchParams;

  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <Card className="w-full max-w-sm">
        <CardContent className="space-y-6 p-6">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Sparkles className="size-4" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight">Prospecta</h1>
              <p className="text-xs text-muted-foreground">Acesso do administrador</p>
            </div>
          </div>
          {mode === "misconfigured" ? (
            <div className="space-y-2 rounded-lg bg-warning-soft p-4 text-sm">
              <p className="flex items-center gap-2 font-medium">
                <Lock className="size-4" /> Acesso bloqueado
              </p>
              <p className="text-muted-foreground">
                Este ambiente está em produção sem senha de administrador. Defina a variável{" "}
                <code className="font-mono">ADMIN_PASSWORD</code> (e, de preferência, <code className="font-mono">SESSION_SECRET</code>) nas
                configurações do servidor e reinicie o app.
              </p>
            </div>
          ) : (
            <LoginForm next={next ?? "/"} />
          )}
        </CardContent>
      </Card>
    </main>
  );
}
