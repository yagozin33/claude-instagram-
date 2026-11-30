import type { Database } from "@/db";
import { influencers } from "@/db/schema";
import { profileUrl } from "@/lib/domain/instagram";
import { CATEGORY_LABELS, LANGUAGE_LABELS, NICHE_LABELS, SOURCE_LABELS, STATUS_LABELS } from "@/lib/domain/labels";
import { buildInfluencerOrder, buildInfluencerWhere, type InfluencerFilters } from "./filters";
import { toCsv, toXlsx, type ExportColumn } from "./spreadsheet";

export const MAX_EXPORT_ROWS = 20_000;

const GENDER_LABELS = { female: "Feminino", male: "Masculino", other: "Outro", unknown: null } as const;

const COLUMNS: ExportColumn[] = [
  { header: "Username", width: 24 },
  { header: "URL do perfil", width: 38 },
  { header: "Nome", width: 24 },
  { header: "Status", width: 18 },
  { header: "Score IA", width: 10 },
  { header: "Categoria", width: 16 },
  { header: "Seguidores", width: 12, numFmt: "#,##0" },
  { header: "Engajamento (%)", width: 14, numFmt: "0.00" },
  { header: "Média de curtidas", width: 14, numFmt: "#,##0" },
  { header: "Média de comentários", width: 14, numFmt: "#,##0" },
  { header: "Posts por semana", width: 12, numFmt: "0.0" },
  { header: "Fonte das métricas", width: 22 },
  { header: "Métricas atualizadas em", width: 20 },
  { header: "Nicho principal", width: 16 },
  { header: "Nichos", width: 24 },
  { header: "País", width: 8 },
  { header: "Cidade", width: 18 },
  { header: "Idioma", width: 12 },
  { header: "Gênero", width: 12 },
  { header: "E-mail", width: 26 },
  { header: "Site", width: 28 },
  { header: "Tags", width: 24 },
  { header: "Origem", width: 22 },
  { header: "Dado de demonstração", width: 12 },
  { header: "Descoberto em", width: 20 },
  { header: "Rejeitado em", width: 20 },
];

const NOTES = [
  "Exportação da Prospecta.",
  "Células vazias = informação indisponível (não coletada ou não fornecida pela fonte). Nenhum valor é estimado.",
  "\"Fonte das métricas\" indica a origem de seguidores e engajamento: API oficial da Meta, planilha importada ou provedor licenciado.",
  "Engajamento (%) = (média de curtidas + média de comentários) ÷ seguidores × 100, calculado só com dados oficiais suficientes (≥ 3 posts).",
  "Este arquivo pode ser reimportado: os cabeçalhos são reconhecidos automaticamente.",
];

export async function exportInfluencers(db: Database, f: InfluencerFilters, format: "csv" | "xlsx") {
  const rows = await db
    .select()
    .from(influencers)
    .where(buildInfluencerWhere(f))
    .orderBy(...buildInfluencerOrder(f))
    .limit(MAX_EXPORT_ROWS + 1);
  if (rows.length > MAX_EXPORT_ROWS) throw new Error(`Mais de ${MAX_EXPORT_ROWS} perfis: refine os filtros para exportar.`);

  const xl = format === "xlsx";
  const date = (d: Date | null) => (d ? (xl ? d : d.toISOString()) : null);
  const data = rows.map((r) => [
    r.username,
    profileUrl(r.username),
    r.fullName,
    STATUS_LABELS[r.status],
    r.potentialScore,
    r.potentialCategory ? CATEGORY_LABELS[r.potentialCategory] : null,
    r.followersCount,
    r.engagementRate,
    r.avgLikes,
    r.avgComments,
    r.postsPerWeek,
    r.metricsSource ? SOURCE_LABELS[r.metricsSource] : null,
    date(r.metricsUpdatedAt),
    r.primaryNiche ? NICHE_LABELS[r.primaryNiche] : null,
    r.niches.map((n) => NICHE_LABELS[n]).join(", ") || null,
    r.country,
    r.city,
    r.language ? LANGUAGE_LABELS[r.language] : null,
    GENDER_LABELS[r.gender],
    r.publicEmail,
    r.website,
    r.tags.join(", ") || null,
    SOURCE_LABELS[r.source],
    r.isDemo ? "Sim" : "Não",
    date(r.discoveredAt),
    date(r.archivedAt),
  ]);

  const stamp = new Date().toISOString().slice(0, 10);
  const filename = `influenciadores-${stamp}.${format}`;
  const body = xl ? await toXlsx(COLUMNS, data, NOTES) : toCsv(COLUMNS, data);
  return {
    body,
    filename,
    count: rows.length,
    contentType: xl ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "text/csv; charset=utf-8",
  };
}
