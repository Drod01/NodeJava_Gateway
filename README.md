# Wellhead Gateway — Node.js ingress + Java 21 forecasting service

Two services, one contract: a **Node/TypeScript gateway** that accepts field events, writes them
idempotently and serves KPI reads, in front of a **Java 21 service** that fits an Arps decline curve and
returns a P10/P50/P90 production forecast.

```
 field gateways
      │  POST /api/events  (batch, idempotent)
      ▼
 ┌─────────────────────────┐        ┌──────────────────────────────┐
 │ wellhead-gateway (Node) │───────▶│ forecast-service (Java 21)   │
 │  validation → ingest    │  HTTP  │  Arps fit + prediction band  │
 │  KPI SQL (set-based)    │◀───────│  JDK HttpServer, virtual     │
 │  forecast client        │  JSON  │  threads, JDBC rate loader   │
 └─────────────────────────┘        └──────────────────────────────┘
      │                                        │
      └──────────────▶ Postgres ◀──────────────┘
              (wells, production_windows, ingest_events)
```

## Why this project exists

The role lists **Node and Java** alongside Python and .NET, plus full-lifecycle ownership, containerised
services and "predictive and math models" that drive decisions. This project is the polyglot edge of
the portfolio: a TypeScript ingress/read API and a Java compute service, talking over a versioned JSON
contract, both containerised.

| Requirement | Where it lives |
| --- | --- |
| Node.js service | `gateway-node/src/app.ts` — routed HTTP handler, injected dependencies |
| Java service | `forecast-java/src/main/java/.../ForecastServer.java` — JDK `HttpServer`, virtual-thread executor |
| Math model, two languages | `ArpsModel.java` (fit + band) mirrored by the .NET and Python implementations |
| Event ingress | `gateway-node/src/events.ts` — batch validation, in-batch and database de-duplication |
| SQL | `gateway-node/src/kpis.ts` — one set-based aggregate, bound parameters, LEFT JOIN keeps silent wells visible |
| Reliability | hard timeout + single retry on the forecast call; 502/422 instead of 500s; honest 503 when the warehouse is absent |
| Testing without infrastructure | Node tests boot a real socket with fake deps; Java tests boot the real server on an ephemeral port |
| Containers | both Dockerfiles (multi-stage, non-root) + `docker-compose.yml` |

## Verified results

| Check | Result |
| --- | --- |
| Node test suite (`node --test`, real HTTP sockets) | **28 passing** in ~0.5 s |
| Java test suite (JUnit 5, real `HttpServer` on an ephemeral port) | **20 passing** |
| Java service, live smoke test | `/health` → 200; `POST /forecast/compute` → fitted `qi`, `di`, 5 forecast points; short series → 400 |
| Java fat jar | `target/forecast-service.jar` (~3.6 MB) built by the shade plugin |

The Java smoke test used a deliberately steep rate series (900 → 872 bbl/d over 40 minutes), so the
fitted decline is extreme — the arithmetic is correct, the *scenario* was artificial. With five-minute
telemetry over a day the decline lands in the 0.2–1 %/month range a real asset shows.

## Quickstart

Java service alone (no database):

```bash
cd forecast-java
mvn -B package
java -jar target/forecast-service.jar        # :8081

curl -s localhost:8081/health
curl -s -X POST localhost:8081/forecast/compute \
  -H 'content-type: application/json' \
  -d '{"wellId":"W-0001","ratesBpd":[900,896,892,888,884,880,876,872],
       "intervalDays":0.0034722,"horizonDays":7,"startDate":"2026-06-01"}'
```

Node gateway:

```bash
cd gateway-node
npm ci
npm test                                      # 28 tests
DATABASE_URL=postgresql://… FORECAST_URL=http://127.0.0.1:8081 npm start
```

Both, with a seeded warehouse:

```bash
docker compose up --build
curl -s localhost:3000/api/kpis | jq
curl -s localhost:3000/api/wells/W-0001/forecast?days=7 | jq
```

## API

| Method | Route (gateway) | Behaviour |
| --- | --- | --- |
| GET | `/health` | liveness |
| POST | `/api/events` | accepts one event or a batch (≤500), returns `accepted` / `rejected` / `duplicates` |
| GET | `/api/kpis?days=&limit=` | per-well volume, rate, coverage, window count |
| GET | `/api/wells/{id}/forecast?days=` | 422 when history is too short, 502 when the model is unavailable |

| Method | Route (Java) | Behaviour |
| --- | --- | --- |
| GET | `/health` | status + model version |
| POST | `/forecast/compute` | stateless: rates in, fit + band out |
| GET | `/forecast/{wellId}?days=` | loads rates via JDBC; 503 when `DATABASE_URL` is unset |

## Design notes

**Ingest is idempotent twice over.** Within a batch, repeated `(well_id, timestamp)` pairs are collapsed;
across retries, `ON CONFLICT (event_id) DO NOTHING` absorbs the replay. Both counts are returned, because
a field gateway stuck in a retry loop is an operational fact worth seeing.

**KPI reads are one query, not N+1.** A single grouped aggregate over the window range, with a
`LEFT JOIN` so a well that stopped reporting stays visible with zero volume instead of vanishing from
the dashboard.

**The model call has a budget.** A stuck forecasting service must not hang the gateway: the client uses
`AbortSignal.timeout`, retries once only for transport/5xx failures (the call is idempotent), and maps
422 through as a client error rather than masking it as 502.

**The Java service deliberately uses the JDK HTTP server.** No framework hides the request lifecycle,
virtual threads serve each request, and the model is a pure function with no clock inside it — which is
what makes the 20 tests fast and deterministic.

**Two implementations of one model.** `ArpsModel` (Java) and `DeclineCurve` (.NET) implement the same
formula with the same clamping rules; the Python pipeline uses it as an anomaly feature. Three
implementations is the honest cost of a polyglot estate, and sharing the formula is what keeps their
answers comparable.

## Verification boundaries

The Node tests exercise real HTTP over a socket with injected fakes; the Java tests exercise the real
server. Neither repository runs against a live Postgres in CI — the SQL is parameterised and unit-tested
for shape, and the compose stack (with seeded 24 h of windows) is provided for an end-to-end run. That
is stated rather than implied.

## Layout

```
gateway-node/
  src/         app.ts (router), events.ts (ingest), kpis.ts, rates.ts, forecastClient.ts, db.ts, config.ts, server.ts
  test/        28 tests: validation, ingest, KPI mapping, forecast client retries/timeouts, HTTP routes
  migrations/  ingest_events, ingest_rejections
forecast-java/
  src/main/java/com/drod/wellhead/forecast/   ArpsModel, ForecastService, ForecastServer, JsonCodec, WindowRepository
  src/test/java/...                           20 tests: model math, service validation, live HTTP
db/init/       seeded Postgres for the compose demo
```
