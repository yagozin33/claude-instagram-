"use client";

import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { Download, FileSpreadsheet, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Exporta exatamente o que está filtrado na tabela (todas as páginas). */
export function ExportMenu({ query, total }: { query: string; total: number }) {
  const href = (f: "csv" | "xlsx") => `/api/influencers/export?${query ? `${query}&` : ""}formato=${f}`;
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>
        <Button variant="secondary" disabled={total === 0}>
          <Download /> Exportar
        </Button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content align="end" sideOffset={6} className="z-50 w-64 rounded-lg border border-border bg-surface p-1 shadow-lg">
          <p className="px-2 py-1.5 text-xs text-muted-foreground">{total.toLocaleString("pt-BR")} perfil(is) com os filtros atuais</p>
          <Dropdown.Item asChild>
            <a href={href("xlsx")} download className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-surface-muted">
              <FileSpreadsheet className="size-4 text-muted-foreground" /> Excel (.xlsx)
            </a>
          </Dropdown.Item>
          <Dropdown.Item asChild>
            <a href={href("csv")} download className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-surface-muted">
              <FileText className="size-4 text-muted-foreground" /> CSV (UTF-8)
            </a>
          </Dropdown.Item>
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
