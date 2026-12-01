/** Utilitários de filtros compartilhados entre servidor e navegador (sem "use client"). */

export type FilterState = {
  q?: string;
  seg_min?: number;
  seg_max?: number;
  eng_min?: number;
  eng_max?: number;
  score_min?: number;
  score_max?: number;
  nicho: string[];
  pais: string[];
  cidade?: string;
  tag?: string;
  sessao?: string;
  status: string[];
  categoria: string[];
  origem: string[];
  idioma: string[];
  genero: string[];
  atividade: string[];
  email?: "sim" | "nao";
  ver: "ativos" | "rejeitados" | "todos";
  demo: boolean;
  ordem: string;
  dir: "asc" | "desc";
};

const regionNames = typeof Intl !== "undefined" ? new Intl.DisplayNames(["pt-BR"], { type: "region" }) : null;
export const countryName = (c: string) => {
  try {
    return regionNames?.of(c) ?? c;
  } catch {
    return c;
  }
};

export function toQuery(f: Partial<FilterState>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) {
    if (v == null || v === "" || v === false || (Array.isArray(v) && !v.length)) continue;
    if ((k === "ver" && v === "ativos") || (k === "ordem" && v === "priority") || (k === "dir" && v === "desc")) continue;
    if (k === "demo") p.set("demo", "1");
    else if (Array.isArray(v)) v.forEach((x) => p.append(k, String(x)));
    else p.set(k, String(v));
  }
  return p.toString();
}

export function emptyFilters(): FilterState {
  return { nicho: [], pais: [], status: [], categoria: [], origem: [], idioma: [], genero: [], atividade: [], ver: "ativos", demo: false, ordem: "priority", dir: "desc" };
}
