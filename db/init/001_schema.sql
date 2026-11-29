-- Schema for the gateway compose demo. The wells / production_windows tables are
-- the streaming pipeline's schema (projects/01-streaming-etl-python/schema.py);
-- in a real deployment they live in the SingleStore/Postgres warehouse and this
-- project only reads them. They are reproduced here so the two services can be
-- demonstrated together on one Postgres instance.

CREATE TABLE IF NOT EXISTS wells (
    well_id   TEXT PRIMARY KEY,
    name      TEXT NOT NULL,
    basin     TEXT NOT NULL,
    county    TEXT,
    status    TEXT NOT NULL DEFAULT 'producing',
    spud_date DATE
);

CREATE TABLE IF NOT EXISTS production_windows (
    well_id          TEXT NOT NULL,
    window_start     TIMESTAMPTZ NOT NULL,
    window_end       TIMESTAMPTZ NOT NULL,
    sample_count     INTEGER NOT NULL,
    expected_samples INTEGER NOT NULL,
    avg_flow_bbl     DOUBLE PRECISION NOT NULL,
    total_volume_bbl DOUBLE PRECISION NOT NULL,
    flow_cv          DOUBLE PRECISION NOT NULL,
    avg_pressure_psi DOUBLE PRECISION NOT NULL,
    max_pressure_psi DOUBLE PRECISION NOT NULL,
    avg_temp_f       DOUBLE PRECISION NOT NULL,
    PRIMARY KEY (well_id, window_start)
);

CREATE TABLE IF NOT EXISTS ingest_events (
    event_id    TEXT PRIMARY KEY,
    well_id     TEXT NOT NULL,
    observed_at TIMESTAMPTZ NOT NULL,
    payload     JSONB NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ingest_rejections (
    id          BIGSERIAL PRIMARY KEY,
    reason      TEXT NOT NULL,
    payload     JSONB NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Seed one well with 24 hours of five-minute windows so /api/kpis and
-- /api/wells/W-0001/forecast answer immediately after `docker compose up`.
INSERT INTO wells (well_id, name, basin, county, spud_date)
VALUES ('W-0001', 'Rattlesnake 12H', 'Delaware', 'Loving', DATE '2022-03-14')
ON CONFLICT (well_id) DO NOTHING;

INSERT INTO production_windows (
    well_id, window_start, window_end, sample_count, expected_samples,
    avg_flow_bbl, total_volume_bbl, flow_cv, avg_pressure_psi, max_pressure_psi, avg_temp_f
)
SELECT
    'W-0001',
    start_ts,
    start_ts + INTERVAL '5 minutes',
    5,
    5,
    rate,
    rate * 5.0 / 1440.0,
    0.02,
    1850.0 * (0.72 + 0.28 * rate / 820.0),
    1860.0 * (0.72 + 0.28 * rate / 820.0),
    148.0
FROM (
    SELECT
        now() - (INTERVAL '5 minutes' * series) AS start_ts,
        820.0 * exp(-0.0021 * (288 - series) * 5.0 / 1440.0) AS rate
    FROM generate_series(1, 288) AS series
) AS seeded
ON CONFLICT (well_id, window_start) DO NOTHING;
