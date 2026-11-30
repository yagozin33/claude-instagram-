"use client";

import { Bookmark, Loader2, Play, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { createSessionAction, deleteSavedSearchAction, saveSearchAction } from "@/app/(app)/descoberta/actions";
import { Button } from "@/components/ui/button";
import { Field, Input, Label, Select } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { parseHashtagList } from "@/lib/domain/instagram";
import { NICHES, NICHE_LABELS, type Niche } from "@/lib/domain/labels";
import { cn } from "@/lib/utils";

type Filters = {
  minFollowers?: number;
  maxFollowers?: number;
  minEngagementRate?: number;
  niches?: Niche[];
  countries?: string[];
  includeTopMedia?: boolean;
  includeRecentMedia?: boolean;
};
type Saved = { id: string; name: string; hashtags: string[]; filters: Omit<Filters, "niches"> & { niches?: string[] } };

export function NewSearchForm({
  connected,
  quota,
  saved,
}: {
  connected: boolean;
  quota: { remaining: number; usedTags: string[] } | null;
  saved: Saved[];
}) {
  const [tags, setTags] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [f, setF] = useState<Filters>({ includeTopMedia: true, includeRecentMedia: true, niches: [], countries: [] });
  const [countries, setCountries] = useState("");
  const [maxPosts, setMaxPosts] = useState(100);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();

  const addFromText = (text: string) => {
    const { valid, invalid: bad } = parseHashtagList(text);
    if (valid.length) setTags((t) => [...new Set([...t, ...valid])]);
    setInvalid(bad);
    setDraft("");
  };

  const newUnique = useMemo(() => (quota ? tags.filter((t) => !quota.usedTags.includes(t)).length : 0), [tags, quota]);
  const overQuota = quota ? Math.max(0, newUnique - quota.remaining) : 0;

  const payload = () => ({
    name: name.trim() || undefined,
    hashtags: tags,
    filters: { ...f, countries: countries.split(/[,\s]+/).map((c) => c.trim().toUpperCase()).filter(Boolean) },
    maxPostsPerHashtag: maxPosts,
  });

  const load = (s: Saved) => {
    setTags(s.hashtags);
    setName(s.name);
    setF({ includeTopMedia: true, includeRecentMedia: true, countries: [], ...s.filters, niches: (s.filters.niches ?? []) as Niche[] });
    setCountries((s.filters.countries ?? []).join(", "));
    toast("success", `Configuração “${s.name}” carregada.`);
  };

  return (
    <div className="space-y-6">
      {saved.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium">Buscas salvas</p>
          <div className="flex flex-wrap gap-2">
            {saved.map((s) => (
              <span key={s.id} className="inline-flex h-8 items-center rounded-full border border-border bg-surface text-sm">
                <button type="button" className="flex items-center gap-1.5 px-3 hover:text-primary" onClick={() => load(s)} title={s.hashtags.map((t) => `#${t}`).join(" ")}>
                  <Bookmark className="size-3.5" /> {s.name} <span className="text-xs text-muted-foreground">({s.hashtags.length})</span>
                </button>
                <button
                  type="button"
                  aria-label={`Excluir busca salva ${s.name}`}
                  className="mr-1 inline-flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-surface-muted hover:text-danger"
                  onClick={() =>
                    start(async () => {
                      await deleteSavedSearchAction(s.id);
                      router.refresh();
                    })
                  }
                >
                  <Trash2 className="size-3.5" />
                </button>
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="tags-input">Hashtags</Label>
        <div className="flex min-h-11 flex-wrap items-center gap-1.5 rounded-lg border border-border bg-surface p-1.5 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20">
          {tags.map((t) => (
            <span key={t} className="inline-flex h-7 items-center gap-1 rounded-full bg-primary-soft pl-2.5 pr-1 text-sm text-primary">
              #{t}
              {quota && !quota.usedTags.includes(t) ? null : quota ? <span className="text-[10px] opacity-70" title="Já consultada nos últimos 7 dias — não gasta cota">✓</span> : null}
              <button type="button" aria-label={`Remover #${t}`} onClick={() => setTags((x) => x.filter((y) => y !== t))} className="inline-flex size-5 items-center justify-center rounded-full hover:bg-primary/15">
                <X className="size-3" />
              </button>
            </span>
          ))}
          <input
            id="tags-input"
            value={draft}
            onChange={(e) => {
              const v = e.target.value;
              if (/[\s,;]$/.test(v)) addFromText(v);
              else setDraft(v);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addFromText(draft);
              } else if (e.key === "Backspace" && !draft && tags.length) setTags((t) => t.slice(0, -1));
            }}
            onPaste={(e) => {
              e.preventDefault();
              addFromText(e.clipboardData.getData("text"));
            }}
            onBlur={() => draft && addFromText(draft)}
            placeholder={tags.length ? "" : "#lifestyle #fashion #beauty… (cole várias de uma vez)"}
            className="h-7 min-w-40 flex-1 bg-transparent px-1.5 text-sm outline-none placeholder:text-muted-foreground/70"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>
            {tags.length} hashtag(s)
            {invalid.length > 0 && <span className="ml-2 text-danger">Ignoradas por serem inválidas: {invalid.join(", ")}</span>}
          </span>
          {quota && tags.length > 0 && (
            <span className={cn(overQuota > 0 && "text-warning")}>
              {newUnique} nova(s) na cota · {quota.remaining} vaga(s) livre(s) de 30
              {overQuota > 0 && ` · ${overQuota} aguardarão vaga automaticamente`}
            </span>
          )}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Seguidores mínimos" htmlFor="ns-min">
          <Input id="ns-min" type="number" min={0} step={1000} value={f.minFollowers ?? ""} onChange={(e) => setF({ ...f, minFollowers: e.target.value ? Number(e.target.value) : undefined })} />
        </Field>
        <Field label="Seguidores máximos" htmlFor="ns-max">
          <Input id="ns-max" type="number" min={0} step={1000} value={f.maxFollowers ?? ""} onChange={(e) => setF({ ...f, maxFollowers: e.target.value ? Number(e.target.value) : undefined })} />
        </Field>
        <Field label="Engajamento mínimo (%)" htmlFor="ns-er">
          <Input id="ns-er" type="number" min={0} max={100} step={0.1} value={f.minEngagementRate ?? ""} onChange={(e) => setF({ ...f, minEngagementRate: e.target.value ? Number(e.target.value) : undefined })} />
        </Field>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">Nichos de interesse</p>
        <div className="flex flex-wrap gap-1.5">
          {NICHES.map((n) => {
            const on = (f.niches ?? []).includes(n);
            return (
              <button
                key={n}
                type="button"
                aria-pressed={on}
                onClick={() => setF({ ...f, niches: on ? f.niches!.filter((x) => x !== n) : [...(f.niches ?? []), n] })}
                className={cn("h-7 rounded-full border px-2.5 text-xs", on ? "border-primary bg-primary-soft text-primary" : "border-border text-muted-foreground hover:text-foreground")}
              >
                {NICHE_LABELS[n as Niche]}
              </button>
            );
          })}
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Países de interesse" htmlFor="ns-countries" hint="Códigos separados por vírgula. Ex.: MX, BR, AR">
          <Input id="ns-countries" value={countries} onChange={(e) => setCountries(e.target.value)} />
        </Field>
        <Field label="Posts lidos por hashtag" htmlFor="ns-maxposts" hint="Mais posts = mais candidatos, mais tempo e mais chamadas à API.">
          <Select id="ns-maxposts" value={maxPosts} onChange={(e) => setMaxPosts(Number(e.target.value))}>
            {[50, 100, 200, 500].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <p className="-mt-2 rounded-lg bg-surface-muted px-3 py-2 text-xs text-muted-foreground">
        Seguidores e engajamento são filtrados já na descoberta, com dados oficiais. A API do Instagram não informa nicho nem localização: esses filtros ficam salvos na sessão e passam a valer depois da análise com IA (os perfis novos entram na fila de análise automaticamente).
      </p>

      <fieldset className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <legend className="mb-2 text-sm font-medium">Quais posts ler</legend>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={f.includeTopMedia !== false} onChange={(e) => setF({ ...f, includeTopMedia: e.target.checked })} className="size-4 accent-[var(--primary)]" />
          Em destaque (mais populares)
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={f.includeRecentMedia !== false} onChange={(e) => setF({ ...f, includeRecentMedia: e.target.checked })} className="size-4 accent-[var(--primary)]" />
          Recentes (últimas 24h)
        </label>
      </fieldset>

      <Field label="Nome da busca (opcional)" htmlFor="ns-name">
        <Input id="ns-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Lifestyle México" maxLength={120} />
      </Field>

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-end">
        {!connected && <p className="text-xs text-muted-foreground sm:mr-auto">Conecte uma conta do Instagram em Configurações para iniciar buscas.</p>}
        <Button
          variant="secondary"
          disabled={pending || !tags.length}
          onClick={() =>
            start(async () => {
              setError(null);
              const r = await saveSearchAction({ name: name.trim() || tags.slice(0, 3).map((t) => `#${t}`).join(" "), hashtags: tags, filters: payload().filters });
              if (r.ok) {
                toast("success", r.message ?? "Salvo.");
                router.refresh();
              } else setError(r.error);
            })
          }
        >
          <Bookmark /> Salvar configuração
        </Button>
        <Button
          disabled={pending || !tags.length || !connected}
          onClick={() =>
            start(async () => {
              setError(null);
              const r = await createSessionAction({ ...payload(), start: true });
              if (!r.ok) return setError(r.error);
              toast("success", "Busca iniciada.");
              router.push(`/descoberta/${r.data!.id}`);
            })
          }
        >
          {pending ? <Loader2 className="animate-spin" /> : <Play />} Iniciar busca
        </Button>
      </div>
    </div>
  );
}
