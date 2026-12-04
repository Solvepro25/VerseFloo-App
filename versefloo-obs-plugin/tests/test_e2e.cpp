// SPDX-License-Identifier: GPL-2.0-or-later
// Hidden test: the plugin's sign-in and session code against the real VerseFloo API. Run it with
// tests/e2e_api.mjs, which starts the API, plays the church in a browser and checks its side.
#include <catch2/catch_test_macros.hpp>

#include <atomic>
#include <chrono>
#include <cstdlib>
#include <functional>
#include <iostream>
#include <memory>
#include <mutex>
#include <random>
#include <string>
#include <thread>
#include <vector>

#include "auth/sign_in.hpp"

using namespace versefloo;
using namespace std::chrono_literals;

namespace {
bool eventually(const std::function<bool()> &ready, std::chrono::milliseconds limit = 15s)
{
	const auto deadline = std::chrono::steady_clock::now() + limit;
	while (!ready()) {
		if (std::chrono::steady_clock::now() > deadline)
			return false;
		std::this_thread::sleep_for(20ms);
	}
	return true;
}

/// The script waits for these lines. They must never contain a token.
void tell(const std::string &line)
{
	std::cout << "E2E " << line << std::endl;
}
} // namespace

TEST_CASE("the plugin works with the real API", "[.e2e]")
{
	const char *api = std::getenv("VERSEFLOO_E2E_API");
	REQUIRE(api);
	const auto endpoint = parse_endpoint(api);
	REQUIRE(endpoint);

	const std::string entry = "VerseFloo OBS e2e " + std::to_string(std::random_device{}());
	struct Cleanup {
		std::string name;
		~Cleanup() { make_system_store(name)->erase(); }
	} cleanup{entry};
	const ClientInfo info{"E2E test PC", "windows", "11", "x64", "32.2.2", "1.0.0"};
	const auto make_sign_in = [&] {
		return std::make_shared<SignIn>(*endpoint, make_system_store(entry), info, SignIn::Options{});
	};

	{
		// 1. sign in through the browser
		auto sign_in = make_sign_in();
		SessionManager manager(*endpoint, sign_in, SessionManager::Options{});
		std::mutex mutex;
		std::vector<CommandResult> results;
		auto sub = manager.on_result([&](const CommandResult &r) {
			std::lock_guard lock(mutex);
			results.push_back(r);
		});
		const auto accepted = [&](size_t n) {
			return eventually([&] {
				       std::lock_guard lock(mutex);
				       return results.size() >= n;
			       }) &&
			       results[n - 1].ok;
		};
		sign_in->on_signed_in([&] { manager.reconnect(); });
		manager.start();
		REQUIRE(eventually([&] { return manager.snapshot()->link == Link::SignedOut; }));
		sign_in->begin();
		REQUIRE(eventually([&] { return sign_in->state().phase == SignInState::Phase::Waiting; }));
		CHECK(is_sign_in_page(sign_in->state().url, *endpoint));
		tell("CODE " + sign_in->state().user_code);
		REQUIRE(eventually([&] { return sign_in->state().phase == SignInState::Phase::SignedIn; }, 30s));
		CHECK_FALSE(sign_in->not_saved());

		// 2. join the session the console started, and receive its verse
		REQUIRE(eventually([&] { return manager.snapshot()->item.reference == "John 3:16"; }));
		const auto joined = manager.snapshot();
		CHECK(joined->link == Link::Connected);
		CHECK(joined->church == "Grace Chapel E2E");
		CHECK(joined->subscription_state == "TRIAL");
		CHECK(joined->item.text.find("For God so loved the world") == 0);
		CHECK(joined->item.translation == "KJV");
		CHECK_FALSE(joined->translations.empty());
		CHECK(joined->usage.allowance_seconds > 0);

		// 3. OBS to console
		REQUIRE(manager.command("presentation.next"));
		REQUIRE(eventually([&] { return manager.snapshot()->item.reference == "John 3:17"; }));
		CHECK(accepted(1));
		tell("SHOWED John 3:17");

		// 4. console to OBS
		REQUIRE(eventually([&] { return manager.snapshot()->item.reference == "Genesis 1:1"; }));

		// 5. every other command must match the real API's message format
		REQUIRE(manager.command("presentation.mode", R"({"mode":"manual"})"));
		CHECK(accepted(2));
		REQUIRE(manager.command("presentation.version.change", R"({"bibleCode":"KJV"})"));
		CHECK(accepted(3));
		REQUIRE(manager.command("presentation.settings.update", R"({"appearance":{"theme":"light","fontSize":72}})"));
		CHECK(accepted(4));
		CHECK(eventually([&] {
			const auto s = manager.snapshot();
			return s->state && s->state->appearance_json.find("72") != std::string::npos;
		}));
		REQUIRE(manager.command("presentation.show_scripture", R"({"reference":"Hezekiah 99:99"})"));
		CHECK_FALSE(accepted(5));
		CHECK(results[4].code == "validation");

		// 6. audio: become the source, send some, then stop
		REQUIRE(manager.command("obs.audio.start", R"({"takeover":false})"));
		REQUIRE(accepted(6));
		REQUIRE(eventually([&] { return manager.snapshot()->publishing; }));
		for (int i = 0; i < 10; i++) {
			CHECK(manager.send_audio(std::vector<uint8_t>(3200, 0)));
			std::this_thread::sleep_for(50ms);
		}
		CHECK(manager.snapshot()->notice_code != "audio_format");
		CHECK(manager.snapshot()->notice_code != "not_publisher");
		REQUIRE(manager.command("obs.audio.stop"));
		CHECK(accepted(7));
		CHECK(eventually([&] { return !manager.snapshot()->publishing; }));

		// 7. renewing the token keeps the live connection open
		const std::atomic<bool> keep_going{false};
		std::string before, after;
		REQUIRE(sign_in->get(before, false, keep_going) == TokenSource::Status::Ok);
		REQUIRE(sign_in->get(after, true, keep_going) == TokenSource::Status::Ok);
		CHECK(before != after);
		REQUIRE(manager.command("presentation.clear"));
		CHECK(accepted(8));
		CHECK(manager.snapshot()->link == Link::Connected);
		CHECK(manager.snapshot()->item.kind == ItemKind::Cleared);
		tell("CLEARED");
		manager.stop();
	}

	// 8. OBS restarts: the saved sign-in still works, with no browser
	auto sign_in = make_sign_in();
	SessionManager manager(*endpoint, sign_in, SessionManager::Options{});
	manager.start();
	REQUIRE(eventually([&] { return manager.snapshot()->link == Link::Connected && manager.snapshot()->joined; }));
	CHECK(manager.snapshot()->item.kind == ItemKind::Cleared); // the latest state, not an old verse

	// 9. the church removes this OBS's access
	tell("READY FOR REVOKE");
	REQUIRE(eventually([&] { return manager.snapshot()->link == Link::SignedOut; }));
	std::string saved;
	CHECK(eventually([&] { return make_system_store(entry)->load(saved) == SecureStore::Result::Missing; }));
	CHECK(manager.snapshot()->church.empty());
	tell("SIGNED OUT");
}
