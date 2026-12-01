/**
 * Marcadores dos modelos de mensagem — fonte única para validação, editor, prévia
 * e (na Etapa C) para a personalização. Seguro para o navegador (sem banco).
 *
 * Regras:
 *  - Escrita livre de acento, maiúsculas e separador: [[Conteúdo recente]] = [[conteudo_recente]].
 *  - Marcador desconhecido, vazio ou colchete solto é ERRO (o modelo não é salvo).
 *  - Valor ausente nunca é inventado: a prévia mostra "sem dado" e o motivo.
 */

export type PlaceholderSource = "profile" | "agency" | "ai";

export type PlaceholderDef = {
  /** Nome canônico exibido ao usuário (dentro de [[ ]]). */
  key: string;
  label: string;
  source: PlaceholderSource;
  description: string;
  /** Usado SOMENTE na prévia com "exemplo fictício" (sempre rotulado como tal). */
  example: string;
};

export const PLACEHOLDERS: PlaceholderDef[] = [
  { key: "nome", label: "Nome", source: "profile", description: "Primeiro nome do nome público do perfil. Sem nome público, fica sem dado.", example: "Sofia" },
  { key: "usuário", label: "Usuário", source: "profile", description: "@ do perfil no Instagram. Sempre disponível.", example: "@sofia.style" },
  { key: "nicho", label: "Nicho", source: "profile", description: "Nicho principal identificado na análise. Sem análise, fica sem dado.", example: "moda" },
  { key: "cidade", label: "Cidade", source: "profile", description: "Cidade com evidência no perfil ou informada por você. Nunca é suposta.", example: "Recife" },
  { key: "seguidores", label: "Seguidores", source: "profile", description: "Número de seguidores pela API oficial, por extenso curto (ex.: 48 mil).", example: "48 mil" },
  { key: "agência", label: "Agência", source: "agency", description: "Nome da agência em Configurações.", example: "Studio Aurora" },
  { key: "assinatura", label: "Assinatura", source: "agency", description: "Assinatura em Configurações.", example: "Ana · Studio Aurora" },
  {
    key: "conteúdo recente",
    label: "Conteúdo recente",
    source: "ai",
    description: "Referência curta a um post recente real. Na Etapa C a IA escreve só a partir das legendas públicas; sem legendas, fica sem dado.",
    example: "o look de praia que você postou esta semana",
  },
  {
    key: "destaque do perfil",
    label: "Destaque do perfil",
    source: "ai",
    description: "Um ponto forte real do perfil, tirado da análise já feita (sem nova chamada de IA para isso). Sem análise, fica sem dado.",
    example: "a forma natural como você mostra produtos no dia a dia",
  },
];

export const SOURCE_LABELS: Record<PlaceholderSource, string> = { profile: "Dados do perfil", agency: "Sua agência", ai: "Personalizado pela IA (Etapa C)" };

export const normalizeKey = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[\s_-]+/g, " ")
    .trim();

const BY_KEY = new Map(PLACEHOLDERS.map((p) => [normalizeKey(p.key), p]));
export const findPlaceholder = (raw: string) => BY_KEY.get(normalizeKey(raw)) ?? null;
export const markerFor = (p: PlaceholderDef) => `[[${p.key}]]`;

export const MAX_TEMPLATE_LENGTH = 2000;
export const LONG_MESSAGE_WARNING = 1000;

export type Token = { type: "text"; value: string } | { type: "marker"; raw: string; def: PlaceholderDef | null };
export type ParseResult = { tokens: Token[]; errors: string[]; warnings: string[]; used: PlaceholderDef[] };

function suggest(raw: string): PlaceholderDef | null {
  const n = normalizeKey(raw);
  if (!n) return null;
  let best: { p: PlaceholderDef; d: number } | null = null;
  for (const p of PLACEHOLDERS) {
    const k = normalizeKey(p.key);
    const d = k.includes(n) || n.includes(k) ? 0 : distance(n, k);
    if (!best || d < best.d) best = { p, d };
  }
  return best && best.d <= Math.max(2, Math.floor(normalizeKey(best.p.key).length / 3)) ? best.p : null;
}

function distance(a: string, b: string) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

/** Divide o texto em trechos e marcadores e valida a sintaxe. */
export function parseTemplate(body: string): ParseResult {
  const tokens: Token[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  const used = new Map<string, PlaceholderDef>();
  const unknown = new Set<string>();

  if (!body.trim()) errors.push("Escreva o texto do modelo.");
  if (body.length > MAX_TEMPLATE_LENGTH) errors.push(`Máximo de ${MAX_TEMPLATE_LENGTH.toLocaleString("pt-BR")} caracteres (atual: ${body.length.toLocaleString("pt-BR")}).`);

  const re = /\[\[([^[\]]*)\]\]/g;
  let last = 0;
  for (const m of body.matchAll(re)) {
    if (m.index! > last) tokens.push({ type: "text", value: body.slice(last, m.index) });
    const raw = m[1];
    if (!raw.trim()) errors.push("Há um marcador vazio “[[ ]]”. Escolha um campo da lista ou apague.");
    const def = findPlaceholder(raw);
    if (def) used.set(def.key, def);
    else if (raw.trim()) unknown.add(raw.trim());
    tokens.push({ type: "marker", raw, def });
    last = m.index! + m[0].length;
  }
  if (last < body.length) tokens.push({ type: "text", value: body.slice(last) });

  for (const u of unknown) {
    const s = suggest(u);
    errors.push(`Marcador inválido “[[${u}]]”.${s ? ` Você quis dizer “${markerFor(s)}”?` : " Use um dos campos da lista."}`);
  }
  // Colchetes duplos soltos fora de um marcador válido (ex.: "[[nome]" ou "nome]]").
  const leftovers = tokens.filter((t): t is { type: "text"; value: string } => t.type === "text").map((t) => t.value).join("\u0000");
  if (/\[\[|\]\]/.test(leftovers) || /\[\[[^\]]*\[\[/.test(body)) errors.push("Há colchetes “[[” ou “]]” sem par. Cada marcador deve ser escrito assim: [[nome]].");

  if (!errors.length) {
    if (body.length > LONG_MESSAGE_WARNING) warnings.push(`Mensagem longa (${body.length.toLocaleString("pt-BR")} caracteres). Abordagens curtas costumam ser lidas até o fim.`);
    if (used.size === 0) warnings.push("Sem marcadores: a mensagem será igual para todos os perfis.");
  }
  return { tokens, errors, warnings, used: [...used.values()] };
}

// ─── Prévia ────────────────────────────────────────────────────────────────

/** Valor de um marcador para um perfil. `value` nulo = sem dado (com o motivo). */
export type PlaceholderValue =
  | { status: "ok"; value: string; note?: string }
  | { status: "missing"; reason: string }
  /** Marcador de IA: mostra em que dado REAL a IA vai se basear na Etapa C. */
  | { status: "ai_pending"; basis: string };

export type PreviewContext = { label: string; fictitious: boolean; values: Record<string, PlaceholderValue> };

export function exampleContext(): PreviewContext {
  return {
    label: "Exemplo fictício",
    fictitious: true,
    values: Object.fromEntries(PLACEHOLDERS.map((p) => [p.key, { status: "ok", value: p.example } as PlaceholderValue])),
  };
}

export type RenderedSegment = { type: "text"; value: string } | { type: "value"; key: string; value: PlaceholderValue };

export function renderPreview(body: string, ctx: PreviewContext) {
  const { tokens } = parseTemplate(body);
  const segments: RenderedSegment[] = tokens.map((t) =>
    t.type === "text" ? t : t.def ? { type: "value", key: t.def.key, value: ctx.values[t.def.key] ?? { status: "missing", reason: "Sem dado." } } : { type: "text", value: `[[${t.raw}]]` },
  );
  const missing = segments.filter((s): s is Extract<RenderedSegment, { type: "value" }> => s.type === "value" && s.value.status === "missing");
  return { segments, missing: [...new Map(missing.map((m) => [m.key, m])).values()] };
}
