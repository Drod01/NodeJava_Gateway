import assert from "node:assert/strict";
import { test } from "node:test";
import type { Queryable } from "../src/db.js";
import { IngestService, PostgresEventStore } from "../src/events.js";
import { HttpError } from "../src/errors.js";
import type { TelemetryEvent } from "../src/validation.js";

const now = new Date("2026-06-01T01:00:00Z");

function event(wellId = "W-0001", minute = 0): TelemetryEvent {
  return {
    wellId,
    timestamp: new Date(Date.UTC(2026, 5, 1, 0, minute)).toISOString(),
    pressurePsi: 1800,
    tempF: 148,
    flowBbl: 700,
    source: "scada",
  };
}

const wire = (wellId = "W-0001", minute = 0): Record<string, unknown> => ({
  well_id: wellId,
  ts: new Date(Date.UTC(2026, 5, 1, 0, minute)).toISOString(),
  pressure_psi: 1800,
  temp_f: 148,
  flow_bbl: 700,
});

class CountingStore {
  inserted: TelemetryEvent[] = [];

  async insertBatch(events: TelemetryEvent[]): Promise<number> {
    this.inserted.push(...events);
    return events.length;
  }
}

test("ingests a batch and reports accepted counts", async () => {
  const store = new CountingStore();
  const service = new IngestService(store);

  const summary = await service.ingest([wire("W-0001", 0), wire("W-0002", 0)], now);

  assert.deepEqual(summary, {
    received: 2,
    accepted: 2,
    rejected: 0,
    duplicates: 0,
    reasons: [],
  });
  assert.equal(store.inserted.length, 2);
});

test("in-batch duplicates are suppressed and reported", async () => {
  const service = new IngestService(new CountingStore());

  const summary = await service.ingest([wire("W-0001", 0), wire("W-0001", 0)], now);

  assert.equal(summary.accepted, 1);
  assert.equal(summary.duplicates, 1);
});

test("database duplicates are reported as duplicates rather than accepted", async () => {
  const service = new IngestService({
    insertBatch: async () => 1,
  });

  const summary = await service.ingest([wire("W-0001", 0), wire("W-0001", 1)], now);

  assert.equal(summary.received, 2);
  assert.equal(summary.accepted, 1);
  assert.equal(summary.duplicates, 1);
});

test("rejections carry reasons and do not reach the store", async () => {
  const store = new CountingStore();
  const service = new IngestService(store);

  const summary = await service.ingest(
    [{ ...wire("W-0001"), pressure_psi: 99_999 }, wire("W-0002", 1)],
    now,
  );

  assert.equal(summary.rejected, 1);
  assert.equal(summary.accepted, 1);
  assert.ok(summary.reasons[0]?.startsWith("pressure_out_of_range"));
  assert.equal(store.inserted.length, 1);
});

test("empty and oversized batches are client errors", async () => {
  const service = new IngestService(new CountingStore(), 2);

  await assert.rejects(() => service.ingest([], now), (error: unknown) => {
    assert.ok(error instanceof HttpError);
    assert.equal(error.status, 400);
    return true;
  });

  await assert.rejects(
    () => service.ingest([wire(), wire("W-0002"), wire("W-0003")], now),
    (error: unknown) => {
      assert.ok(error instanceof HttpError);
      assert.equal(error.status, 413);
      return true;
    },
  );
});

test("batch insert binds every value and never interpolates payloads", async () => {
  let capturedSql = "";
  let capturedValues: unknown[] = [];
  const db = {
    query: async (sql: string, values: unknown[] = []) => {
      capturedSql = sql;
      capturedValues = values;
      return [{ event_id: "x" }];
    },
  } as unknown as Queryable;

  const inserted = await new PostgresEventStore(db).insertBatch([event(), event("W-0002", 1)]);

  assert.equal(inserted, 1);
  assert.match(capturedSql, /ON CONFLICT \(event_id\) DO NOTHING/);
  assert.match(capturedSql, /\$1, \$2, \$3::timestamptz, \$4::jsonb/);
  assert.match(capturedSql, /\$8::jsonb/);
  assert.equal(capturedValues.length, 8);
  assert.equal(capturedValues[0], "W-0001|2026-06-01T00:00:00.000Z");
});
