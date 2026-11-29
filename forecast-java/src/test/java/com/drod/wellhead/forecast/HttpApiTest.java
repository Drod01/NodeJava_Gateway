package com.drod.wellhead.forecast;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Boots the real JDK HTTP server on an ephemeral port; no database needed. */
class HttpApiTest {

    private static HttpServer server;
    private static HttpClient client;
    private static String baseUrl;

    @BeforeAll
    static void start() throws IOException {
        server = ForecastServer.create(0, null);
        server.start();
        baseUrl = "http://127.0.0.1:" + server.getAddress().getPort();
        client = HttpClient.newHttpClient();
    }

    @AfterAll
    static void stop() {
        server.stop(0);
    }

    private static String ratesPayload(int points) throws Exception {
        List<Double> rates = new ArrayList<>();
        for (int i = 0; i < points; i++) {
            rates.add(900 * Math.exp(-0.004 * i));
        }
        return JsonCodec.mapper().writeValueAsString(Map.of(
                "wellId", "W-0001",
                "ratesBpd", rates,
                "intervalDays", 5.0 / 1440.0,
                "horizonDays", 7,
                "startDate", "2026-06-01"));
    }

    @Test
    void healthReportsTheModelVersion() throws Exception {
        var response = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/health")).GET().build(),
                HttpResponse.BodyHandlers.ofString());

        assertEquals(200, response.statusCode());
        assertTrue(response.body().contains("arps-exponential-v1"));
    }

    @Test
    void computeReturnsAForecast() throws Exception {
        var response = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/forecast/compute"))
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString(ratesPayload(24)))
                        .build(),
                HttpResponse.BodyHandlers.ofString());

        assertEquals(200, response.statusCode());
        var body = JsonCodec.mapper().readTree(response.body());
        assertEquals("W-0001", body.get("wellId").asText());
        assertEquals(7, body.get("points").size());
        assertTrue(body.get("points").get(0).get("p50Bbl").asDouble() > 0);
    }

    @Test
    void shortSeriesIsAClientError() throws Exception {
        var response = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/forecast/compute"))
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString(ratesPayload(2)))
                        .build(),
                HttpResponse.BodyHandlers.ofString());

        assertEquals(400, response.statusCode());
        assertTrue(response.body().contains("at least 4 positive rates"));
    }

    @Test
    void malformedJsonIsAClientError() throws Exception {
        var response = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/forecast/compute"))
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString("{not json"))
                        .build(),
                HttpResponse.BodyHandlers.ofString());

        assertEquals(400, response.statusCode());
    }

    @Test
    void getOnComputeIsMethodNotAllowed() throws Exception {
        var response = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/forecast/compute")).GET().build(),
                HttpResponse.BodyHandlers.ofString());

        assertEquals(405, response.statusCode());
    }

    @Test
    void databaseBackedRouteIsHonestAboutMissingConfiguration() throws Exception {
        var response = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/forecast/W-0001?days=7")).GET().build(),
                HttpResponse.BodyHandlers.ofString());

        assertEquals(503, response.statusCode());
        assertTrue(response.body().contains("DATABASE_URL"));
    }
}
