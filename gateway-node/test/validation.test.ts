import assert from "node:assert/strict";
import { test } from "node:test";
import { eventKey, parseTelemetryEvent } from "../src/validation.js";

const now = new Date("2026-06-01T01:00:00Z");

const payload = {
  well_id: "W-0001",
  ts: "2026-06-01T00:00:00+00:00",
  pressure_psi: 1845.174,
  temp_f: 148.348,
  flow_bbl: 816.2,
  source: "simulated-scada",
};

test("accepts the producer contract and normalises it", () => {
  const result = parseTelemetryEvent(payload, now);

  assert.equal(result.ok, true);
  if (!result.ok) {
    return;
  }
  assert.equal(result.event.wellId, "W-0001");
  assert.equal(result.event.timestamp, "2026-06-01T00:00:00.000Z");
  assert.equal(result.event.flowBbl, 816.2);
  assert.equal(eventKey(result.event), "W-0001|2026-06-01T00:00:00.000Z");
});

test("accepts camelCase aliases so internal callers are not forced into the wire shape", () => {
  const result = parseTelemetryEvent(
    { wellId: "W-0002", timestamp: "2026-06-01T00:00:00Z", pressurePsi: 1500, tempF: 150, flowBbl: 400 },
    now,
  );

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.event.wellId, "W-0002");
    assert.equal(result.event.source, "scada");
  }
});

test("reports every violation at once", () => {
  const result = parseTelemetryEvent(
    { ...payload, pressure_psi: 99_000, temp_f: 900, flow_bbl: -1 },
    now,
  );

  assert.equal(result.ok, false);
  if (result.ok) {
    return;
  }
  assert.equal(result.reasons.length, 3);
  assert.ok(result.reasons.some((reason) => reason.startsWith("pressure_out_of_range")));
  assert.ok(result.reasons.some((reason) => reason.startsWith("temp_out_of_range")));
  assert.ok(result.reasons.some((reason) => reason.startsWith("flow_out_of_range")));
});

test("rejects bad well ids, timestamps and future data", () => {
  const badId = parseTelemetryEvent({ ...payload, well_id: "bad id!" }, now);
  const badTimestamp = parseTelemetryEvent({ ...payload, ts: "not-a-date" }, now);
  const future = parseTelemetryEvent({ ...payload, ts: "2026-06-02T00:00:00Z" }, now);

  assert.equal(badId.ok, false);
  assert.equal(badTimestamp.ok, false);
  assert.equal(future.ok, false);
  if (!future.ok) {
    assert.deepEqual(future.reasons, ["timestamp_in_future"]);
  }
});

test("rejects non-numeric and non-object payloads", () => {
  const nan = parseTelemetryEvent({ ...payload, flow_bbl: "abc" }, now);
  const scalar = parseTelemetryEvent("event", now);
  const array = parseTelemetryEvent([payload], now);

  assert.equal(nan.ok, false);
  assert.equal(scalar.ok, false);
  assert.equal(array.ok, false);
});
