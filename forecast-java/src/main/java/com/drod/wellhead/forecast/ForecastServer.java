package com.drod.wellhead.forecast;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.sql.SQLException;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;

/**
 * HTTP surface for the forecast model, built on the JDK's own server.
 *
 * <p>No framework is used on purpose: the interesting part of this service is
 * the model and its operational contract, and the JDK server makes the request
 * lifecycle - and the virtual-thread executor - fully visible in a page of code.
 */
public final class ForecastServer {

    private static final double FIVE_MINUTE_INTERVAL_DAYS = 5.0 / 1440.0;
    private static final int LOOKBACK_WINDOWS = 288;

    private ForecastServer() {
    }

    public static void main(String[] args) throws IOException {
        int port = Integer.parseInt(System.getenv().getOrDefault("PORT", "8081"));
        WindowRepository repository = WindowRepository.fromEnvironment();
        HttpServer server = create(port, repository);
        server.start();
        System.out.printf(
                "forecast-service %s listening on :%d (database-backed routes %s)%n",
                ArpsModel.MODEL_VERSION,
                port,
                repository == null ? "disabled: DATABASE_URL not set" : "enabled");
    }

    /** Exposed for tests: port 0 binds an ephemeral port. */
    public static HttpServer create(int port, WindowRepository repository) throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress("0.0.0.0", port), 0);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.createContext("/health", ForecastServer::health);
        server.createContext("/forecast/compute", ForecastServer::compute);
        server.createContext("/forecast/", exchange -> wellForecast(exchange, repository));
        return server;
    }

    private static void health(HttpExchange exchange) throws IOException {
        JsonCodec.send(exchange, 200, Map.of(
                "status", "ok",
                "service", "forecast-service",
                "modelVersion", ArpsModel.MODEL_VERSION));
    }

    private static void compute(HttpExchange exchange) throws IOException {
        if (!"POST".equalsIgnoreCase(exchange.getRequestMethod())) {
            JsonCodec.send(exchange, 405, Map.of("error", "method not allowed; POST a rate series"));
            return;
        }

        try {
            ForecastService.Request request = JsonCodec.parse(
                    JsonCodec.readBody(exchange), ForecastService.Request.class);
            JsonCodec.send(exchange, 200, ForecastService.forecast(request));
        } catch (JsonProcessingException ex) {
            JsonCodec.send(exchange, 400, Map.of("error", "invalid JSON body"));
        } catch (IllegalArgumentException ex) {
            JsonCodec.send(exchange, 400, Map.of("error", ex.getMessage()));
        } catch (RuntimeException ex) {
            JsonCodec.send(exchange, 500, Map.of("error", "forecast failed"));
        }
    }

    private static void wellForecast(HttpExchange exchange, WindowRepository repository) throws IOException {
        if (!"GET".equalsIgnoreCase(exchange.getRequestMethod())) {
            JsonCodec.send(exchange, 405, Map.of("error", "method not allowed"));
            return;
        }

        String wellId = exchange.getRequestURI().getPath().substring("/forecast/".length());
        if (wellId.isBlank() || wellId.contains("/")) {
            JsonCodec.send(exchange, 400, Map.of("error", "wellId is required"));
            return;
        }

        if (repository == null) {
            JsonCodec.send(exchange, 503, Map.of(
                    "error", "DATABASE_URL is not configured",
                    "hint", "GET /forecast/{wellId} needs the warehouse; POST /forecast/compute needs only rates"));
            return;
        }

        try {
            List<Double> rates = repository.recentRatesBpd(wellId, LOOKBACK_WINDOWS);
            if (rates.size() < 4) {
                JsonCodec.send(exchange, 422, Map.of(
                        "error", "not enough history to fit a decline curve",
                        "windows", rates.size(),
                        "wellId", wellId));
                return;
            }

            int horizon = queryInt(exchange, "days", 7);
            ForecastService.Request request = new ForecastService.Request(
                    wellId, rates, FIVE_MINUTE_INTERVAL_DAYS, horizon, null);
            JsonCodec.send(exchange, 200, ForecastService.forecast(request));
        } catch (SQLException ex) {
            JsonCodec.send(exchange, 500, Map.of("error", "warehouse query failed"));
        } catch (IllegalArgumentException ex) {
            JsonCodec.send(exchange, 400, Map.of("error", ex.getMessage()));
        }
    }

    private static int queryInt(HttpExchange exchange, String name, int fallback) {
        String query = exchange.getRequestURI().getQuery();
        if (query == null || query.isBlank()) {
            return fallback;
        }
        for (String pair : query.split("&")) {
            String[] parts = pair.split("=", 2);
            if (parts.length == 2 && parts[0].equals(name)) {
                try {
                    return Integer.parseInt(parts[1]);
                } catch (NumberFormatException ex) {
                    return fallback;
                }
            }
        }
        return fallback;
    }
}
