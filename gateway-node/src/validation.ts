/**
 * Validation for the field telemetry contract.
 *
 * The same event is validated in three places for three different reasons:
 * Python at stream ingest (drop bad data before the warehouse), .NET at the API
 * boundary (protect the write path), and here (reject before it becomes a row).
 * Duplication is intentional; a shared library across three runtimes would be a
 * fourth deployment unit for eight lines of range checks.
 */

export interface TelemetryEvent {
  wellId: string;
  timestamp: string;
  pressurePsi: number;
  tempF: number;
  flowBbl: number;
  source: string;
}

export type ValidationResult =
  | { ok: true; event: TelemetryEvent }
  | { ok: false; reasons: string[] };

const WELL_ID = /^[A-Z0-9][A-Z0-9-]{2,31}$/;
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

const LIMITS = {
  minPressurePsi: 0,
  maxPressurePsi: 5_000,
  minTempF: -40,
  maxTempF: 400,
  maxFlowBpd: 50_000,
} as const;

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function parseTelemetryEvent(
  input: unknown,
  now: Date = new Date(),
): ValidationResult {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, reasons: ["payload_is_not_an_object"] };
  }

  const record = input as Record<string, unknown>;
  const reasons: string[] = [];

  const wellId = typeof record["well_id"] === "string"
    ? record["well_id"]
    : typeof record["wellId"] === "string"
      ? record["wellId"]
      : "";
  if (!WELL_ID.test(wellId)) {
    reasons.push(`invalid_well_id:${wellId || "missing"}`);
  }

  const rawTimestamp = record["ts"] ?? record["timestamp"];
  const timestamp = typeof rawTimestamp === "string" ? rawTimestamp : "";
  const observedAt = Date.parse(timestamp);
  if (Number.isNaN(observedAt)) {
    reasons.push("invalid_timestamp");
  } else if (observedAt - now.getTime() > FUTURE_TOLERANCE_MS) {
    reasons.push("timestamp_in_future");
  }

  const pressure = asNumber(record["pressure_psi"] ?? record["pressurePsi"]);
  const temperature = asNumber(record["temp_f"] ?? record["tempF"]);
  const flow = asNumber(record["flow_bbl"] ?? record["flowBbl"]);

  if (pressure === null) {
    reasons.push("non_finite:pressure_psi");
  } else if (pressure < LIMITS.minPressurePsi || pressure > LIMITS.maxPressurePsi) {
    reasons.push(`pressure_out_of_range:${pressure.toFixed(1)}`);
  }

  if (temperature === null) {
    reasons.push("non_finite:temp_f");
  } else if (temperature < LIMITS.minTempF || temperature > LIMITS.maxTempF) {
    reasons.push(`temp_out_of_range:${temperature.toFixed(1)}`);
  }

  if (flow === null) {
    reasons.push("non_finite:flow_bbl");
  } else if (flow < 0 || flow > LIMITS.maxFlowBpd) {
    reasons.push(`flow_out_of_range:${flow.toFixed(1)}`);
  }

  if (reasons.length > 0) {
    return { ok: false, reasons };
  }

  const source = typeof record["source"] === "string" ? record["source"] : "scada";
  return {
    ok: true,
    event: {
      wellId,
      timestamp: new Date(observedAt).toISOString(),
      pressurePsi: pressure as number,
      tempF: temperature as number,
      flowBbl: flow as number,
      source,
    },
  };
}

/** Natural key used for idempotent ingest. */
export function eventKey(event: TelemetryEvent): string {
  return `${event.wellId}|${event.timestamp}`;
}
