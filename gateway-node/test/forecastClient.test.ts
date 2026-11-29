import assert from "node:assert/strict";
import { test } from "node:test";
import { ForecastClient, ForecastError, type Forecast } from "../src/forecastClient.js";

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

const rates = [900, 895, 890, 885, 880];

function respond(status: number, body: unknown): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
}

test("posts the rate series and returns the forecast", async () => {
  let capturedUrl = "";
  let capturedBody = "";
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    capturedUrl = String(url);
    capturedBody = String(init?.body ?? "");
    return new Response(JSON.stringify(forecast), { status: 200 });
  }) as typeof fetch;

  const result = await new ForecastClient("http://forecast:8081/", 500, fakeFetch).compute(
    "W-0001",
    rates,
    7,
  );

  assert.equal(capturedUrl, "http://forecast:8081/forecast/compute");
  assert.deepEqual(JSON.parse(capturedBody).ratesBpd, rates);
  assert.equal(result.modelVersion, "arps-exponential-v1");
});

test("rejects short series without calling the service", async () => {
  let calls = 0;
  const fakeFetch = (async () => {
    calls += 1;
    return new Response("{}", { status: 200 });
  }) as typeof fetch;

  await assert.rejects(
    () => new ForecastClient("http://forecast", 500, fakeFetch).compute("W-0001", [1, 2], 7),
    (error: unknown) => {
      assert.ok(error instanceof ForecastError);
      assert.equal(error.status, 422);
      return true;
    },
  );
  assert.equal(calls, 0);
});

test("a 4xx is surfaced immediately without retrying", async () => {
  let calls = 0;
  const fakeFetch = (async () => {
    calls += 1;
    return new Response(JSON.stringify({ error: "bad rates" }), { status: 400 });
  }) as typeof fetch;

  await assert.rejects(
    () => new ForecastClient("http://forecast", 500, fakeFetch).compute("W-0001", rates, 7),
    (error: unknown) => {
      assert.ok(error instanceof ForecastError);
      assert.equal(error.status, 400);
      return true;
    },
  );
  assert.equal(calls, 1);
});

test("a 5xx is retried once and then reported", async () => {
  let calls = 0;
  const fakeFetch = (async () => {
    calls += 1;
    return new Response("boom", { status: 503 });
  }) as typeof fetch;

  await assert.rejects(
    () => new ForecastClient("http://forecast", 500, fakeFetch).compute("W-0001", rates, 7),
    (error: unknown) => {
      assert.ok(error instanceof ForecastError);
      assert.equal(error.status, null);
      return true;
    },
  );
  assert.equal(calls, 2);
});

test("a transport failure is retried once and can recover", async () => {
  let calls = 0;
  const fakeFetch = (async () => {
    calls += 1;
    if (calls === 1) {
      throw new Error("ECONNRESET");
    }
    return new Response(JSON.stringify(forecast), { status: 200 });
  }) as typeof fetch;

  const result = await new ForecastClient("http://forecast", 500, fakeFetch).compute(
    "W-0001",
    rates,
    7,
  );

  assert.equal(calls, 2);
  assert.equal(result.wellId, "W-0001");
});

test("a successful service response is passed through untouched", async () => {
  const client = new ForecastClient("http://forecast", 500, respond(200, forecast));

  const result = await client.compute("W-0001", rates, 7);

  assert.deepEqual(result.points, forecast.points);
});
