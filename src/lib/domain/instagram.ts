/**
 * Regras de identificadores do Instagram.
 * Usernames: 1–30 caracteres, letras, números, "." e "_"; não começam/terminam
 * com "." e não têm ".." — e são case-insensitive.
 */
const USERNAME_RE = /^(?!.*\.\.)(?!\.)(?!.*\.$)[a-z0-9._]{1,30}$/;

export function normalizeUsername(input: string): string {
  let s = input.trim();
  // aceita URL de perfil: https://instagram.com/fulano/ ou instagram.com/fulano?igsh=...
  const url = s.match(/instagram\.com\/([^/?#\s]+)/i);
  if (url) s = url[1];
  return s.replace(/^@+/, "").trim().toLowerCase();
}

export function isValidUsername(username: string): boolean {
  return USERNAME_RE.test(username);
}

/** Normaliza e valida; lança erro com mensagem amigável em português. */
export function parseUsername(input: string): string {
  const u = normalizeUsername(input);
  if (!isValidUsername(u)) {
    throw new InvalidUsernameError(input);
  }
  return u;
}

export class InvalidUsernameError extends Error {
  constructor(public readonly input: string) {
    super(`Username do Instagram inválido: "${input}"`);
    this.name = "InvalidUsernameError";
  }
}

/** Hashtags: remove "#", espaços e converte para minúsculas. Aceita letras com acento. */
export function normalizeHashtag(input: string): string {
  return input.trim().replace(/^#+/, "").replace(/\s+/g, "").toLowerCase();
}

const HASHTAG_RE = /^[\p{L}\p{N}_]{1,100}$/u;

export function isValidHashtag(tag: string): boolean {
  return HASHTAG_RE.test(tag) && !/^\d+$/.test(tag);
}

/** Divide um texto colado ("#a #b, c\nd") em hashtags únicas e válidas. */
export function parseHashtagList(text: string): { valid: string[]; invalid: string[] } {
  const parts = text
    .split(/[\s,;]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const valid = new Set<string>();
  const invalid: string[] = [];
  for (const p of parts) {
    const t = normalizeHashtag(p);
    if (t && isValidHashtag(t)) valid.add(t);
    else invalid.push(p);
  }
  return { valid: [...valid], invalid };
}

/** Extrai @menções válidas de uma legenda (fonte de candidatos na descoberta por hashtag). */
export function extractMentions(caption: string | null | undefined): string[] {
  if (!caption) return [];
  const out = new Set<string>();
  for (const m of caption.matchAll(/(?:^|[^\w.@])@([A-Za-z0-9._]{1,30})/g)) {
    const u = m[1].replace(/\.+$/, "").toLowerCase();
    if (isValidUsername(u)) out.add(u);
  }
  return [...out];
}

export function extractHashtags(caption: string | null | undefined): string[] {
  if (!caption) return [];
  const out = new Set<string>();
  for (const m of caption.matchAll(/#([\p{L}\p{N}_]+)/gu)) {
    const t = m[1].toLowerCase();
    if (isValidHashtag(t)) out.add(t);
  }
  return [...out];
}

export function profileUrl(username: string) {
  return `https://www.instagram.com/${username}/`;
}

/** Link oficial que abre a conversa no Instagram para envio MANUAL. */
export function directMessageUrl(username: string) {
  return `https://ig.me/m/${username}`;
}

/**
 * E-mail comercial publicado na bio (dado público). Retorna o primeiro e-mail
 * válido em minúsculas, ou null. Não adivinha nem completa nada.
 */
export function extractEmail(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}/);
  if (!m) return null;
  const email = m[0].replace(/\.+$/, "").toLowerCase();
  return /\.(png|jpe?g|gif|webp)$/.test(email) ? null : email;
}
