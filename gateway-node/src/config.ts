export interface Config {
  port: number;
  databaseUrl: string;
  forecastUrl: string;
  forecastTimeoutMs: number;
}

function intFromEnv(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") {
    return fallback;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Environment configuration, validated at startup so a missing dependency fails
 * immediately with an actionable message rather than on the first request.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const databaseUrl = env["DATABASE_URL"]?.trim() ?? "";
  if (databaseUrl === "") {
    throw new Error(
      "DATABASE_URL is required (postgresql://user:password@host:5432/wellstream)",
    );
  }

  const forecastUrl = env["FORECAST_URL"]?.trim() ?? "http://127.0.0.1:8081";
  return {
    port: intFromEnv(env["PORT"], 3000),
    databaseUrl,
    forecastUrl,
    forecastTimeoutMs: intFromEnv(env["FORECAST_TIMEOUT_MS"], 2_500),
  };
}
