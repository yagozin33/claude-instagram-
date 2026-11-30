import { MobileNav, Sidebar } from "@/components/layout/sidebar";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { LogOut } from "lucide-react";
import { logout } from "@/app/entrar/actions";
import { isAccessProtected } from "@/server/auth";
import { ToastProvider } from "@/components/ui/toast";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <ToastProvider>
    <div className="flex min-h-dvh">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border bg-background/80 px-4 backdrop-blur sm:px-6">
          <MobileNav />
          <div className="flex-1" />
          <ThemeToggle />
          {isAccessProtected() && (
            <form action={logout}>
              <button
                type="submit"
                aria-label="Sair"
                title="Sair"
                className="inline-flex size-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-surface-muted hover:text-foreground"
              >
                <LogOut className="size-4" />
              </button>
            </form>
          )}
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">{children}</main>
      </div>
    </div>
    </ToastProvider>
  );
}
