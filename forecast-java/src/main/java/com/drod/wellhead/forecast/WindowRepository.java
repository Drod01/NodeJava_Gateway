package com.drod.wellhead.forecast;

import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;

/**
 * Reads recent production rates for a well. Kept as an interface so the HTTP
 * handlers can be tested with an in-memory series and no database.
 */
public interface WindowRepository {

    List<Double> recentRatesBpd(String wellId, int limit) throws SQLException;

    /** Returns null when DATABASE_URL is not configured; the API then reports 503 for DB-backed routes. */
    static WindowRepository fromEnvironment() {
        String url = System.getenv("DATABASE_URL");
        if (url == null || url.isBlank()) {
            return null;
        }
        return new PostgresWindowRepository(url);
    }
}

final class PostgresWindowRepository implements WindowRepository {

    private static final String RATES_SQL = """
            SELECT avg_flow_bbl
            FROM production_windows
            WHERE well_id = ?
            ORDER BY window_start DESC
            LIMIT ?
            """;

    private final String jdbcUrl;

    PostgresWindowRepository(String jdbcUrl) {
        // Accept both plain Postgres URLs and JDBC URLs.
        this.jdbcUrl = jdbcUrl.startsWith("jdbc:") ? jdbcUrl : "jdbc:" + jdbcUrl;
    }

    @Override
    public List<Double> recentRatesBpd(String wellId, int limit) throws SQLException {
        List<Double> rates = new ArrayList<>();
        try (var connection = DriverManager.getConnection(jdbcUrl);
             var statement = connection.prepareStatement(RATES_SQL)) {
            statement.setString(1, wellId);
            statement.setInt(2, Math.max(1, Math.min(limit, 5_000)));
            try (var rows = statement.executeQuery()) {
                while (rows.next()) {
                    rates.add(rows.getDouble("avg_flow_bbl"));
                }
            }
        }
        // Newest first from SQL; the model wants oldest first.
        return rates.reversed();
    }
}
