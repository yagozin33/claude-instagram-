import { sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db";
import type { Bucket, ResolvedPeriod } from "./period";

/**
 * Métricas do painel. Todas as consultas:
 *  - ignoram registros obsoletos/arquivados;
 *  - excluem dados de demonstração, a menos que `includeDemo` seja true;
 *  - nunca estimam valores: sem dados → null/0.
 *
 * Definições (documentadas também no README):
 *  - Contatado: primeiro evento `message_sent`/`follow_up_sent` OU status ≥ "Contatado".
 *  - Respondeu: evento `reply_received` OU status Respondeu/Interessado/Não interessado/Parceria.
 *  - Taxa de resposta: dos contatados no período, quantos responderam (em qualquer momento depois).
 */

export type DashboardOptions = { includeDemo: boolean; timezone: string };

const APPROVED_PLUS = sql`('approved','message_generated','awaiting_send','contacted','follow_up_required','replied','interested','not_interested','partnership_closed')`;
const CONTACTED_PLUS = sql`('contacted','follow_up_required','replied','interested','not_interested','partnership_closed')`;
const REPLIED_PLUS = sql`('replied','interested','not_interested','partnership_closed')`;

function baseCte(includeDemo: boolean): SQL {
  return sql`base AS (
    SELECT id, discovered_at FROM influencers
    WHERE NOT username_stale AND archived_at IS NULL AND (${includeDemo}::boolean OR NOT is_demo)
  ),
  contact AS (
    SELECT x.influencer_id, min(x.t) AS first_contact FROM (
      SELECT influencer_id, occurred_at AS t FROM contact_events WHERE type IN ('message_sent','follow_up_sent')
      UNION ALL
      SELECT influencer_id, created_at FROM status_history WHERE to_status IN ${CONTACTED_PLUS}
    ) x JOIN base b ON b.id = x.influencer_id GROUP BY x.influencer_id
  ),
  reply AS (
    SELECT x.influencer_id, min(x.t) AS first_reply FROM (
      SELECT influencer_id, occurred_at AS t FROM contact_events WHERE type = 'reply_received'
      UNION ALL
      SELECT influencer_id, created_at FROM status_history WHERE to_status IN ${REPLIED_PLUS}
    ) x JOIN base b ON b.id = x.influencer_id GROUP BY x.influencer_id
  )`;
}

const inRange = (col: SQL, from: Date | null, to: Date) =>
  from ? sql`${col} >= ${from.toISOString()}::timestamptz AND ${col} < ${to.toISOString()}::timestamptz` : sql`${col} < ${to.toISOString()}::timestamptz`;

export type Kpis = {
  discovered: number;
  analyzed: number;
  highPotential: number;
  approved: number;
  messagesGenerated: number;
  contacted: number;
  replied: number;
  responseRate: number | null;
  partnerships: number;
};

export async function getKpis(db: Database, from: Date | null, to: Date, opts: DashboardOptions): Promise<Kpis> {
  const [r] = await db.execute<Omit<Kpis, "responseRate">>(sql`
    WITH ${baseCte(opts.includeDemo)}
    SELECT
      (SELECT count(*) FROM base WHERE ${inRange(sql`discovered_at`, from, to)})::int AS "discovered",
      (SELECT count(DISTINCT a.influencer_id) FROM ai_analyses a JOIN base b ON b.id = a.influencer_id
        WHERE ${inRange(sql`a.created_at`, from, to)})::int AS "analyzed",
      (SELECT count(*) FROM influencers i JOIN base b ON b.id = i.id
        WHERE i.potential_category = 'high' AND ${inRange(sql`i.last_analyzed_at`, from, to)})::int AS "highPotential",
      (SELECT count(DISTINCT sh.influencer_id) FROM status_history sh JOIN base b ON b.id = sh.influencer_id
        WHERE sh.to_status IN ${APPROVED_PLUS} AND ${inRange(sql`sh.created_at`, from, to)})::int AS "approved",
      (SELECT count(*) FROM outreach_messages m JOIN base b ON b.id = m.influencer_id
        WHERE ${inRange(sql`m.created_at`, from, to)})::int AS "messagesGenerated",
      (SELECT count(*) FROM contact WHERE ${inRange(sql`first_contact`, from, to)})::int AS "contacted",
      (SELECT count(*) FROM contact c JOIN reply r ON r.influencer_id = c.influencer_id AND r.first_reply >= c.first_contact
        WHERE ${inRange(sql`c.first_contact`, from, to)})::int AS "replied",
      (SELECT count(DISTINCT sh.influencer_id) FROM status_history sh JOIN base b ON b.id = sh.influencer_id
        WHERE sh.to_status = 'partnership_closed' AND ${inRange(sql`sh.created_at`, from, to)})::int AS "partnerships"
  `);
  return { ...r, responseRate: r.contacted > 0 ? Math.round((r.replied / r.contacted) * 1000) / 10 : null };
}

export type ActivityPoint = { bucket: string; discovered: number; analyzed: number; contacted: number; replied: number };

export async function getActivitySeries(
  db: Database,
  period: ResolvedPeriod,
  opts: DashboardOptions,
): Promise<ActivityPoint[]> {
  const unit = sql.raw(`'${period.bucket satisfies Bucket}'`);
  const step = sql.raw(`'1 ${period.bucket}'`);
  const tz = opts.timezone;
  const to = period.to.toISOString();
  // "Tudo": começa no registro mais antigo (no máximo 24 meses para manter o gráfico legível).
  const fromExpr = period.from
    ? sql`${period.from.toISOString()}::timestamptz`
    : sql`GREATEST(COALESCE((SELECT min(discovered_at) FROM base), ${to}::timestamptz), ${to}::timestamptz - interval '24 months')`;
  const local = (col: SQL) => sql`date_trunc(${unit}, ${col} AT TIME ZONE ${tz})`;

  const rows = await db.execute<ActivityPoint>(sql`
    WITH ${baseCte(opts.includeDemo)},
    buckets AS (
      SELECT generate_series(${local(fromExpr)}, ${local(sql`${to}::timestamptz`)}, ${step}::interval) AS b
    ),
    d AS (SELECT ${local(sql`discovered_at`)} AS b, count(*) n FROM base GROUP BY 1),
    a AS (SELECT ${local(sql`a.created_at`)} AS b, count(DISTINCT a.influencer_id) n
          FROM ai_analyses a JOIN base x ON x.id = a.influencer_id GROUP BY 1),
    c AS (SELECT ${local(sql`first_contact`)} AS b, count(*) n FROM contact GROUP BY 1),
    r AS (SELECT ${local(sql`r.first_reply`)} AS b, count(*) n FROM reply r
          JOIN contact c ON c.influencer_id = r.influencer_id AND r.first_reply >= c.first_contact GROUP BY 1)
    SELECT to_char(buckets.b, 'YYYY-MM-DD') AS "bucket",
      COALESCE(d.n, 0)::int AS "discovered", COALESCE(a.n, 0)::int AS "analyzed",
      COALESCE(c.n, 0)::int AS "contacted", COALESCE(r.n, 0)::int AS "replied"
    FROM buckets
    LEFT JOIN d ON d.b = buckets.b LEFT JOIN a ON a.b = buckets.b
    LEFT JOIN c ON c.b = buckets.b LEFT JOIN r ON r.b = buckets.b
    ORDER BY buckets.b
  `);
  return [...rows];
}

export type FunnelStage = { key: string; label: string; count: number };

/** Dos perfis descobertos no período, quantos chegaram a cada etapa (em qualquer momento). */
export async function getFunnel(db: Database, from: Date | null, to: Date, opts: DashboardOptions): Promise<FunnelStage[]> {
  const [r] = await db.execute<Record<string, number>>(sql`
    WITH ${baseCte(opts.includeDemo)},
    cohort AS (SELECT id FROM base WHERE ${inRange(sql`discovered_at`, from, to)}),
    reached AS (
      SELECT c.id,
        EXISTS (SELECT 1 FROM ai_analyses a WHERE a.influencer_id = c.id) AS analyzed,
        EXISTS (SELECT 1 FROM status_history s WHERE s.influencer_id = c.id AND s.to_status IN ${APPROVED_PLUS}) AS approved,
        EXISTS (SELECT 1 FROM outreach_messages m WHERE m.influencer_id = c.id)
          OR EXISTS (SELECT 1 FROM status_history s WHERE s.influencer_id = c.id AND s.to_status IN ('message_generated','awaiting_send','contacted','follow_up_required','replied','interested','not_interested','partnership_closed')) AS messaged,
        EXISTS (SELECT 1 FROM contact x WHERE x.influencer_id = c.id) AS contacted,
        EXISTS (SELECT 1 FROM reply x WHERE x.influencer_id = c.id) AS replied,
        EXISTS (SELECT 1 FROM status_history s WHERE s.influencer_id = c.id AND s.to_status IN ('interested','partnership_closed')) AS interested,
        EXISTS (SELECT 1 FROM status_history s WHERE s.influencer_id = c.id AND s.to_status = 'partnership_closed') AS closed
      FROM cohort c
    )
    SELECT count(*)::int AS discovered,
      count(*) FILTER (WHERE analyzed)::int AS analyzed,
      count(*) FILTER (WHERE approved)::int AS approved,
      count(*) FILTER (WHERE messaged)::int AS messaged,
      count(*) FILTER (WHERE contacted)::int AS contacted,
      count(*) FILTER (WHERE replied)::int AS replied,
      count(*) FILTER (WHERE interested)::int AS interested,
      count(*) FILTER (WHERE closed)::int AS closed
    FROM reached
  `);
  const labels: [string, string][] = [
    ["discovered", "Descobertos"],
    ["analyzed", "Analisados"],
    ["approved", "Aprovados"],
    ["messaged", "Mensagem gerada"],
    ["contacted", "Contatados"],
    ["replied", "Responderam"],
    ["interested", "Interessados"],
    ["closed", "Parceria fechada"],
  ];
  return labels.map(([key, label]) => ({ key, label, count: r[key] ?? 0 }));
}

export type StylePerformance = {
  style: "professional" | "casual" | "strategic";
  generated: number;
  selected: number;
  sent: number;
  replied: number;
  responseRate: number | null;
};

/** Desempenho de cada variação de mensagem: geradas, escolhidas, enviadas e respondidas. */
export async function getStylePerformance(
  db: Database,
  from: Date | null,
  to: Date,
  opts: DashboardOptions,
): Promise<StylePerformance[]> {
  const rows = await db.execute<Omit<StylePerformance, "responseRate">>(sql`
    WITH ${baseCte(opts.includeDemo)},
    styles(style) AS (VALUES ('professional'::message_style), ('casual'::message_style), ('strategic'::message_style)),
    gen AS (
      SELECT m.style, count(*) AS generated, count(*) FILTER (WHERE m.is_selected) AS selected
      FROM outreach_messages m JOIN base b ON b.id = m.influencer_id
      WHERE ${inRange(sql`m.created_at`, from, to)} GROUP BY m.style
    ),
    sends AS (
      SELECT DISTINCT ON (e.influencer_id, m.style) m.style, e.influencer_id, e.occurred_at
      FROM contact_events e
      JOIN outreach_messages m ON m.id = e.message_id
      JOIN base b ON b.id = e.influencer_id
      WHERE e.type = 'message_sent' AND ${inRange(sql`e.occurred_at`, from, to)}
      ORDER BY e.influencer_id, m.style, e.occurred_at
    ),
    perf AS (
      SELECT s.style, count(*) AS sent,
        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM reply r WHERE r.influencer_id = s.influencer_id AND r.first_reply >= s.occurred_at)) AS replied
      FROM sends s GROUP BY s.style
    )
    SELECT st.style::text AS "style",
      COALESCE(g.generated, 0)::int AS "generated", COALESCE(g.selected, 0)::int AS "selected",
      COALESCE(p.sent, 0)::int AS "sent", COALESCE(p.replied, 0)::int AS "replied"
    FROM styles st LEFT JOIN gen g ON g.style = st.style LEFT JOIN perf p ON p.style = st.style
  `);
  return rows.map((r) => ({ ...r, responseRate: r.sent > 0 ? Math.round((r.replied / r.sent) * 1000) / 10 : null }));
}

export type Distribution = { key: string; count: number }[];

/** Retrato da base atual (independente do período). */
export async function getDistributions(db: Database, opts: DashboardOptions) {
  const demo = sql`(${opts.includeDemo}::boolean OR NOT is_demo) AND NOT username_stale AND archived_at IS NULL`;
  const [niches, scores, statuses, countries] = await Promise.all([
    db.execute<{ key: string; count: number }>(sql`
      SELECT COALESCE(primary_niche::text, 'unclassified') AS key, count(*)::int AS count
      FROM influencers WHERE ${demo} GROUP BY 1 ORDER BY 2 DESC`),
    db.execute<{ key: string; count: number }>(sql`
      SELECT LEAST(potential_score / 10, 9)::text AS key, count(*)::int AS count
      FROM influencers WHERE ${demo} AND potential_score IS NOT NULL GROUP BY 1`),
    db.execute<{ key: string; count: number }>(sql`
      SELECT status::text AS key, count(*)::int AS count FROM influencers WHERE ${demo} GROUP BY 1`),
    db.execute<{ key: string; count: number }>(sql`
      SELECT COALESCE(country, 'unknown') AS key, count(*)::int AS count
      FROM influencers WHERE ${demo} GROUP BY 1 ORDER BY 2 DESC`),
  ]);
  return { niches: [...niches], scores: [...scores], statuses: [...statuses], countries: [...countries] };
}

export type ActivityItem = {
  kind: "status" | "contact" | "analysis" | "search";
  at: Date;
  username: string | null;
  influencerId: string | null;
  isDemo: boolean;
  detail: string;
  extra: string | null;
};

/** Histórico recente de atividade de prospecção. */
export async function getRecentActivity(db: Database, opts: DashboardOptions, limit = 15): Promise<ActivityItem[]> {
  const rows = await db.execute<ActivityItem & { at: string }>(sql`
    WITH ${baseCte(opts.includeDemo)}
    SELECT * FROM (
      SELECT 'status' AS kind, s.created_at AS at, i.username, i.id AS "influencerId", i.is_demo AS "isDemo",
             s.to_status::text AS detail, s.from_status::text AS extra
      FROM status_history s JOIN base b ON b.id = s.influencer_id JOIN influencers i ON i.id = s.influencer_id
      UNION ALL
      SELECT 'contact', e.occurred_at, i.username, i.id, i.is_demo, e.type::text, e.channel::text
      FROM contact_events e JOIN base b ON b.id = e.influencer_id JOIN influencers i ON i.id = e.influencer_id
      UNION ALL
      SELECT 'analysis', a.created_at, i.username, i.id, i.is_demo, a.category::text, a.score::text
      FROM ai_analyses a JOIN base b ON b.id = a.influencer_id JOIN influencers i ON i.id = a.influencer_id
      UNION ALL
      SELECT 'search', s.created_at, NULL, NULL, false, s.status::text, s.name FROM search_sessions s
    ) feed ORDER BY at DESC LIMIT ${limit}
  `);
  return rows.map((r) => ({ ...r, at: new Date(r.at) }));
}

export async function hasDemoData(db: Database) {
  const [r] = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM influencers WHERE is_demo`);
  return r.n > 0;
}
