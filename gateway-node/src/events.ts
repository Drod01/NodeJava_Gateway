import type { Queryable } from "./db.js";
import { HttpError } from "./errors.js";
import { eventKey, parseTelemetryEvent, type TelemetryEvent } from "./validation.js";

export interface EventStore {
  /** Returns the number of rows actually inserted (duplicates excluded). */
  insertBatch(events: TelemetryEvent[]): Promise<number>;
}

export const INSERT_EVENT_SQL = `
INSERT INTO ingest_events (event_id, well_id, observed_at, payload)
VALUES %VALUES%
ON CONFLICT (event_id) DO NOTHING
RETURNING event_id
`.trim();

/**
 * One round trip per batch. Values are bound, never interpolated, so a batch of
 * 500 events is 2000 parameters rather than 500 statements.
 */
export class PostgresEventStore implements EventStore {
  constructor(private readonly db: Queryable) {}

  async insertBatch(events: TelemetryEvent[]): Promise<number> {
    if (events.length === 0) {
      return 0;
    }

    const values: unknown[] = [];
    const tuples = events.map((event, index) => {
      const base = index * 4;
      values.push(eventKey(event), event.wellId, event.timestamp, JSON.stringify(event));
      return `($${base + 1}, $${base + 2}, $${base + 3}::timestamptz, $${base + 4}::jsonb)`;
    });

    const sql = INSERT_EVENT_SQL.replace("%VALUES%", tuples.join(", "));
    const rows = await this.db.query<{ event_id: string }>(sql, values);
    return rows.length;
  }
}

export interface IngestSummary {
  received: number;
  accepted: number;
  rejected: number;
  duplicates: number;
  reasons: string[];
}

/**
 * Validates and de-duplicates a batch before it becomes a row.
 *
 * Duplicate suppression happens twice on purpose: in-batch (a retry that repeats
 * an event inside the same request) and in-database (`ON CONFLICT DO NOTHING`
 * for a retry across requests). Both are reported separately so a flapping field
 * gateway is visible in the response instead of being silently absorbed.
 */
export class IngestService {
  constructor(
    private readonly store: EventStore,
    private readonly maxBatch = 500,
  ) {}

  async ingest(payload: unknown, now: Date = new Date()): Promise<IngestSummary> {
    const items = Array.isArray(payload) ? payload : [payload];
    if (items.length === 0) {
      throw new HttpError(400, "event batch is empty");
    }
    if (items.length > this.maxBatch) {
      throw new HttpError(413, `event batch exceeds ${this.maxBatch} items`);
    }

    const valid: TelemetryEvent[] = [];
    const reasons: string[] = [];
    const seen = new Set<string>();
    let rejected = 0;
    let duplicatesInBatch = 0;

    for (const item of items) {
      const result = parseTelemetryEvent(item, now);
      if (!result.ok) {
        rejected += 1;
        reasons.push(...result.reasons);
        continue;
      }

      const key = eventKey(result.event);
      if (seen.has(key)) {
        duplicatesInBatch += 1;
        continue;
      }

      seen.add(key);
      valid.push(result.event);
    }

    const inserted = await this.store.insertBatch(valid);
    return {
      received: items.length,
      accepted: inserted,
      rejected,
      duplicates: duplicatesInBatch + Math.max(0, valid.length - inserted),
      reasons: reasons.slice(0, 10),
    };
  }
}
