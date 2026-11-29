package com.drod.wellhead.forecast;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;

/** Date helpers kept separate so the model has no clock dependency in tests. */
public final class ForecastDates {

    private ForecastDates() {
    }

    public static String plusDays(String startDate, int days) {
        LocalDate start = parseOrToday(startDate);
        return start.plusDays(days).toString();
    }

    public static LocalDate parseOrToday(String value) {
        if (value == null || value.isBlank()) {
            return LocalDate.now();
        }
        try {
            return LocalDate.parse(value);
        } catch (DateTimeParseException ex) {
            throw new IllegalArgumentException("startDate must be ISO-8601 (yyyy-MM-dd)");
        }
    }
}
