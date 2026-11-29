import type { IncomingMessage, ServerResponse } from "node:http";
import { HttpError } from "./errors.js";
import type { IngestService } from "./events.js";
import { ForecastClient, ForecastError } from "./forecastClient.js";
import type { KpiService } from "./kpis.js";
import type { RateSource } from "./rates.js";

export const SERVICE_NAME = "wellhead-gateway";
const MAX_BODY_BYTES = 1_000_000;

export interface AppDependencies {
  ingest: IngestService;
  kpis: KpiService;
  forecasts: ForecastClient;
  rates: RateSource;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) {
      throw new HttpError(413, "request body exceeds 1 MB");
    }
    chunks.push(buffer);
  }

  const text = Buffer.concat(chunks).toString("utf8");
  if (text.trim() === "") {
    throw new HttpError(400, "request body is required");
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(400, "invalid JSON body");
  }
}

function intParam(url: URL, name: string, fallback: number, min: number, max: number): number {
  const raw = url.searchParams.get(name);
  if (raw === null) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) {
    throw new HttpError(400, `${name} must be an integer`);
  }
  return Math.min(Math.max(parsed, min), max);
}

/**
 * Router for the gateway. Dependencies are injected, including the forecast
 * client and the rate source, so the entire HTTP surface is exercised in tests
 * against real sockets with no database and no Java process.
 */
export function createHandler(
  deps: AppDependencies,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async function handler(req, res): Promise<void> {
    const url = new URL(req.url ?? "/", "http://gateway.local");
    const method = req.method ?? "GET";

    try {
      if (method === "GET" && url.pathname === "/health") {
        send(res, 200, {
          status: "ok",
          service: SERVICE_NAME,
          time: new Date().toISOString(),
        });
        return;
      }

      if (method === "POST" && url.pathname === "/api/events") {
        const summary = await deps.ingest.ingest(await readJson(req));
        send(res, 202, summary);
        return;
      }

      if (method === "GET" && url.pathname === "/api/kpis") {
        const days = intParam(url, "days", 7, 1, 365);
        const limit = intParam(url, "limit", 50, 1, 500);
        const kpis = await deps.kpis.getKpis(days, limit);
        send(res, 200, { days, count: kpis.length, kpis });
        return;
      }

      const forecastMatch = url.pathname.match(/^\/api\/wells\/([A-Za-z0-9-]{3,32})\/forecast$/);
      if (method === "GET" && forecastMatch !== null) {
        const wellId = forecastMatch[1] as string;
        const days = intParam(url, "days", 7, 1, 90);
        const rates = await deps.rates.recentRates(wellId, 288);
        if (rates.length < 4) {
          throw new HttpError(
            422,
            `not enough history for ${wellId}: ${rates.length} windows available, 4 required`,
          );
        }

        const forecast = await deps.forecasts.compute(wellId, rates, days);
        send(res, 200, forecast);
        return;
      }

      send(res, 404, { error: `no route for ${method} ${url.pathname}` });
    } catch (error) {
      if (error instanceof HttpError) {
        send(res, error.status, { error: error.message });
        return;
      }
      if (error instanceof ForecastError) {
        const status = error.status === 422 ? 422 : 502;
        send(res, status, { error: "forecast service unavailable", detail: error.message });
        return;
      }
      send(res, 500, { error: "internal error" });
    }
  };
}
