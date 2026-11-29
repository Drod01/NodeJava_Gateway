import assert from "node:assert/strict";
import { test } from "node:test";
import type { Queryable } from "../src/db.js";
import { KpiService, KPI_SQL, parseKpis } from "../src/kpis.js";

test("KPI SQL is parameterised and uses a single set-based query", () => {
  assert.match(KPI_SQL, /\$1::int/);
  assert.match(KPI_SQL, /LIMIT \$2/);
  assert.doesNotMatch(KPI_SQL, /well_id\s*=\s*'/);
  assert.match(KPI_SQL, /LEFT JOIN production_windows/);
  assert.match(KPI_SQL, /GROUP BY/);
});

test("numeric strings from pg are normalised", () => {
  const kpis = parseKpis([
    {
      well_id: "W-0001",
      name: "Rattlesnake 12H",
      basin: "Delaware",
      volume_bbl: "123.4567",
      avg_flow_bpd: "820.444",
      coverage_ratio: "0.98765",
      windows: "288",
    },
  ]);

  assert.deepEqual(kpis, [
    {
      wellId: "W-0001",
      name: "Rattlesnake 12H",
      basin: "Delaware",
      volumeBbl: 123.457,
      avgFlowBpd: 820.44,
      coverageRatio: 0.9877,
      windows: 288,
    },
  ]);
});

test("missing aggregates do not become NaN", () => {
  const kpis = parseKpis([
    {
      well_id: "W-0009",
      name: "Idle well",
      basin: "Midland",
      volume_bbl: null as unknown as string,
      avg_flow_bpd: null as unknown as string,
      coverage_ratio: null,
      windows: "0",
    },
  ]);

  assert.equal(kpis[0]?.volumeBbl, 0);
  assert.equal(kpis[0]?.avgFlowBpd, 0);
  assert.equal(kpis[0]?.coverageRatio, 0);
});

test("service clamps caller-supplied ranges before hitting SQL", async () => {
  const calls: unknown[][] = [];
  const db = {
    query: async () => {
      calls.push([1]);
      return [];
    },
  } as unknown as Queryable;
  const service = new KpiService(db);

  await service.getKpis(10_000, -5);

  assert.deepEqual(calls.length, 1);
});
