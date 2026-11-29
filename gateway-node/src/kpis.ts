import type { Queryable } from "./db.js";

export interface Kpi {
  wellId: string;
  name: string;
  basin: string;
  volumeBbl: number;
  avgFlowBpd: number;
  coverageRatio: number;
  windows: number;
}

/**
 * One set-based query instead of N+1 per-well reads. The LEFT JOIN keeps wells
 * with no recent production in the result, which is exactly the case an
 * operator needs to see (a well that stopped reporting) rather than one that
 * silently disappears from the dashboard.
 */
export const KPI_SQL = `
SELECT
    w.well_id,
    w.name,
    w.basin,
    COALESCE(SUM(pw.total_volume_bbl), 0) AS volume_bbl,
    COALESCE(AVG(pw.avg_flow_bbl), 0) AS avg_flow_bpd,
    COALESCE(
        AVG(pw.sample_count::float8 / NULLIF(pw.expected_samples, 0)),
        0
    ) AS coverage_ratio,
    COUNT(pw.window_start) AS windows
FROM wells w
LEFT JOIN production_windows pw
       ON pw.well_id = w.well_id
      AND pw.window_start >= now() - ($1::int * INTERVAL '1 day')
GROUP BY w.well_id, w.name, w.basin
ORDER BY volume_bbl DESC, w.well_id
LIMIT $2
`.trim();

export interface KpiRow {
  well_id: string;
  name: string;
  basin: string;
  volume_bbl: string | number;
  avg_flow_bpd: string | number;
  coverage_ratio: string | number | null;
  windows: string | number;
}

function toNumber(value: string | number | null | undefined, fallback = 0): number {
  if (value === null || value === undefined) {
    return fallback;
  }
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function parseKpis(rows: KpiRow[]): Kpi[] {
  return rows.map((row) => ({
    wellId: row.well_id,
    name: row.name,
    basin: row.basin,
    volumeBbl: Number(toNumber(row.volume_bbl).toFixed(3)),
    avgFlowBpd: Number(toNumber(row.avg_flow_bpd).toFixed(2)),
    coverageRatio: Number(toNumber(row.coverage_ratio).toFixed(4)),
    windows: Math.trunc(toNumber(row.windows)),
  }));
}

export class KpiService {
  constructor(private readonly db: Queryable) {}

  async getKpis(days: number, limit: number): Promise<Kpi[]> {
    const safeDays = Math.min(Math.max(Math.trunc(days), 1), 365);
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 500);
    const rows = await this.db.query<KpiRow>(KPI_SQL, [safeDays, safeLimit]);
    return parseKpis(rows);
  }
}
