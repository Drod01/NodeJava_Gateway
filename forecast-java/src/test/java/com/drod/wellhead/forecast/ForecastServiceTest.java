package com.drod.wellhead.forecast;

import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ForecastServiceTest {

    private static List<Double> series(int points) {
        List<Double> rates = new ArrayList<>(points);
        for (int i = 0; i < points; i++) {
            rates.add(900 * Math.exp(-0.003 * i));
        }
        return rates;
    }

    @Test
    void returnsFitParametersAndProjection() {
        var request = new ForecastService.Request("W-0001", series(24), 5.0 / 1440.0, 7, "2026-06-01");

        var result = ForecastService.forecast(request);

        assertEquals("W-0001", result.wellId());
        assertEquals(ArpsModel.MODEL_VERSION, result.modelVersion());
        assertEquals("2026-06-01", result.startDate());
        assertEquals(7, result.points().size());
        assertTrue(result.qiBpd() > 800);
        assertTrue(result.rSquared() > 0.99);
        assertTrue(result.pointsUsed() >= 24);
    }

    @Test
    void defaultsStartDateToToday() {
        var request = new ForecastService.Request("W-0001", series(12), 1, 3, null);

        var result = ForecastService.forecast(request);

        assertEquals(LocalDate.now().toString(), result.startDate());
    }

    @Test
    void rejectsShortSeries() {
        var request = new ForecastService.Request("W-0001", List.of(100.0, 99.0, 98.0), 1, 7, null);

        var error = assertThrows(IllegalArgumentException.class, () -> ForecastService.forecast(request));
        assertTrue(error.getMessage().contains("at least 4 positive rates"));
    }

    @Test
    void rejectsNonPositiveInterval() {
        var request = new ForecastService.Request("W-0001", series(10), 0, 7, null);

        assertThrows(IllegalArgumentException.class, () -> ForecastService.forecast(request));
    }

    @Test
    void rejectsMissingRates() {
        var request = new ForecastService.Request("W-0001", null, 1, 7, null);

        assertThrows(IllegalArgumentException.class, () -> ForecastService.forecast(request));
    }

    @Test
    void rejectsInvalidStartDate() {
        var request = new ForecastService.Request("W-0001", series(10), 1, 7, "06/01/2026");

        var error = assertThrows(IllegalArgumentException.class, () -> ForecastService.forecast(request));
        assertTrue(error.getMessage().contains("ISO-8601"));
    }
}
