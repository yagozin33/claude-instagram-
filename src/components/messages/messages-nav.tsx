"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export function MessagesNav() {
  const path = usePathname();
  const items = [
    { href: "/mensagens", label: "Fila de abordagem", active: path === "/mensagens" },
    { href: "/mensagens/modelos", label: "Modelos", active: path.startsWith("/mensagens/modelos") },
  ];
  return (
    <nav aria-label="Mensagens" className="flex gap-1 border-b border-border">
      {items.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          aria-current={i.active ? "page" : undefined}
          className={cn("-mb-px border-b-2 px-3 py-2 text-sm", i.active ? "border-primary font-medium text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}
