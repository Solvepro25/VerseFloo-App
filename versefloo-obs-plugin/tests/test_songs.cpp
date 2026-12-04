// SPDX-License-Identifier: GPL-2.0-or-later
// The song library, against the mock API (tests/mock_server.py).
#include <catch2/catch_test_macros.hpp>

#include <atomic>
#include <chrono>
#include <cstdlib>
#include <string>
#include <thread>

#include "api/songs.hpp"

using namespace versefloo;
using namespace std::chrono_literals;

namespace {
const std::atomic<bool> kRun{false};

Endpoint mock()
{
	const char *port = std::getenv("VERSEFLOO_MOCK_PORT");
	const auto e = parse_endpoint("http://127.0.0.1:" + std::string(port ? port : ""));
	REQUIRE(e);
	return *e;
}

SongSearch search(const char *text, const char *token = "songs-token")
{
	return search_songs(mock(), token, text, 5s, kRun);
}
} // namespace

TEST_CASE("a song search sends exactly what was typed", "[songs]")
{
	for (const char *text : {"grace", "", "grace & peace", "50% off?#/..", "a+b=c", "Ọlọ́run", "\r\nX-Evil: 1"}) {
		INFO(text);
		const auto found = search(text);
		CHECK(found.error.empty());
		REQUIRE(found.songs.size() == 1);
		const SongResult &s = found.songs[0];
		CHECK(s.title == std::string("Found: ") + text);
		CHECK(s.id == "song-1");
		CHECK(s.author == "John Newton");
		CHECK(s.credits.empty()); // null in the reply
		CHECK(s.stanzas == 6);
		CHECK_FALSE(s.in_set);
	}
}

TEST_CASE("song search problems are explained, and nothing is half read", "[songs]")
{
	for (const char *text : {"mock:busy", "mock:wrong-type", "mock:missing-title", "mock:not-json"}) {
		INFO(text);
		const auto found = search(text);
		CHECK(found.songs.empty());
		CHECK_FALSE(found.error.empty());
	}
	const auto denied = search("grace", "denied");
	CHECK(denied.error == "VerseFloo is checking your sign-in. Try again in a moment.");
	CHECK(search("mock:slow-down").error == "Too many requests. Wait a minute and try again.");
	const auto offline = search_songs(*parse_endpoint("http://127.0.0.1:1"), "songs-token", "grace", 5s, kRun);
	CHECK(offline.error == "Cannot reach VerseFloo. Check your internet connection and try again.");
}

TEST_CASE("a song search stops quickly", "[songs]")
{
	std::atomic<bool> stop{false};
	std::thread later([&stop] {
		std::this_thread::sleep_for(100ms);
		stop = true;
	});
	const auto start = std::chrono::steady_clock::now();
	CHECK_FALSE(search_songs(mock(), "songs-token", "mock:hang", 20s, stop).error.empty());
	CHECK(std::chrono::steady_clock::now() - start < 3s);
	later.join();
}

TEST_CASE("a song is added to the set, and its ID cannot change the address", "[songs]")
{
	const auto add = [](const char *id) { return add_song_to_set(mock(), "songs-token", id, 5s, kRun); };
	CHECK(add("song-added").empty());
	CHECK(add("song-added").empty()); // twice is safe
	CHECK(add("missing") == "That song is no longer available.");
	CHECK(add("../../revoke?x=") == "That song is no longer available.");
	CHECK(add_song_to_set(mock(), "denied", "song-added", 5s, kRun) == "VerseFloo is checking your sign-in. Try again in a moment.");
}
