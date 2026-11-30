/** Campos importáveis (módulo sem dependências de servidor — usado também no navegador). */
export const IMPORT_FIELDS = {
  username: { label: "Username / URL do Instagram", required: true },
  fullName: { label: "Nome" },
  followers: { label: "Seguidores" },
  engagementRate: { label: "Engajamento (%)" },
  avgLikes: { label: "Média de curtidas" },
  avgComments: { label: "Média de comentários" },
  primaryNiche: { label: "Nicho" },
  niches: { label: "Nichos adicionais" },
  country: { label: "País" },
  city: { label: "Cidade" },
  language: { label: "Idioma" },
  gender: { label: "Gênero" },
  publicEmail: { label: "E-mail" },
  website: { label: "Site" },
  tags: { label: "Tags" },
  notes: { label: "Observações" },
  status: { label: "Status" },
} as const;
export type ImportField = keyof typeof IMPORT_FIELDS;
export type ColumnMapping = Partial<Record<ImportField, number>>;
