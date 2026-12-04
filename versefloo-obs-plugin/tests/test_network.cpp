// SPDX-License-Identifier: GPL-2.0-or-later
// HTTPS and WebSocket client against the local mock server (tests/mock_server.py starts it).
#include <catch2/catch_test_macros.hpp>

#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstdlib>
#include <string>
#include <thread>
#include <vector>

#include "api/endpoint.hpp"
#include "api/http.hpp"
#include "websocket/connection.hpp"

using namespace versefloo;
using namespace std::chrono_literals;
using Clock = std::chrono::steady_clock;

namespace {
std::string port_from(const char *name)
{
	const char *value = std::getenv(name);
	return value ? value : "";
}

Endpoint mock()
{
	const auto e = parse_endpoint("http://127.0.0.1:" + port_from("VERSEFLOO_MOCK_PORT"));
	REQUIRE(e);
	return *e;
}

const std::atomic<bool> kRun{false};

std::string text(const std::optional<ws::Message> &m)
{
	return m ? std::string(m->payload.begin(), m->payload.end()) : "<nothing>";
}

void send_text(ws::Connection &c, const std::string &s)
{
	REQUIRE(c.send(ws::Opcode::Text, reinterpret_cast<const uint8_t *>(s.data()), s.size()));
}

void open_ok(ws::Connection &c)
{
	const auto r = c.open(mock(), "/v1/live/ws", "good-token", 5s, kRun);
	INFO(r.error);
	REQUIRE(r.result == ws::OpenResult::Ok);
	REQUIRE(text(c.receive(5s)) == "hello"); // it arrived together with the handshake reply
}
} // namespace

TEST_CASE("only HTTPS is accepted, except on this computer", "[endpoint]")
{
	const auto e = parse_endpoint("https://api.versefloo.com");
	REQUIRE(e);
	CHECK(e->tls);
	CHECK(e->host == "api.versefloo.com");
	CHECK(e->port == 443);
	CHECK(e->host_header() == "api.versefloo.com");
	CHECK(e->url("/v1/x") == "https://api.versefloo.com:443/v1/x");
	CHECK(parse_endpoint("https://staging.versefloo.com:8443/")->host_header() == "staging.versefloo.com:8443");
	CHECK(parse_endpoint("http://127.0.0.1:4000"));
	CHECK(parse_endpoint("http://localhost:4000"));
	for (const char *bad : {"http://api.versefloo.com", "http://localhost.evil.example", "http://127.0.0.1.evil.example", "ws://localhost",
				"https://", "https://user:pw@api.versefloo.com", "https://api.versefloo.com/path", "https://api.versefloo.com?x",
				"https://a b", "https://host:0", "https://host:99999", "https://host:", "https://host:12x", "ftp://host", ""})
		CHECK_FALSE(parse_endpoint(bad));
}

TEST_CASE("requests send JSON and the token, and nothing that identifies the user", "[http]")
{
	const auto r = http_request(mock(), "POST", "/echo", "good-token", std::string(R"({"a":1})"), 5s, kRun);
	CHECK(r.status == 200);
	CHECK(r.error.empty());
	CHECK(r.body.find(R"("method": "POST")") != std::string::npos);
	CHECK(r.body.find("Bearer good-token") != std::string::npos);
	CHECK(r.body.find("application/json") != std::string::npos);
	CHECK(r.body.find(R"({\"a\":1})") != std::string::npos);
	CHECK(r.body.find("VerseFloo-OBS-Plugin/") != std::string::npos);
	CHECK(r.body.find(R"("origin": null)") != std::string::npos);

	const auto anonymous = http_request(mock(), "GET", "/echo", "", std::nullopt, 5s, kRun);
	CHECK(anonymous.body.find(R"("authorization": null)") != std::string::npos);
}

TEST_CASE("redirects are never followed, so a token cannot be sent elsewhere", "[http]")
{
	const auto r = http_request(mock(), "GET", "/redirect", "good-token", std::nullopt, 5s, kRun);
	CHECK(r.status == 302);
	CHECK(r.body.find("good-token") == std::string::npos);
}

TEST_CASE("API errors keep their status and body", "[http]")
{
	const auto r = http_request(mock(), "GET", "/down", "", std::nullopt, 5s, kRun);
	CHECK(r.status == 503);
	CHECK(r.body.find("provider_unavailable") != std::string::npos);
}

TEST_CASE("slow requests time out, and stop quickly when OBS closes", "[http]")
{
	auto start = Clock::now();
	auto r = http_request(mock(), "GET", "/slow", "", std::nullopt, 500ms, kRun);
	CHECK(r.status == 0);
	CHECK_FALSE(r.error.empty());
	CHECK(Clock::now() - start < 3s);

	std::atomic<bool> stop{false};
	std::thread closing([&] {
		std::this_thread::sleep_for(200ms);
		stop = true;
	});
	start = Clock::now();
	r = http_request(mock(), "GET", "/slow", "", std::nullopt, 30s, stop);
	closing.join();
	CHECK(r.status == 0);
	CHECK(Clock::now() - start < 3s);
}

TEST_CASE("oversized replies and unsafe requests are refused", "[http]")
{
	const auto big = http_request(mock(), "GET", "/big", "", std::nullopt, 10s, kRun);
	CHECK(big.status == 0);
	CHECK(big.body.empty());
	for (const auto &r : {http_request(mock(), "GET", "/echo", "bad\r\nX-Evil: 1", std::nullopt, 5s, kRun),
			      http_request(mock(), "GET", "echo", "", std::nullopt, 5s, kRun),
			      http_request(mock(), "GET", "/a b", "", std::nullopt, 5s, kRun),
			      http_request(mock(), "TRACE", "/echo", "", std::nullopt, 5s, kRun)}) {
		CHECK(r.status == 0);
		CHECK_FALSE(r.error.empty());
		CHECK(r.error.find("X-Evil") == std::string::npos); // tokens never appear in errors
	}
}

TEST_CASE("the WebSocket reports a refused sign-in", "[ws]")
{
	ws::Connection c(1 << 20);
	const auto r = c.open(mock(), "/v1/live/ws", "wrong-token", 5s, kRun);
	CHECK(r.result == ws::OpenResult::Refused);
	CHECK(r.status == 401);
	CHECK(r.error.find("wrong-token") == std::string::npos);
	CHECK_FALSE(c.send(ws::Opcode::Text, nullptr, 0));
}

TEST_CASE("the WebSocket carries text and audio both ways, and answers pings", "[ws]")
{
	ws::Connection c(1 << 20);
	open_ok(c);
	send_text(c, "{\"type\":\"obs.connect\"}");
	CHECK(text(c.receive(5s)) == "{\"type\":\"obs.connect\"}");

	const std::vector<uint8_t> audio(3200, 7);
	for (int i = 0; i < 20; i++)
		REQUIRE(c.send(ws::Opcode::Binary, audio.data(), audio.size()));
	for (int i = 0; i < 20; i++) {
		const auto m = c.receive(5s);
		REQUIRE(m);
		CHECK(m->opcode == ws::Opcode::Binary);
		CHECK(m->payload == audio);
	}
	send_text(c, "ping");
	CHECK(text(c.receive(5s)) == "pong:42");
	CHECK(c.is_open());
	c.close(1000);
	CHECK_FALSE(c.is_open());
}

TEST_CASE("the WebSocket reports why it closed", "[ws]")
{
	const auto closed_with = [](const std::string &message) {
		ws::Connection c(1 << 20);
		open_ok(c);
		send_text(c, message);
		const auto start = Clock::now();
		while (c.is_open() && Clock::now() - start < 5s)
			c.receive(500ms);
		CHECK_FALSE(c.is_open());
		return c.close_code();
	};
	CHECK(closed_with("close4001") == 4001);
	CHECK(closed_with("drop") == 1006);
	CHECK(closed_with("huge") == 1009); // over the 1 MB limit
}

TEST_CASE("waiting for a message can time out, or be woken from another thread", "[ws]")
{
	ws::Connection c(1 << 20);
	open_ok(c);
	auto start = Clock::now();
	CHECK_FALSE(c.receive(200ms));
	CHECK(Clock::now() - start >= 150ms);
	CHECK(c.is_open());

	std::thread other([&] {
		std::this_thread::sleep_for(100ms);
		c.wake();
	});
	start = Clock::now();
	CHECK_FALSE(c.receive(20s));
	CHECK(Clock::now() - start < 3s);
	other.join();
	CHECK(c.is_open());
	send_text(c, "still works");
	CHECK(text(c.receive(5s)) == "still works");
}

TEST_CASE("unsent data is limited, so a stalled connection cannot use up memory", "[ws]")
{
	ws::Connection c(1 << 20);
	open_ok(c);
	const std::vector<uint8_t> audio(60'000, 1);
	bool refused = false;
	for (int i = 0; i < 2000 && !refused; i++) // never reads, so the server's replies back up
		refused = !c.send(ws::Opcode::Binary, audio.data(), audio.size());
	CHECK(refused);
	CHECK(c.pending_bytes() <= ws::Connection::kMaxPending);
}

TEST_CASE("one connection can be opened again after it closes", "[ws]")
{
	ws::Connection c(1 << 20);
	for (int i = 0; i < 3; i++) {
		open_ok(c);
		c.close(1000);
	}
}

TEST_CASE("an untrusted certificate is refused", "[tls]")
{
	const std::string port = port_from("VERSEFLOO_MOCK_TLS_PORT");
	if (port.empty())
		SKIP("openssl is not available to create a test certificate");
	const auto e = parse_endpoint("https://localhost:" + port);
	REQUIRE(e);
	const auto r = http_request(*e, "GET", "/echo", "good-token", std::nullopt, 10s, kRun);
	CHECK(r.status == 0);
	CHECK_FALSE(r.error.empty());
	CHECK(r.certificate_error);
	ws::Connection c(1 << 20);
	const auto o = c.open(*e, "/v1/live/ws", "good-token", 10s, kRun);
	CHECK(o.result == ws::OpenResult::Failed);
	CHECK(o.certificate_error);
}

// Hidden: needs the internet. Run with: python tests/mock_server.py <program> "[.internet]"
TEST_CASE("a publicly trusted certificate is accepted", "[.internet]")
{
	const auto r = http_request(*parse_endpoint("https://example.com"), "GET", "/", "", std::nullopt, 20s, kRun);
	INFO(r.error);
	CHECK(r.status == 200);
}
