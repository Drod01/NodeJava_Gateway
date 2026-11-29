import type { Queryable } from "./db.js";

/** Port for the forecast inputs, so route tests need no database. */
export interface RateSource {
  recentRates(wellId: string, limit: number): Promise<number[]>;
}

export const RATE_SQL = `
SELECT avg_flow_bbl
FROM production_windows
WHERE well_id = $1
ORDER BY window_start DESC
LIMIT $2
`.trim();

interface RateRow {
  avg_flow_bbl: string | number;
}

export class PostgresRateSource implements RateSource {
  constructor(private readonly db: Queryable) {}

  async recentRates(wellId: string, limit: number): Promise<number[]> {
    const rows = await this.db.query<RateRow>(RATE_SQL, [
      wellId,
      Math.min(Math.max(Math.trunc(limit), 1), 5_000),
    ]);
    // SQL returns newest first; the decline model needs chronological order.
    return rows
      .map((row) => Number(row.avg_flow_bbl))
      .filter((rate) => Number.isFinite(rate))
      .reverse();
  }
}
