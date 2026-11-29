import { createServer } from "node:http";
import { createHandler } from "./app.js";
import { loadConfig } from "./config.js";
import { PostgresDatabase } from "./db.js";
import { IngestService, PostgresEventStore } from "./events.js";
import { ForecastClient } from "./forecastClient.js";
import { KpiService } from "./kpis.js";
import { PostgresRateSource } from "./rates.js";

const config = loadConfig();
const db = new PostgresDatabase(config.databaseUrl);

const handler = createHandler({
  ingest: new IngestService(new PostgresEventStore(db)),
  kpis: new KpiService(db),
  forecasts: new ForecastClient(config.forecastUrl, config.forecastTimeoutMs),
  rates: new PostgresRateSource(db),
});

const server = createServer((req, res) => {
  void handler(req, res);
});

server.listen(config.port, "0.0.0.0", () => {
  console.log(
    `wellhead-gateway listening on :${config.port} (forecast service ${config.forecastUrl})`,
  );
});

async function shutdown(signal: string): Promise<void> {
  console.log(`received ${signal}, shutting down`);
  server.close();
  await db.close();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
