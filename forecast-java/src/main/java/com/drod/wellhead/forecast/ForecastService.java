package com.drod.wellhead.forecast;

import java.util.List;

/**
 * Stateless forecasting use case: given a rate series, return the fit and a
 * P10/P50/P90 projection. The HTTP layer and the JDBC loader both call this, so
 * there is exactly one implementation of the business rule.
 */
public final class ForecastService {

    public record Request(String wellId, List<Double> ratesBpd, double intervalDays, int horizonDays,
                          String startDate) {
    }

    public record Result(String wellId, String modelVersion, String startDate, double qiBpd, double diPerDay,
                         double rSquared, double rmseBpd, double monthlyDeclinePct, int pointsUsed,
                         List<ArpsModel.Point> points) {
    }

    private ForecastService() {
    }

    public static Result forecast(Request request) {
        if (request == null || request.ratesBpd() == null) {
            throw new IllegalArgumentException("ratesBpd is required");
        }
        if (!Double.isFinite(request.intervalDays()) || request.intervalDays() <= 0) {
            throw new IllegalArgumentException("intervalDays must be a positive number");
        }

        List<Double> positive = request.ratesBpd().stream()
                .filter(rate -> rate != null && rate > 0)
                .toList();
        if (positive.size() < 4) {
            throw new IllegalArgumentException(
                    "at least 4 positive rates are required; received " + positive.size());
        }

        ArpsModel.Fit fit = ArpsModel.fit(request.ratesBpd(), request.intervalDays())
                .orElseThrow(() -> new IllegalArgumentException(
                        "rates are not fittable (need 4+ positive values spread over time)"));

        String start = ForecastDates.parseOrToday(request.startDate()).toString();
        List<ArpsModel.Point> points = ArpsModel.forecast(
                request.ratesBpd(), request.intervalDays(), request.horizonDays(), start);

        return new Result(
                request.wellId() == null ? "" : request.wellId(),
                ArpsModel.MODEL_VERSION,
                start,
                round(fit.qiBpd(), 2),
                round(fit.diPerDay(), 6),
                round(fit.rSquared(), 4),
                round(fit.rmseBpd(), 3),
                round(fit.monthlyDeclinePct(), 2),
                positive.size(),
                points);
    }

    private static double round(double value, int digits) {
        double scale = Math.pow(10, digits);
        return Math.round(value * scale) / scale;
    }
}
