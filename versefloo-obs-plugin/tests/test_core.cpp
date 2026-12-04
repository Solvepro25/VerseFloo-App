// SPDX-License-Identifier: GPL-2.0-or-later
// Core rules with no OBS, Qt or network: ordering, parsing, queues, subscriptions, audio, reconnecting.
#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <limits>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <thread>
#include <vector>

#include "presentation/state.hpp"
#include "session/audio_framer.hpp"
#include "session/message_queue.hpp"
#include "session/publisher.hpp"
#include "websocket/backoff.hpp"

using namespace versefloo;
using namespace std::chrono_literals;

TEST_CASE("updates follow the server's ordering rules", "[ordering]")
{
	const Order local{3, 10};
	// the same table as versefloo-api/tests/unit/obs-domain.test.ts
	CHECK(accept_update(local, {3, 11}, false) == Accept::Apply);
	CHECK(accept_update(local, {3, 10}, false) == Accept::Stale);
	CHECK(accept_update(local, {3, 9}, false) == Accept::Stale);
	CHECK(accept_update(local, {2, 999}, false) == Accept::Stale);
	CHECK(accept_update(local, {3, 13}, false) == Accept::NeedSnapshot);
	CHECK(accept_update(local, {4, 1}, false) == Accept::NeedSnapshot);
	CHECK(accept_update(local, {3, 13}, true) == Accept::Apply);
	CHECK(accept_update(local, {4, 1}, true) == Accept::Apply);
	CHECK(accept_update(local, {3, 10}, true) == Accept::Apply);
	CHECK(accept_update(local, {3, 9}, true) == Accept::Stale);
	CHECK(accept_update(std::nullopt, {1, 1}, false) == Accept::NeedSnapshot);
	CHECK(accept_update(std::nullopt, {1, 7}, true) == Accept::Apply);
}

TEST_CASE("state parsing reads every field, including time-based versions", "[parse]")
{
	const auto s = parse_state(R"({"sessionId":"s1","version":1764550000000,"sequence":7,
		"item":{"type":"scripture","text":"In the beginning","reference":"Genesis 1:1","version":"KJV","versionName":"King James Version","copyright":"Public domain"},
		"bibleCode":"KJV","mode":"manual","appearance":{"fontSize":64,"textColor":"#FFFFFF"},"listening":true,"provider":"GEMINI","backup":false,
		"audioPublisher":{"clientId":"obs:1","kind":"obs","label":"Sound desk"}})");
	REQUIRE(s);
	CHECK(s->order == Order{1764550000000LL, 7});
	CHECK(s->item.kind == ItemKind::Scripture);
	CHECK(s->item.text == "In the beginning");
	CHECK(s->item.reference == "Genesis 1:1");
	CHECK(s->item.translation == "KJV");
	CHECK(s->item.copyright == "Public domain");
	CHECK_FALSE(s->auto_mode);
	CHECK(s->listening);
	REQUIRE(s->publisher);
	CHECK(s->publisher->client_id == "obs:1");
	CHECK(s->appearance_json.find("\"fontSize\":64") != std::string::npos);

	const auto song = parse_state(R"({"sessionId":"s1","version":1,"sequence":1,"item":{"type":"lyrics","song":"Amazing Grace","stanzaLabel":"Verse 1","lines":["One","Two"],"credits":"John Newton"},"bibleCode":"KJV","mode":"auto","appearance":null,"listening":false,"provider":null,"backup":false,"audioPublisher":null})");
	REQUIRE(song);
	CHECK(song->item.kind == ItemKind::Lyrics);
	CHECK(song->item.text == "One\nTwo");
	CHECK(song->item.title == "Amazing Grace");
	CHECK(song->item.credits == "John Newton");
	CHECK_FALSE(song->publisher);
}

TEST_CASE("malformed state is rejected, never partly applied", "[parse]")
{
	for (const char *bad : {"", "null", "[]", "{", "{}", R"({"sessionId":5})",
				R"({"sessionId":"s","version":-1,"sequence":1,"item":{"type":"waiting"},"bibleCode":"KJV","mode":"auto","listening":false,"backup":false})",
				R"({"sessionId":"s","version":1,"sequence":0,"item":{"type":"waiting"},"bibleCode":"KJV","mode":"auto","listening":false,"backup":false})",
				R"({"sessionId":"s","version":1,"sequence":1,"item":{"type":"mystery"},"bibleCode":"KJV","mode":"auto","listening":false,"backup":false})",
				R"({"sessionId":"s","version":1,"sequence":1,"item":{"type":"lyrics","song":"x","stanzaLabel":"y","lines":[1]},"bibleCode":"KJV","mode":"auto","listening":false,"backup":false})"})
		CHECK_FALSE(parse_state(bad));
}

TEST_CASE("the view never shows old content as current", "[ordering]")
{
	PresentationView view;
	State a;
	a.session_id = "s1";
	a.order = {5, 1};
	a.item.kind = ItemKind::Scripture;
	a.item.text = "John 3:16 text";
	CHECK(view.apply(a, false) == Accept::NeedSnapshot);
	CHECK(view.visible_item().kind == ItemKind::Cleared);

	view.set_connected(true);
	CHECK(view.apply(a, true) == Accept::Apply);
	CHECK(view.visible_item().text == "John 3:16 text");

	view.set_connected(false);
	CHECK(view.visible_item().kind == ItemKind::Cleared);
	// reconnecting alone is not enough: what it knew may be old, so it waits for a snapshot
	view.set_connected(true);
	CHECK(view.visible_item().kind == ItemKind::Cleared);
	State next = a;
	next.order.sequence = 2;
	CHECK(view.apply(next, false) == Accept::NeedSnapshot);
	CHECK(view.apply(next, true) == Accept::Apply);
	CHECK(view.visible_item().text == "John 3:16 text");

	// a gap: the last content may be wrong too, so it is hidden until the snapshot arrives
	State gap = next;
	gap.order.sequence = 9;
	CHECK(view.apply(gap, false) == Accept::NeedSnapshot);
	CHECK(view.visible_item().kind == ItemKind::Cleared);
	// a snapshot older than what was already applied must not bring old content back
	CHECK(view.apply(a, true) == Accept::Stale);
	CHECK(view.visible_item().kind == ItemKind::Cleared);
	CHECK(view.apply(gap, true) == Accept::Apply);
	CHECK(view.visible_item().text == "John 3:16 text");

	view.end_session();
	CHECK(view.visible_item().kind == ItemKind::Cleared);
	CHECK(view.apply(gap, true) == Accept::Stale); // a late snapshot of the ended session
}

TEST_CASE("message queue keeps order, drops only when full, and wakes on close", "[queue]")
{
	MessageQueue<int> q(2);
	CHECK(q.try_push(1));
	CHECK(q.try_push(2));
	CHECK_FALSE(q.try_push(3));
	CHECK(q.pop() == 1);
	CHECK(q.try_push(4));
	CHECK(q.pop() == 2);
	CHECK(q.pop() == 4);

	std::optional<int> got = 99;
	std::thread waiting([&] { got = q.pop(); });
	std::this_thread::sleep_for(20ms);
	q.close();
	waiting.join();
	CHECK_FALSE(got);
	CHECK_FALSE(q.try_push(5));
}

TEST_CASE("message queue loses and duplicates nothing under load", "[queue][stress]")
{
	constexpr int kProducers = 4, kEach = 5000;
	MessageQueue<int> q(64);
	std::set<int> seen;
	std::thread consumer([&] {
		while (auto v = q.pop())
			REQUIRE(seen.insert(*v).second);
	});
	std::vector<std::thread> producers;
	for (int p = 0; p < kProducers; p++)
		producers.emplace_back([&, p] {
			for (int i = 0; i < kEach; i++)
				while (!q.try_push(p * kEach + i))
					std::this_thread::yield();
		});
	for (auto &t : producers)
		t.join();
	q.close(); // items already queued are still delivered
	consumer.join();
	CHECK(seen.size() == size_t(kProducers * kEach));
}

TEST_CASE("after a subscription ends, its callback is not running and never runs again", "[lifetime]")
{
	Publisher<int> publisher;
	auto target = std::make_unique<std::atomic<int>>(0); // freed below: ASan reports a late callback
	auto *raw = target.get();
	std::atomic<bool> entered{false}, finished{false};
	auto sub = publisher.subscribe([&, raw](const int &) {
		entered = true;
		std::this_thread::sleep_for(30ms);
		raw->fetch_add(1);
		finished = true;
	});
	std::thread worker([&] { publisher.publish(1); });
	while (!entered)
		std::this_thread::yield();
	sub.reset(); // must wait for the running callback
	CHECK(finished);
	CHECK(raw->load() == 1);
	target.reset();
	publisher.publish(2);
	worker.join();
}

TEST_CASE("a subscription can end itself, and can outlive its publisher", "[lifetime]")
{
	auto publisher = std::make_unique<Publisher<int>>();
	int calls = 0;
	Subscription self;
	self = publisher->subscribe([&](const int &) {
		calls++;
		self.reset(); // must not deadlock
	});
	publisher->publish(1);
	publisher->publish(2);
	CHECK(calls == 1);

	Subscription late = publisher->subscribe([&](const int &) { calls++; });
	publisher.reset();
	late.reset(); // must not touch freed memory
	CHECK(calls == 1);
}

TEST_CASE("sources can be created and destroyed while updates arrive", "[lifetime][stress]")
{
	struct FakeSource {
		std::atomic<int> value{0};
		Subscription sub; // declared last, so it ends before the members its callback uses
		explicit FakeSource(Publisher<int> &p)
		{
			sub = p.subscribe([this](const int &v) { value = v; });
		}
	};
	Publisher<int> publisher;
	std::atomic<bool> stop{false};
	std::vector<std::thread> threads;
	for (int t = 0; t < 2; t++)
		threads.emplace_back([&] {
			for (int i = 0; !stop; i++)
				publisher.publish(i);
		});
	for (int t = 0; t < 4; t++)
		threads.emplace_back([&] {
			for (int i = 0; i < 2000; i++) {
				FakeSource a(publisher);
				FakeSource b(publisher);
			}
		});
	for (size_t t = 2; t < threads.size(); t++)
		threads[t].join();
	stop = true;
	threads[0].join();
	threads[1].join();
	CHECK(publisher.size() == 0);
}

TEST_CASE("audio becomes exact 100 ms mono PCM16 frames", "[audio]")
{
	std::vector<std::vector<uint8_t>> frames;
	AudioFramer framer([&](std::vector<uint8_t> f) { frames.push_back(std::move(f)); });
	std::vector<float> in(1000, 0.5f);
	framer.push(in.data(), in.size());
	CHECK(frames.empty());
	framer.push(in.data(), in.size()); // 2,000 samples: one frame and 400 left over
	REQUIRE(frames.size() == 1);
	CHECK(frames[0].size() == 3200);
	const int16_t first = int16_t(uint16_t(frames[0][0]) | uint16_t(frames[0][1]) << 8); // little-endian
	CHECK(first == 16384);
	framer.reset(); // audio left from before a pause is never mixed with new audio
	framer.push(in.data(), in.size());
	CHECK(frames.size() == 1);
}

TEST_CASE("audio conversion limits loud samples and silences invalid ones", "[audio]")
{
	CHECK(to_pcm16(2.0f) == 32767);
	CHECK(to_pcm16(-2.0f) == -32768);
	CHECK(to_pcm16(0.0f) == 0);
	CHECK(to_pcm16(std::numeric_limits<float>::quiet_NaN()) == 0);
	CHECK(to_pcm16(std::numeric_limits<float>::infinity()) == 32767);
}

TEST_CASE("reconnect delays grow, stay within limits, vary, and reset", "[reconnect]")
{
	Backoff b(500ms, 10s, 42);
	std::chrono::milliseconds cap = 500ms;
	for (int i = 0; i < 12; i++) {
		const auto d = b.next();
		CHECK(d >= cap / 2);
		CHECK(d <= cap);
		cap = std::min<std::chrono::milliseconds>(cap * 2, 10s);
	}
	b.reset();
	CHECK(b.next() <= 500ms);
	Backoff x(500ms, 10s, 1), y(500ms, 10s, 2);
	bool differs = false;
	for (int i = 0; i < 5; i++)
		differs |= x.next() != y.next();
	CHECK(differs);
}

TEST_CASE("close codes decide whether to reconnect", "[reconnect]")
{
	CHECK(after_close(1006) == CloseAction::Reconnect);
	CHECK(after_close(1000) == CloseAction::Reconnect);
	CHECK(after_close(4401) == CloseAction::RefreshThenReconnect);
	CHECK(after_close(4001) == CloseAction::SignOut);
	CHECK(after_close(4009) == CloseAction::Stop);
}
