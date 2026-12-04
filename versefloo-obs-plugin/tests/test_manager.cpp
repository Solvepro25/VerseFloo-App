// SPDX-License-Identifier: GPL-2.0-or-later
// SessionManager: real threads and sockets, against the mock VerseFloo API (tests/mock_server.py).
#include <catch2/catch_test_macros.hpp>

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdlib>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include "session/session_manager.hpp"

using namespace versefloo;
using namespace std::chrono_literals;
using Clock = std::chrono::steady_clock;

namespace {
struct FakeTokens : TokenSource {
	std::mutex mutex;
	std::string token;
	std::string refreshed; ///< What a refresh returns.
	Status status = Status::Ok;
	int refreshes = 0;
	int forgets = 0;

	explicit FakeTokens(std::string t) : token(t), refreshed(std::move(t)) {}
	Status get(std::string &out, bool refresh, const std::atomic<bool> &) override
	{
		std::lock_guard lock(mutex);
		if (refresh) {
			refreshes++;
			token = refreshed;
		}
		out = token;
		return token.empty() ? Status::SignedOut : status;
	}
	void forget() override
	{
		std::lock_guard lock(mutex);
		forgets++;
		token.clear();
		refreshed.clear();
	}
	int count(int FakeTokens::*field)
	{
		std::lock_guard lock(mutex);
		return this->*field;
	}
	void set(const std::string &t)
	{
		std::lock_guard lock(mutex);
		token = refreshed = t;
	}
};

Endpoint mock()
{
	const char *port = std::getenv("VERSEFLOO_MOCK_PORT");
	const auto e = parse_endpoint("http://127.0.0.1:" + std::string(port ? port : ""));
	REQUIRE(e);
	return *e;
}

/// Each test uses its own name, so the mock server keeps its state separate.
struct Fixture {
	std::shared_ptr<FakeTokens> tokens;
	std::mutex mutex;
	std::condition_variable changed;
	std::vector<CommandResult> results;
	std::unique_ptr<SessionManager> manager;
	Subscription on_change, on_result; // declared last, so they end first

	explicit Fixture(const std::string &token) : tokens(std::make_shared<FakeTokens>(token))
	{
		manager = std::make_unique<SessionManager>(mock(), tokens, SessionManager::Options{50ms, 200ms, 5s});
		on_change = manager->on_change([this](const SnapshotPtr &) { changed.notify_all(); });
		on_result = manager->on_result([this](const CommandResult &r) {
			std::lock_guard lock(mutex);
			results.push_back(r);
			changed.notify_all();
		});
	}
	bool until(const std::function<bool(const SessionSnapshot &)> &ready, std::chrono::milliseconds limit = 5s)
	{
		const auto deadline = Clock::now() + limit;
		std::unique_lock lock(mutex);
		while (!ready(*manager->snapshot())) {
			if (Clock::now() >= deadline)
				return false;
			changed.wait_for(lock, 20ms);
		}
		return true;
	}
	CommandResult result(size_t index)
	{
		std::unique_lock lock(mutex);
		changed.wait_for(lock, 5s, [&] { return results.size() > index; });
		return index < results.size() ? results[index] : CommandResult{"", false, "no result", ""};
	}
	bool shows(const std::string &reference)
	{
		return until([&](const SessionSnapshot &s) { return s.item.reference == reference; });
	}
};
} // namespace

TEST_CASE("the manager connects, joins and follows commands", "[manager]")
{
	Fixture f("session-basic");
	CHECK(f.manager->snapshot()->link == Link::Disconnected);
	f.manager->start();
	REQUIRE(f.shows("John 3:16"));
	CHECK(f.manager->snapshot()->link == Link::Connected);
	CHECK(f.manager->snapshot()->church == "Grace Chapel");
	REQUIRE(f.manager->command("presentation.next"));
	CHECK(f.shows("John 3:17"));
	CHECK(f.result(0).ok);
	REQUIRE(f.manager->command("presentation.show_scripture", R"({"reference":"nonsense"})"));
	CHECK(f.result(1).code == "validation");
}

TEST_CASE("a dropped command is sent again with the same ID, and runs once", "[manager]")
{
	Fixture f("session-drop");
	f.manager->start();
	REQUIRE(f.shows("John 3:16"));
	// the mock runs this command, then drops the connection before it can send the ack
	REQUIRE(f.manager->command("presentation.next"));
	CHECK(f.until([](const SessionSnapshot &s) { return s.link == Link::Reconnecting; }));
	CHECK(f.result(0).ok);
	CHECK(f.shows("John 3:17")); // John 3:18 would mean that it ran twice
	std::this_thread::sleep_for(200ms);
	CHECK(f.manager->snapshot()->item.reference == "John 3:17");
}

TEST_CASE("an expired token is refreshed, then it connects", "[manager]")
{
	Fixture f("expired-token");
	f.tokens->refreshed = "session-refresh";
	f.manager->start();
	CHECK(f.shows("John 3:16"));
	CHECK(f.tokens->count(&FakeTokens::refreshes) == 1);
}

TEST_CASE("a token that stays refused is not refreshed in a tight loop", "[manager]")
{
	Fixture f("expired-token");
	f.manager->start();
	std::this_thread::sleep_for(1s);
	CHECK(f.manager->snapshot()->link != Link::Connected);
	CHECK(f.tokens->count(&FakeTokens::refreshes) >= 1);
	CHECK(f.tokens->count(&FakeTokens::refreshes) <= 12); // the 50-200 ms retries in this test allow about ten a second
}

TEST_CASE("when the server asks, the token is refreshed without disconnecting", "[manager]")
{
	Fixture f("session-live-refresh");
	f.manager->start();
	REQUIRE(f.shows("John 3:16"));
	std::atomic<bool> dropped{false};
	auto watch = f.manager->on_change([&](const SnapshotPtr &s) {
		if (s->link != Link::Connected)
			dropped = true;
	});
	REQUIRE(f.manager->command("presentation.clear")); // the mock sends auth.expired after this
	CHECK(f.result(0).ok);
	CHECK(f.until([&](const SessionSnapshot &) { return f.tokens->count(&FakeTokens::refreshes) == 1; }));
	CHECK_FALSE(dropped);
}

TEST_CASE("a forced sign-out deletes the sign-in, and signing in again reconnects", "[manager]")
{
	Fixture f("session-revoke");
	f.manager->start();
	REQUIRE(f.shows("John 3:16"));
	REQUIRE(f.manager->command("presentation.clear")); // the mock revokes the connection after this
	CHECK(f.until([](const SessionSnapshot &s) { return s.link == Link::SignedOut; }));
	CHECK(f.tokens->count(&FakeTokens::forgets) == 1);
	CHECK(f.manager->snapshot()->item.kind == ItemKind::Cleared);
	std::this_thread::sleep_for(400ms);
	CHECK(f.manager->snapshot()->link == Link::SignedOut); // it does not retry by itself
	CHECK(f.manager->command("presentation.next"));
	CHECK(f.result(1).code == "not_connected");

	f.tokens->set("session-again");
	f.manager->reconnect();
	CHECK(f.shows("John 3:16"));
}

TEST_CASE("a replaced connection stays stopped until the user reconnects", "[manager]")
{
	Fixture f("session-replace");
	f.manager->start();
	REQUIRE(f.shows("John 3:16"));
	REQUIRE(f.manager->command("presentation.clear")); // the mock replaces the connection after this
	CHECK(f.until([](const SessionSnapshot &s) { return s.link == Link::Disconnected; }));
	std::this_thread::sleep_for(400ms);
	CHECK(f.manager->snapshot()->link == Link::Disconnected);
	CHECK(f.tokens->count(&FakeTokens::forgets) == 0);
	f.manager->reconnect();
	CHECK(f.until([](const SessionSnapshot &s) { return s.link == Link::Connected && s.joined && s.state; }));
	// the screen was cleared before the connection was replaced, so the old verse must not come back
	CHECK(f.manager->snapshot()->item.kind == ItemKind::Cleared);
}

TEST_CASE("without a sign-in it waits, and a token problem is retried", "[manager]")
{
	Fixture f("");
	f.manager->start();
	CHECK(f.until([](const SessionSnapshot &s) { return s.link == Link::SignedOut; }));

	Fixture g("session-unavailable");
	g.tokens->status = TokenSource::Status::Unavailable;
	g.manager->start();
	CHECK(g.until([](const SessionSnapshot &s) { return s.link == Link::Reconnecting; }));
	{
		std::lock_guard lock(g.tokens->mutex);
		g.tokens->status = TokenSource::Status::Ok;
	}
	CHECK(g.shows("John 3:16"));
}

TEST_CASE("an unsupported plugin version is explained, not retried", "[manager]")
{
	Fixture f("old-version");
	f.manager->start();
	CHECK(f.until([](const SessionSnapshot &s) { return s.notice_code == "plugin_version_unsupported"; }));
	CHECK(f.manager->snapshot()->link == Link::Disconnected);
	std::this_thread::sleep_for(400ms);
	CHECK(f.manager->snapshot()->link == Link::Disconnected);

	// the same answer can come while renewing the token
	Fixture g("session-update");
	g.tokens->status = TokenSource::Status::UpdateRequired;
	g.manager->start();
	CHECK(g.until([](const SessionSnapshot &s) { return s.notice_code == "plugin_version_unsupported"; }));
	CHECK(g.manager->snapshot()->link == Link::Disconnected);
}

TEST_CASE("audio is sent only while this OBS is the source", "[manager]")
{
	Fixture f("session-audio");
	const std::vector<uint8_t> frame(3200, 1);
	CHECK_FALSE(f.manager->send_audio(frame)); // not started
	f.manager->start();
	REQUIRE(f.shows("John 3:16"));
	CHECK_FALSE(f.manager->send_audio(frame)); // not the source
	REQUIRE(f.manager->command("obs.audio.start"));
	REQUIRE(f.until([](const SessionSnapshot &s) { return s.publishing; }));
	for (int i = 0; i < 5; i++) {
		CHECK(f.manager->send_audio(frame));
		std::this_thread::sleep_for(20ms);
	}
	// the mock reports how many frames it received as the number of audience screens
	REQUIRE(f.until([](const SessionSnapshot &s) { return s.screens == 5; }));
	REQUIRE(f.manager->command("obs.audio.stop"));
	REQUIRE(f.until([](const SessionSnapshot &s) { return !s.publishing; }));
	CHECK_FALSE(f.manager->send_audio(frame));
}

TEST_CASE("stopping is quick in every state, and can be repeated", "[manager][lifetime]")
{
	const auto stops_quickly = [](Fixture &f) {
		const auto start = Clock::now();
		f.manager->stop();
		f.manager->stop();
		CHECK(Clock::now() - start < 3s);
		CHECK_FALSE(f.manager->command("presentation.next"));
		CHECK(f.manager->snapshot()->item.kind == ItemKind::Cleared); // nothing stays on screen
	};
	Fixture never("session-a");
	stops_quickly(never);
	Fixture connected("session-b");
	connected.manager->start();
	REQUIRE(connected.shows("John 3:16"));
	stops_quickly(connected);
	Fixture signed_out("");
	signed_out.manager->start();
	std::this_thread::sleep_for(50ms);
	stops_quickly(signed_out);
	Fixture hanging("hang"); // the mock accepts the connection but never replies
	hanging.manager->start();
	std::this_thread::sleep_for(200ms);
	stops_quickly(hanging);
	Fixture immediate("session-c");
	immediate.manager->start();
	stops_quickly(immediate);
}

TEST_CASE("sources and the dock can come and go while the connection changes", "[manager][lifetime][stress]")
{
	Fixture f("session-stress");
	f.manager->start();
	REQUIRE(f.shows("John 3:16"));
	std::atomic<bool> done{false};
	std::vector<std::thread> threads;
	for (int t = 0; t < 3; t++)
		threads.emplace_back([&] {
			while (!done) {
				auto seen = std::make_unique<std::atomic<int>>(0);
				auto sub = f.manager->on_change([raw = seen.get()](const SnapshotPtr &s) { raw->fetch_add(int(s->item.text.size())); });
				f.manager->snapshot();
				std::this_thread::yield();
				sub.reset(); // before `seen` is freed
			}
		});
	for (int i = 0; i < 20; i++) {
		f.manager->command("presentation.next");
		if (i % 5 == 4)
			f.manager->reconnect();
		std::this_thread::sleep_for(20ms);
	}
	done = true;
	for (auto &t : threads)
		t.join();
	CHECK(f.until([](const SessionSnapshot &s) { return s.link == Link::Connected && s.joined; }));
}
