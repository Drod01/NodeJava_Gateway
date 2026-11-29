export interface ForecastPoint {
  date: string;
  p10Bbl: number;
  p50Bbl: number;
  p90Bbl: number;
}

export interface Forecast {
  wellId: string;
  modelVersion: string;
  startDate: string;
  qiBpd: number;
  diPerDay: number;
  rSquared: number;
  monthlyDeclinePct: number;
  pointsUsed: number;
  points: ForecastPoint[];
}

export class ForecastError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = "ForecastError";
  }
}

const FIVE_MINUTE_INTERVAL_DAYS = 5 / 1440;

/**
 * Client for the Java forecasting service.
 *
 * Three operational details matter more than the happy path: a hard timeout
 * (a stuck model must not hang the gateway), one retry only for transport/5xx
 * failures (the call is idempotent; a 4xx will not improve), and a typed error
 * so the route can answer 502 instead of leaking a stack trace.
 */
export class ForecastClient {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs = 2_500,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async compute(
    wellId: string,
    ratesBpd: number[],
    horizonDays: number,
    intervalDays: number = FIVE_MINUTE_INTERVAL_DAYS,
  ): Promise<Forecast> {
    if (ratesBpd.length < 4) {
      throw new ForecastError("at least 4 rates are required to fit a decline curve", 422);
    }

    const body = JSON.stringify({
      wellId,
      ratesBpd,
      intervalDays,
      horizonDays,
      startDate: new Date().toISOString().slice(0, 10),
    });

    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await this.attempt(body, attempt);
      } catch (error) {
        lastError = error;
        if (error instanceof ForecastError && error.status !== null && error.status < 500) {
          throw error;
        }
      }
    }

    throw new ForecastError(
      lastError instanceof Error ? lastError.message : "forecast service failed",
      null,
    );
  }

  private async attempt(body: string, attempt: number): Promise<Forecast> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl.replace(/\/$/, "")}/forecast/compute`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Attempt": String(attempt + 1) },
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new ForecastError(
        `forecast request failed: ${error instanceof Error ? error.message : String(error)}`,
        null,
      );
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new ForecastError(
        `forecast service returned ${response.status}${detail ? `: ${detail.slice(0, 300)}` : ""}`,
        response.status,
      );
    }

    return (await response.json()) as Forecast;
  }
}
