import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createHandler, type AppDependencies } from "../src/app.js";
import type { Queryable } from "../src/db.js";
import { IngestService } from "../src/events.js";
import { ForecastClient, type Forecast } from "../src/forecastClient.js";
import { KpiService } from "../src/kpis.js";
import type { RateSource } from "../src/rates.js";

const forecast: Forecast = {
  wellId: "W-0001",
  modelVersion: "arps-exponential-v1",
  startDate: "2026-06-01",
  qiBpd: 900,
  diPerDay: 0.01,
  rSquared: 0.99,
  monthlyDeclinePct: 25.9,
  pointsUsed: 24,
  points: [{ date: "2026-06-02", p10Bbl: 800, p50Bbl: 890, p90Bbl: 980 }],
};

const kpiRow = {
  well_id: "W-0001",
  name: "Rattlesnake 12H",
  basin: "Delaware",
  volume_bbl: "12.5",
  avg_flow_bpd: "820.4",
  coverage_ratio: "1",
  windows: "288",
};

interface Harness {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startApp(options: { rates?: number[] } = {}): Promise<Harness> {
  const db = { query: async () => [kpiRow] } as unknown as Queryable;
  const rates: RateSource = {
    recentRates: async () => options.rates ?? [900, 890, 880, 870, 860],
  };
  const fakeFetch = (async () =>
    new Response(JSON.stringify(forecast), { status: 200 })) as typeof fetch;

  const deps: AppDependencies = {
    ingest: new IngestService({
      insertBatch: async (events) => events.length,
    }),
    kpis: new KpiService(db),
    forecasts: new ForecastClient("http://forecast", 500, fakeFetch),
    rates,
  };

  const handler = createHandler(deps);
  const server = createServer((req, res) => {
    void handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const wireEvent = (minute = 0): Record<string, unknown> => ({
  well_id: "W-0001",
  ts: new Date(Date.UTC(2026, 5, 1, 0, minute, 1)).toISOString(),
  pressure_psi: 1800,
  temp_f: 148,
  flow_bbl: 700,
});

test("GET /health", async () => {
  const app = await startApp();
  try {
    const response = await fetch(`${app.baseUrl}/health`);
    const body = (await response.json()) as { status: string; service: string };

    assert.equal(response.status, 200);
    assert.equal(body.status, "ok");
    assert.equal(body.service, "wellhead-gateway");
  } finally {
    await app.close();
  }
});

test("POST /api/events accepts a batch", async () => {
  const app = await startApp();
  try {
    const response = await fetch(`${app.baseUrl}/api/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify([wireEvent(0), wireEvent(1)]),
    });
    const body = (await response.json()) as { accepted: number; duplicates: number };

    assert.equal(response.status, 202);
    assert.equal(body.accepted, 2);
    assert.equal(body.duplicates, 0);
  } finally {
    await app.close();
  }
});

test("POST /api/events rejects malformed bodies", async () => {
  const app = await startApp();
  try {
    const invalidJson = await fetch(`${app.baseUrl}/api/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });
    const empty = await fetch(`${app.baseUrl}/api/events`, { method: "POST" });

    assert.equal(invalidJson.status, 400);
    assert.equal(empty.status, 400);
  } finally {
    await app.close();
  }
});

test("GET /api/kpis returns mapped rows", async () => {
  const app = await startApp();
  try {
    const response = await fetch(`${app.baseUrl}/api/kpis?days=7&limit=10`);
    const body = (await response.json()) as {
      count: number;
      days: number;
      kpis: Array<{ wellId: string; volumeBbl: number }>;
    };

    assert.equal(response.status, 200);
    assert.equal(body.days, 7);
    assert.equal(body.count, 1);
    assert.equal(body.kpis[0]?.wellId, "W-0001");
    assert.equal(body.kpis[0]?.volumeBbl, 12.5);
  } finally {
    await app.close();
  }
});

test("GET forecast returns the model output", async () => {
  const app = await startApp();
  try {
    const response = await fetch(`${app.baseUrl}/api/wells/W-0001/forecast?days=7`);
    const body = (await response.json()) as Forecast;

    assert.equal(response.status, 200);
    assert.equal(body.modelVersion, "arps-exponential-v1");
    assert.equal(body.points.length, 1);
  } finally {
    await app.close();
  }
});

test("GET forecast with too little history is a 422, not a 500", async () => {
  const app = await startApp({ rates: [900, 890] });
  try {
    const response = await fetch(`${app.baseUrl}/api/wells/W-0001/forecast`);
    const body = (await response.json()) as { error: string };

    assert.equal(response.status, 422);
    assert.match(body.error, /not enough history/);
  } finally {
    await app.close();
  }
});

test("bad query parameters and unknown routes are client errors", async () => {
  const app = await startApp();
  try {
    const badParam = await fetch(`${app.baseUrl}/api/kpis?days=lots`);
    const unknown = await fetch(`${app.baseUrl}/api/nope`);

    assert.equal(badParam.status, 400);
    assert.equal(unknown.status, 404);
  } finally {
    await app.close();
  }
});
