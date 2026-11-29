package com.drod.wellhead.forecast;

import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ArpsModelTest {

    private static List<Double> arps(double qi, double di, int points, double intervalDays) {
        List<Double> rates = new ArrayList<>(points);
        for (int i = 0; i < points; i++) {
            rates.add(qi * Math.exp(-di * i * intervalDays));
        }
        return rates;
    }

    @Test
    void recoversKnownParameters() {
        var fit = ArpsModel.fit(arps(1000, 0.01, 20, 1), 1).orElseThrow();

        assertEquals(1000, fit.qiBpd(), 1.0);
        assertEquals(0.01, fit.diPerDay(), 1e-6);
        assertTrue(fit.rSquared() > 0.999);
        assertEquals(20, fit.points());
    }

    @Test
    void supportsFiveMinuteWindows() {
        double interval = 5.0 / 1440.0;
        var fit = ArpsModel.fit(arps(800, 0.02, 24, interval), interval).orElseThrow();

        assertEquals(800, fit.qiBpd(), 1.0);
        assertEquals(0.02, fit.diPerDay(), 1e-4);
    }

    @Test
    void monthlyDeclineMatchesTheDefinition() {
        var fit = ArpsModel.fit(arps(1000, 0.01, 10, 1), 1).orElseThrow();

        assertEquals((1 - Math.exp(-0.01 * 30)) * 100, fit.monthlyDeclinePct(), 1e-9);
    }

    @Test
    void forecastProducesOrderedDecliningBands() {
        var points = ArpsModel.forecast(arps(1000, 0.005, 24, 1), 1, 7, "2026-06-01");

        assertEquals(7, points.size());
        assertEquals("2026-06-02", points.get(0).date());
        for (var point : points) {
            assertTrue(point.p10Bbl() <= point.p50Bbl());
            assertTrue(point.p50Bbl() <= point.p90Bbl());
            assertTrue(point.p50Bbl() >= 0);
        }
        assertTrue(points.get(0).p50Bbl() > points.get(6).p50Bbl());
    }

    @Test
    void insufficientOrMalformedHistoryYieldsNothing() {
        assertTrue(ArpsModel.fit(List.of(100.0, 90.0, 80.0), 1).isEmpty());
        assertTrue(ArpsModel.fit(arps(1000, 0.01, 10, 1), 0).isEmpty());
        assertTrue(ArpsModel.fit(arps(1000, 0.01, 10, 1), -1).isEmpty());
        assertTrue(ArpsModel.forecast(List.of(100.0, 90.0), 1, 7, "2026-06-01").isEmpty());
    }

    @Test
    void risingRatesAreClampedToNoDecline() {
        var fit = ArpsModel.fit(List.of(100.0, 110.0, 121.0, 133.0, 146.0), 1).orElseThrow();

        assertEquals(0.0, fit.diPerDay());
        assertEquals(0.0, fit.monthlyDeclinePct());
    }

    @Test
    void zeroRatesAreSkippedRatherThanFittedAsInfiniteLogs() {
        var withGaps = new ArrayList<>(List.of(0.0, 1000.0, 0.0, 990.0, 980.0, 970.0));

        var fit = ArpsModel.fit(withGaps, 1);

        assertTrue(fit.isPresent());
    }

    @Test
    void horizonIsClampedToNinetyDays() {
        var points = ArpsModel.forecast(arps(1000, 0.005, 24, 1), 1, 500, "2026-06-01");

        assertEquals(90, points.size());
    }
}
