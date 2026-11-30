export const PERIODS = {
  "7d": { label: "7 dias", days: 7, bucket: "day" },
  "30d": { label: "30 dias", days: 30, bucket: "day" },
  "90d": { label: "90 dias", days: 90, bucket: "week" },
  "12m": { label: "12 meses", days: 365, bucket: "month" },
  all: { label: "Tudo", days: null, bucket: "month" },
} as const;

export type PeriodKey = keyof typeof PERIODS;
export type Bucket = "day" | "week" | "month";

export function parsePeriod(v: string | undefined | null): PeriodKey {
  return v && v in PERIODS ? (v as PeriodKey) : "30d";
}

export type ResolvedPeriod = {
  key: PeriodKey;
  from: Date | null;
  to: Date;
  prevFrom: Date | null;
  bucket: Bucket;
};

export function resolvePeriod(key: PeriodKey, now = new Date()): ResolvedPeriod {
  const p = PERIODS[key];
  if (p.days === null) return { key, from: null, to: now, prevFrom: null, bucket: p.bucket };
  const ms = p.days * 86_400_000;
  const from = new Date(now.getTime() - ms);
  return { key, from, to: now, prevFrom: new Date(from.getTime() - ms), bucket: p.bucket };
}
