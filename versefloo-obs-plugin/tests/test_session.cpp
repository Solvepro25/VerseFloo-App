// SPDX-License-Identifier: GPL-2.0-or-later
// The OBS side of the live protocol (docs/LIVE_PROTOCOL.md), with no threads or network. The test
// plays the server and controls the clock.
#include <catch2/catch_test_macros.hpp>

#include <chrono>
#include <string>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

#include "session/session_client.hpp"

using namespace versefloo;
using namespace std::chrono_literals;
using Json = nlohmann::json;

namespace {
struct Server {
	SessionClient client;
	SessionClient::Time now{};
	std::vector<Json> sent;

	void collect()
	{
		for (const auto &text : client.take_outgoing())
			sent.push_back(Json::parse(text));
	}
	/// Messages sent since the last call.
	std::vector<Json> take()
	{
		collect();
		return std::exchange(sent, {});
	}
	void receive(const Json &message) { client.on_message(message.dump(), now); }
	void after(std::chrono::milliseconds time)
	{
		now += time;
		client.tick(now);
	}
	void hello(bool live = true)
	{
		receive({{"type", "obs.connected"}, {"clientId", "obs:c1"}, {"church", "Grace Chapel"}, {"live", live}, {"support", "supported"},
			 {"subscription", {{"state", "ACTIVE"}, {"canGoLive", true}}},
			 {"usage", {{"usedSeconds", 60}, {"allowanceSeconds", 3600}, {"remainingSeconds", 3540}}},
			 {"defaultBibleCode", "KJV"}, {"translations", Json::array({{{"code", "KJV"}, {"name", "King James Version"}}})},
			 {"sessionId", nullptr}, {"version", 0}, {"sequence", 0}});
	}
	static Json state(int64_t version, int64_t sequence, const std::string &reference = "John 3:16")
	{
		return {{"sessionId", "s" + std::to_string(version)}, {"version", version}, {"sequence", sequence},
			{"item", {{"type", "scripture"}, {"text", "text of " + reference}, {"reference", reference}, {"version", "KJV"}, {"versionName", "King James Version"}, {"copyright", ""}}},
			{"bibleCode", "KJV"}, {"mode", "auto"}, {"appearance", nullptr}, {"listening", false}, {"provider", nullptr}, {"backup", false}, {"audioPublisher", nullptr}};
	}
	void snapshot(const Json &s, const std::string &token = "")
	{
		Json m = {{"type", "obs.session.state"}, {"snapshot", true}, {"state", s}, {"suggestions", Json::array()}, {"song", nullptr}, {"screens", 1}};
		if (!token.empty())
			m["resumeToken"] = token;
		receive(m);
	}
	void update(const Json &s, const std::string &type = "presentation.scripture") { receive({{"type", type}, {"state", s}}); }
	void ack(const Json &command, bool ok = true, const std::string &code = "")
	{
		Json m = {{"type", "command.ack"}, {"id", command.at("id")}, {"ok", ok}};
		if (!ok) {
			m["code"] = code;
			m["message"] = "Refused: " + code;
		}
		receive(m);
	}
	/// Connected and joined, showing John 3:16 at version 5, sequence 1.
	void join()
	{
		client.on_open(now);
		hello();
		snapshot(state(5, 1), "token-1");
		take();
	}
	std::string shown() const { return client.snapshot().item.reference; }
};

std::vector<std::string> types(const std::vector<Json> &messages)
{
	std::vector<std::string> out;
	for (const auto &m : messages)
		out.push_back(m.at("type").get<std::string>());
	return out;
}
using Types = std::vector<std::string>;
} // namespace

TEST_CASE("connecting says hello, then joins a live session", "[session]")
{
	Server s;
	CHECK(s.client.snapshot().link == Link::Disconnected);
	s.client.on_open(s.now);
	CHECK(types(s.take()) == Types{"obs.connect"});
	CHECK(s.client.snapshot().link == Link::Connecting);
	s.hello();
	CHECK(types(s.take()) == Types{"obs.session.join"});
	s.snapshot(Server::state(5, 1), "token-1");

	const auto &v = s.client.snapshot();
	CHECK(v.link == Link::Connected);
	CHECK(v.joined);
	CHECK(v.church == "Grace Chapel");
	CHECK(v.subscription_state == "ACTIVE");
	CHECK(v.can_go_live);
	CHECK(v.usage.remaining_seconds == 3540);
	REQUIRE(v.translations.size() == 1);
	CHECK(v.translations[0].code == "KJV");
	CHECK(v.screens == 1);
	CHECK(s.shown() == "John 3:16");
}

TEST_CASE("with nothing live it waits, then joins when a session starts", "[session]")
{
	Server s;
	s.client.on_open(s.now);
	s.hello(false);
	CHECK(types(s.take()) == Types{"obs.connect"});
	CHECK_FALSE(s.client.snapshot().joined);
	s.receive({{"type", "session.started"}, {"sessionId", "s9"}, {"version", 9}, {"sequence", 1}});
	CHECK(types(s.take()) == Types{"obs.session.join"});
}

TEST_CASE("a drop hides the content until a snapshot arrives, using each resume token once", "[session]")
{
	Server s;
	s.join();
	CHECK(s.client.on_close(1006) == CloseAction::Reconnect);
	CHECK(s.client.snapshot().link == Link::Reconnecting);
	CHECK(s.client.snapshot().item.kind == ItemKind::Cleared);
	CHECK_FALSE(s.client.snapshot().state);

	s.client.on_open(s.now);
	s.hello();
	auto sent = s.take();
	REQUIRE(types(sent) == Types{"obs.connect", "obs.session.resume"});
	CHECK(sent[1].at("resumeToken") == "token-1");
	CHECK(s.client.snapshot().item.kind == ItemKind::Cleared);

	// dropped again before the reply: the used token must not be sent again
	s.client.on_close(1006);
	s.client.on_open(s.now);
	s.hello();
	CHECK(types(s.take()) == Types{"obs.connect", "obs.session.join"});
	s.snapshot(Server::state(5, 4, "John 3:18"), "token-3");
	CHECK(s.shown() == "John 3:18");
}

TEST_CASE("when resuming fails it joins, and an empty reply to that clears the screen", "[session]")
{
	Server s;
	s.join();
	s.client.on_close(1006);
	s.client.on_open(s.now);
	s.hello();
	s.take();
	s.snapshot(nullptr);
	CHECK(types(s.take()) == Types{"obs.session.join"});
	s.snapshot(nullptr);
	CHECK(s.take().empty()); // no endless loop
	CHECK_FALSE(s.client.snapshot().joined);
	CHECK(s.client.snapshot().item.kind == ItemKind::Cleared);
}

TEST_CASE("updates apply in order, and a gap asks for one snapshot", "[session]")
{
	Server s;
	s.join();
	s.update(Server::state(5, 2, "John 3:17"));
	CHECK(s.shown() == "John 3:17");
	s.update(Server::state(5, 1, "John 3:16")); // late
	CHECK(s.shown() == "John 3:17");
	CHECK(s.take().empty());

	s.update(Server::state(5, 5, "John 3:20"));
	s.update(Server::state(5, 6, "John 3:21"));
	auto sent = s.take();
	REQUIRE(types(sent) == Types{"obs.session.resume"}); // one request, however many updates arrive
	CHECK_FALSE(sent[0].contains("resumeToken"));
	CHECK(s.client.snapshot().item.kind == ItemKind::Cleared);
	s.snapshot(Server::state(5, 6, "John 3:21"));
	CHECK(s.shown() == "John 3:21");

	s.update(Server::state(5, 9, "John 3:24"));
	s.take();
	s.after(11s); // the reply was lost, so ask again
	CHECK(types(s.take()) == Types{"obs.session.resume"});
}

TEST_CASE("malformed messages change nothing", "[session]")
{
	Server s;
	s.join();
	for (const char *bad : {"", "nope", "[]", "{}", R"({"type":5})", R"({"type":"presentation.scripture"})", R"({"type":"presentation.scripture","state":{}})",
				R"({"type":"command.ack"})", R"({"type":"usage.tick","usedSeconds":"many"})", R"({"type":"obs.connected","church":7})",
				R"({"type":"presentation.suggestion","scripture":[{"id":1}],"song":{"title":2}})", R"({"type":"brand.new.message"})"})
		s.client.on_message(bad, s.now);
	CHECK(s.shown() == "John 3:16");
	CHECK(s.client.snapshot().church == "Grace Chapel");
	CHECK(s.client.snapshot().usage.remaining_seconds == 3540);
	CHECK(s.take().empty());
}

TEST_CASE("a stopped session clears the screen, and late messages cannot bring it back", "[session]")
{
	Server s;
	s.join();
	s.update(Server::state(5, 2), "session.stopped");
	CHECK_FALSE(s.client.snapshot().joined);
	CHECK(s.client.snapshot().item.kind == ItemKind::Cleared);
	s.update(Server::state(5, 3));
	s.snapshot(Server::state(5, 9));
	CHECK(s.client.snapshot().item.kind == ItemKind::Cleared);

	// a new session is joined without its predecessor's token; a late stop for the old one is ignored
	s.take();
	s.receive({{"type", "session.started"}, {"sessionId", "s6"}, {"version", 6}, {"sequence", 1}});
	CHECK(types(s.take()) == Types{"obs.session.join"});
	s.snapshot(Server::state(6, 1, "Genesis 1:1"), "token-6");
	s.update(Server::state(5, 10), "session.stopped");
	CHECK(s.client.snapshot().joined);
	CHECK(s.shown() == "Genesis 1:1");
}

TEST_CASE("commands have unique IDs, and report success or the server's reason", "[session]")
{
	Server s;
	s.join();
	const auto a = s.client.command("presentation.next", "{}", s.now);
	const auto b = s.client.command("presentation.show_scripture", R"({"reference":"John 3:16"})", s.now);
	REQUIRE(a);
	REQUIRE(b);
	CHECK(*a != *b);
	auto sent = s.take();
	REQUIRE(types(sent) == Types{"presentation.next", "presentation.show_scripture"});
	CHECK(sent[0].at("id") == *a);
	CHECK(sent[1].at("reference") == "John 3:16");

	s.ack(sent[0]);
	s.ack(sent[1], false, "passage");
	const auto done = s.client.take_results();
	REQUIRE(done.size() == 2);
	CHECK(done[0].ok);
	CHECK_FALSE(done[1].ok);
	CHECK(done[1].id == *b);
	CHECK(done[1].code == "passage");
	CHECK(done[1].message == "Refused: passage");
	s.ack(sent[0]); // a repeated ack is ignored
	CHECK(s.client.take_results().empty());
}

TEST_CASE("command IDs stay unique when OBS restarts", "[session]")
{
	// the server remembers recent IDs for this connection, so a reused one would be ignored as a repeat
	Server before, after;
	before.join();
	after.join();
	const auto a = before.client.command("presentation.next", "{}", before.now);
	const auto b = after.client.command("presentation.next", "{}", after.now);
	REQUIRE(a);
	REQUIRE(b);
	CHECK(*a != *b);
	CHECK(a->size() <= 64); // the API's limit
}

TEST_CASE("a command that waited too long offline is not sent late", "[session]")
{
	Server s;
	s.join();
	s.client.command("presentation.next", "{}", s.now);
	s.client.on_close(1006);
	s.now += 5min;
	s.client.on_open(s.now);
	s.hello();
	s.take();
	s.snapshot(Server::state(5, 8), "token-2");
	CHECK(s.take().empty()); // a surprise "next verse" five minutes later would be worse than none
	const auto done = s.client.take_results();
	REQUIRE(done.size() == 1);
	CHECK(done[0].code == "timeout");
}

TEST_CASE("starting a session from OBS shows it, and does not lose the command's result", "[session]")
{
	Server s;
	s.client.on_open(s.now);
	s.hello(false);
	const auto id = s.client.command("obs.session.start", R"({"listen":true})", s.now);
	REQUIRE(id);
	const auto sent = s.take();
	// the order the API uses: announcement, snapshot, then the ack
	s.receive({{"type", "session.started"}, {"sessionId", "s8"}, {"version", 8}, {"sequence", 1}});
	s.snapshot(Server::state(8, 1, "Genesis 1:1"), "token-8");
	s.ack(sent.back());
	CHECK(s.take().empty()); // no extra join
	const auto done = s.client.take_results();
	REQUIRE(done.size() == 1);
	CHECK(done[0].id == *id);
	CHECK(done[0].ok);
	CHECK(s.client.snapshot().joined);

	// someone else started first: join that session instead
	Server t;
	t.client.on_open(t.now);
	t.hello(false);
	t.client.command("obs.session.start", R"({"listen":false})", t.now);
	t.ack(t.take().back(), false, "session_active");
	CHECK(types(t.take()) == Types{"obs.session.join"});
}

TEST_CASE("if the session cannot be reached for now, it tries again later", "[session]")
{
	Server s;
	s.client.on_open(s.now);
	s.hello();
	s.take();
	s.receive({{"type", "obs.session.state"}, {"snapshot", true}, {"state", nullptr}, {"reason", "timeout"}});
	CHECK(s.take().empty());
	s.after(11s);
	CHECK(types(s.take()) == Types{"obs.session.join"});
}

TEST_CASE("after a reconnect, unanswered commands are sent again with the same IDs", "[session]")
{
	Server s;
	s.join();
	s.client.command("presentation.next", "{}", s.now);
	s.client.command("presentation.clear", "{}", s.now);
	const auto before = s.take();
	s.ack(before[0]);
	s.client.on_close(1006);
	s.client.on_open(s.now);
	s.hello();
	CHECK(types(s.take()) == Types{"obs.connect", "obs.session.resume"}); // nothing is sent again until it has rejoined
	s.snapshot(Server::state(5, 3), "token-2");
	const auto again = s.take();
	REQUIRE(again.size() == 1);
	CHECK(again[0] == before[1]);
}

TEST_CASE("commands are never sent again into a different session, or when a repeat is unsafe", "[session]")
{
	Server s;
	s.join();
	s.client.command("presentation.next", "{}", s.now);
	s.client.on_close(1006);
	s.client.on_open(s.now);
	s.hello();
	s.take();
	s.snapshot(Server::state(7, 1, "Genesis 1:1"), "token-7");
	CHECK(s.take().empty());
	auto done = s.client.take_results();
	REQUIRE(done.size() == 1);
	CHECK(done[0].code == "session_changed");

	// the server does not remember obs.session.start
	Server t;
	t.client.on_open(t.now);
	t.hello(false);
	t.client.command("obs.session.start", R"({"listen":false})", t.now);
	CHECK(types(t.take()) == Types{"obs.connect", "obs.session.start"});
	t.client.on_close(1006);
	done = t.client.take_results();
	REQUIRE(done.size() == 1);
	CHECK(done[0].code == "disconnected");
}

TEST_CASE("commands that cannot be sent or answered fail clearly", "[session]")
{
	Server s;
	CHECK_FALSE(s.client.command("presentation.next", "{}", s.now)); // not connected
	s.join();
	CHECK_FALSE(s.client.command("presentation.next", "not json", s.now));
	CHECK_FALSE(s.client.command("presentation.next", R"({"type":"obs.session.stop"})", s.now)); // cannot change its type…
	CHECK_FALSE(s.client.command("presentation.next", R"({"id":"x"})", s.now));                  // …or its ID
	CHECK(s.take().empty());

	s.client.command("presentation.next", "{}", s.now);
	s.after(31s);
	const auto done = s.client.take_results();
	REQUIRE(done.size() == 1);
	CHECK(done[0].code == "timeout");
}

TEST_CASE("heartbeats measure latency, and a silent server counts as lost", "[session]")
{
	Server s;
	s.join();
	s.after(14s);
	CHECK(s.take().empty());
	s.after(2s);
	auto sent = s.take();
	REQUIRE(types(sent) == Types{"obs.heartbeat"});
	s.now += 40ms;
	s.receive({{"type", "obs.heartbeat"}, {"t", sent[0].at("t")}});
	CHECK(s.client.snapshot().latency_ms == 40);
	s.after(16s);
	sent = s.take();
	REQUIRE(types(sent) == Types{"obs.heartbeat"});
	CHECK(sent[0].at("latencyMs") == 40);
	CHECK_FALSE(s.client.is_lost(s.now));
	s.after(46s);
	CHECK(s.client.is_lost(s.now));
}

TEST_CASE("the dock gets suggestions, the song, usage, speech status and warnings", "[session]")
{
	Server s;
	s.join();
	s.receive({{"type", "presentation.suggestion"}, {"scripture", Json::array({{{"id", "JHN.3.16"}, {"reference", "John 3:16"}, {"confidence", 0.8}}})},
		   {"song", {{"songId", "song1"}, {"title", "Amazing Grace"}, {"credit", "John Newton"}, {"confidence", 0.9}, {"stanzas", {"One", "Two"}}, {"current", 1}}}});
	s.receive({{"type", "usage.tick"}, {"sessionSeconds", 125}, {"usedSeconds", 100}, {"allowanceSeconds", 3600}, {"remainingSeconds", 3500}});
	s.receive({{"type", "provider.status"}, {"state", "listening"}, {"provider", "DEEPGRAM"}, {"backup", true}, {"latencyMs", 300}});
	s.receive({{"type", "BACKUP_SPEECH"}, {"code", "BACKUP_SPEECH"}, {"message", "Using backup speech recognition."}});
	s.receive({{"type", "audience.presence"}, {"screens", 3}});
	s.receive({{"type", "subscription.changed"}, {"subscription", {{"state", "EXPIRED"}, {"canGoLive", false}}}});

	const auto &v = s.client.snapshot();
	REQUIRE(v.suggestions.size() == 1);
	CHECK(v.suggestions[0].id == "JHN.3.16");
	REQUIRE(v.song);
	CHECK(v.song->title == "Amazing Grace");
	CHECK(v.song->stanzas.size() == 2);
	CHECK(v.song->current == 1);
	CHECK(v.usage.remaining_seconds == 3500);
	CHECK(v.usage.session_seconds == 125);
	CHECK(v.speech_provider == "DEEPGRAM");
	CHECK(v.backup_speech);
	CHECK(v.speech_latency_ms == 300);
	CHECK(v.notice_code == "BACKUP_SPEECH");
	CHECK(v.screens == 3);
	CHECK(v.subscription_state == "EXPIRED");
	CHECK_FALSE(v.can_go_live);

	// none of this may look current after a drop
	s.client.on_close(1006);
	CHECK(s.client.snapshot().suggestions.empty());
	CHECK_FALSE(s.client.snapshot().song);
	CHECK_FALSE(s.client.snapshot().backup_speech);
	CHECK(s.client.snapshot().usage.session_seconds == 0);
	CHECK(s.client.snapshot().usage.remaining_seconds == 3500); // belongs to the account, not the session
}

TEST_CASE("it knows when this OBS is the audio source", "[session]")
{
	Server s;
	s.join();
	CHECK_FALSE(s.client.snapshot().publishing);
	auto mine = Server::state(5, 2);
	mine["listening"] = true;
	mine["audioPublisher"] = {{"clientId", "obs:c1"}, {"kind", "obs"}, {"label", "This OBS"}};
	s.update(mine, "presentation.state");
	CHECK(s.client.snapshot().publishing);
	auto other = Server::state(5, 3);
	other["listening"] = true;
	other["audioPublisher"] = {{"clientId", "console:1"}, {"kind", "console"}, {"label", "the web console"}};
	s.update(other, "presentation.state");
	CHECK_FALSE(s.client.snapshot().publishing);

	auto again = Server::state(5, 4);
	again["audioPublisher"] = mine["audioPublisher"];
	s.update(again, "presentation.state");
	s.client.on_close(1006);
	CHECK_FALSE(s.client.snapshot().publishing); // never capture audio while disconnected
}

TEST_CASE("sign-out, expiry and replacement each lead to the right action", "[session]")
{
	Server s;
	s.join();
	CHECK_FALSE(s.client.take_refresh_needed());
	s.receive({{"type", "auth.expired"}});
	CHECK(s.client.take_refresh_needed());
	CHECK_FALSE(s.client.take_refresh_needed()); // asked once
	CHECK(s.shown() == "John 3:16");             // the socket stays open while it refreshes

	s.receive({{"type", "force_logout"}, {"reason", "revoked-by-owner"}});
	CHECK(s.client.snapshot().item.kind == ItemKind::Cleared); // at once, without waiting for the close
	CHECK(s.client.on_close(4001) == CloseAction::SignOut);
	CHECK(s.client.snapshot().link == Link::SignedOut);
	CHECK(s.client.snapshot().church.empty()); // nothing from the old account is kept

	Server t;
	t.join();
	CHECK(t.client.on_close(4009) == CloseAction::Stop);
	CHECK(t.client.snapshot().link == Link::Disconnected);
}

TEST_CASE("an inactive subscription is explained, without retrying forever", "[session]")
{
	Server s;
	s.client.on_open(s.now);
	s.hello();
	s.take();
	s.receive({{"type", "error"}, {"code", "subscription_inactive"}, {"message", "Your VerseFloo subscription is not active."}});
	CHECK(s.client.snapshot().notice_code == "subscription_inactive");
	CHECK_FALSE(s.client.snapshot().joined);
	s.after(12s);
	CHECK(types(s.take()) == Types{}); // only a heartbeat may follow later, never another join
}
