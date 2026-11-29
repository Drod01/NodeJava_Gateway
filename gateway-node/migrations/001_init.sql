-- Gateway-owned tables. The wells / production_windows / anomaly_signals tables
-- come from the streaming pipeline's schema (projects/01-streaming-etl-python).

CREATE TABLE IF NOT EXISTS ingest_events (
    event_id    TEXT PRIMARY KEY,
    well_id     TEXT NOT NULL,
    observed_at TIMESTAMPTZ NOT NULL,
    payload     JSONB NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ingest_events_observed_at_idx
    ON ingest_events (observed_at DESC);

CREATE INDEX IF NOT EXISTS ingest_events_well_idx
    ON ingest_events (well_id, observed_at DESC);

-- Rejected payloads are kept for replay and for field-gateway debugging; a
-- quarantine table beats a log line nobody can query.
CREATE TABLE IF NOT EXISTS ingest_rejections (
    id          BIGSERIAL PRIMARY KEY,
    reason      TEXT NOT NULL,
    payload     JSONB NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
