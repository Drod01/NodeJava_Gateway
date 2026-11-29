package com.drod.wellhead.forecast;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

/**
 * Arps exponential decline: {@code q(t) = qi * exp(-Di * t)}.
 *
 * <p>The fit is a least-squares line through {@code ln(q)} versus time, so it is
 * deterministic, auditable and needs no training data. This is the same model
 * the .NET service exposes and the Python pipeline uses as an anomaly feature;
 * keeping the formula identical across services is what makes a shared forecast
 * defensible when two systems disagree.
 */
public final class ArpsModel {

    public static final String MODEL_VERSION = "arps-exponential-v1";

    /** One-sided z for an 80% central prediction band. */
    private static final double Z80 = 1.2816;

    private static final int MIN_POINTS = 4;
    private static final int MAX_HORIZON_DAYS = 90;

    private ArpsModel() {
    }

    public record Fit(double qiBpd, double diPerDay, double rSquared, double rmseBpd, int points) {

        public double predict(double dayOffset) {
            return qiBpd * Math.exp(-diPerDay * Math.max(0.0, dayOffset));
        }

        public double monthlyDeclinePct() {
            return (1.0 - Math.exp(-diPerDay * 30.0)) * 100.0;
        }
    }

    public record Point(String date, double p10Bbl, double p50Bbl, double p90Bbl) {
    }

    public static Optional<Fit> fit(List<Double> ratesBpd, double intervalDays) {
        if (ratesBpd == null || intervalDays <= 0) {
            return Optional.empty();
        }

        List<Double> xs = new ArrayList<>();
        List<Double> ys = new ArrayList<>();
        for (int i = 0; i < ratesBpd.size(); i++) {
            Double rate = ratesBpd.get(i);
            if (rate == null || rate <= 0) {
                continue;
            }
            xs.add(i * intervalDays);
            ys.add(Math.log(rate));
        }
        if (xs.size() < MIN_POINTS) {
            return Optional.empty();
        }

        double meanX = xs.stream().mapToDouble(Double::doubleValue).average().orElse(0);
        double meanY = ys.stream().mapToDouble(Double::doubleValue).average().orElse(0);
        double sxx = 0;
        double sxy = 0;
        for (int i = 0; i < xs.size(); i++) {
            double dx = xs.get(i) - meanX;
            sxx += dx * dx;
            sxy += dx * (ys.get(i) - meanY);
        }
        if (sxx <= 0) {
            return Optional.empty();
        }

        double slope = sxy / sxx;
        double intercept = meanY - slope * meanX;
        double qi = Math.exp(intercept);
        if (!Double.isFinite(qi) || qi <= 0) {
            return Optional.empty();
        }

        // A rising rate is not a decline; clamp so the model cannot project growth.
        double di = Math.max(0.0, -slope);

        double ssRes = 0;
        double ssTot = 0;
        double meanObserved = ys.stream().mapToDouble(v -> Math.exp(v)).average().orElse(0);
        double rmse;
        for (int i = 0; i < xs.size(); i++) {
            double observed = Math.exp(ys.get(i));
            double predicted = qi * Math.exp(-di * xs.get(i));
            ssRes += (observed - predicted) * (observed - predicted);
            ssTot += (observed - meanObserved) * (observed - meanObserved);
        }
        rmse = Math.sqrt(ssRes / xs.size());
        double r2 = ssTot > 0 ? 1.0 - ssRes / ssTot : 0.0;

        return Optional.of(new Fit(qi, di, r2, rmse, xs.size()));
    }

    public static List<Point> forecast(
            List<Double> ratesBpd, double intervalDays, int horizonDays, String startDate) {
        int horizon = Math.max(1, Math.min(MAX_HORIZON_DAYS, horizonDays));
        Optional<Fit> maybeFit = fit(ratesBpd, intervalDays);
        if (maybeFit.isEmpty()) {
            return List.of();
        }
        Fit fit = maybeFit.get();

        List<Double> residuals = new ArrayList<>();
        int index = 0;
        for (Double rate : ratesBpd) {
            if (rate == null || rate <= 0) {
                continue;
            }
            residuals.add(rate - fit.predict(index * intervalDays));
            index++;
        }

        double sigma = residuals.size() > 1
                ? Math.sqrt(residuals.stream().mapToDouble(r -> r * r).sum() / (residuals.size() - 1))
                : 0.0;
        double band = Z80 * sigma;

        List<Point> points = new ArrayList<>(horizon);
        for (int day = 1; day <= horizon; day++) {
            double p50 = Math.max(0.0, fit.predict(day));
            points.add(new Point(
                    ForecastDates.plusDays(startDate, day),
                    Math.max(0.0, p50 - band),
                    p50,
                    p50 + band));
        }
        return points;
    }
}
