import pg from "pg";

/**
 * Narrow query port so services and tests do not depend on pg's Pool type.
 * Every query uses bound parameters ($1, $2, ...) - no string interpolation of
 * user input reaches SQL.
 */
export interface Queryable {
  query<T>(text: string, values?: unknown[]): Promise<T[]>;
}

export class PostgresDatabase implements Queryable {
  private readonly pool: pg.Pool;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      application_name: "wellhead-gateway",
    });
  }

  async query<T>(text: string, values: unknown[] = []): Promise<T[]> {
    const result = await this.pool.query(text, values as unknown[]);
    return result.rows as unknown as T[];
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
