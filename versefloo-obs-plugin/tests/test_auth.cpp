// SPDX-License-Identifier: GPL-2.0-or-later
// Sign-in, token renewal and secure storage, against the mock API (tests/mock_server.py).
#include <catch2/catch_test_macros.hpp>

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdlib>
#include <memory>
#include <mutex>
#include <random>
#include <string>
#include <thread>
#include <vector>

#include <nlohmann/json.hpp>

#include "api/http.hpp"
#include "auth/sign_in.hpp"

using namespace versefloo;
using namespace std::chrono_literals;
using Json = nlohmann::json;
using Phase = SignInState::Phase;
using Status = TokenSource::Status;

namespace {
const std::atomic<bool> kRun{false};

std::string mock_url()
{
	const char *port = std::getenv("VERSEFLOO_MOCK_PORT");
	return "http://127.0.0.1:" + std::string(port ? port : "");
}

Endpoint mock()
{
	const auto e = parse_endpoint(mock_url());
	REQUIRE(e);
	return *e;
}

/// What the store holds. It outlives the store, like real storage when OBS restarts.
struct Disk {
	std::mutex mutex;
	std::string secret;
	bool broken = false;
	std::vector<std::string> history; ///< Every value saved, in order.

	Json value()
	{
		std::lock_guard lock(mutex);
		return secret.empty() ? Json() : Json::parse(secret);
	}
};

struct MemoryStore : SecureStore {
	std::shared_ptr<Disk> disk;
	explicit MemoryStore(std::shared_ptr<Disk> d) : disk(std::move(d)) {}
	Result load(std::string &out) override
	{
		std::lock_guard lock(disk->mutex);
		if (disk->broken)
			return Result::Failed;
		out = disk->secret;
		return out.empty() ? Result::Missing : Result::Ok;
	}
	Result save(const std::string &s) override
	{
		std::lock_guard lock(disk->mutex);
		if (disk->broken)
			return Result::Failed;
		disk->secret = s;
		disk->history.push_back(s);
		return Result::Ok;
	}
	Result erase() override
	{
		std::lock_guard lock(disk->mutex);
		disk->secret.clear();
		return Result::Ok;
	}
};

std::shared_ptr<Disk> stored(const std::string &refresh_token, const std::string &api = mock_url())
{
	auto disk = std::make_shared<Disk>();
	disk->secret = Json{{"v", 1}, {"api", api}, {"connectionId", "c1"}, {"refreshToken", refresh_token}}.dump();
	return disk;
}

std::unique_ptr<SignIn> sign_in(const std::shared_ptr<Disk> &disk, const std::string &name = "test")
{
	return std::make_unique<SignIn>(mock(), std::make_unique<MemoryStore>(disk), ClientInfo{name, "windows", "11", "x64", "32.2.2", "1.0.0"},
					SignIn::Options{20ms, 3s});
}

struct Watch {
	std::mutex mutex;
	std::condition_variable changed;
	std::vector<SignInState> seen;
	Subscription sub;
	explicit Watch(SignIn &s)
	{
		sub = s.on_change([this](const SignInState &state) {
			std::lock_guard lock(mutex);
			seen.push_back(state);
			changed.notify_all();
		});
	}
	SignInState until(Phase phase)
	{
		std::unique_lock lock(mutex);
		changed.wait_for(lock, 8s, [&] { return !seen.empty() && seen.back().phase == phase; });
		return seen.empty() ? SignInState{} : seen.back();
	}
};

/// What the mock has recorded, for checks that must not rely on the plugin's own view.
Json mock_log()
{
	const auto r = http_request(mock(), "GET", "/auth-log", "", std::nullopt, 5s, kRun);
	REQUIRE(r.status == 200);
	return Json::parse(r.body);
}

int count(const std::string &key)
{
	const Json log = mock_log();
	return log.contains(key) ? log.at(key).get<int>() : 0;
}

Status get(SignIn &s, std::string &token, bool refresh = false)
{
	token.clear();
	return s.get(token, refresh, kRun);
}
} // namespace

TEST_CASE("only VerseFloo pages can be opened for sign-in", "[auth]")
{
	const auto live = *parse_endpoint("https://api.versefloo.com");
	const auto local = *parse_endpoint("http://localhost:4000");
	CHECK(is_sign_in_page("https://app.versefloo.com/integrations/obs/authorize?code=BCDF-GHJK", live));
	CHECK(is_sign_in_page("https://versefloo.com/x", live));
	CHECK(is_sign_in_page("http://localhost:3001/integrations/obs/authorize?code=BCDF-GHJK", local));
	for (const char *bad : {"http://app.versefloo.com/x", "http://localhost:3001/x", "https://versefloo.com.evil.example/x", "https://evilversefloo.com/x",
				"https://evil.example/?versefloo.com", "https://versefloo.com@evil.example/x", "https://evil.example\\@versefloo.com/x", "file:///C:/x.exe",
				"javascript:alert(1)", "ms-settings:", "C:\\Windows\\System32\\calc.exe", "https://versefloo.com/a b", "https://versefloo.com/\r\nx",
				"https://versefloo.com/\"&calc", "https://.versefloo.com/x", "https://versefloo.com:444/x", ""})
		CHECK_FALSE(is_sign_in_page(bad, live));
	CHECK_FALSE(is_sign_in_page("http://localhost.evil.example/x", local));
	CHECK_FALSE(is_sign_in_page("http://localhost:3001@evil.example/x", local));
}

TEST_CASE("browser sign-in waits for approval, obeys the server's pace, and is saved", "[auth]")
{
	auto disk = std::make_shared<Disk>();
	std::string token;
	{
		auto s = sign_in(disk, "approve");
		CHECK(get(*s, token) == Status::SignedOut);
		std::atomic<int> signed_in{0};
		s->on_signed_in([&] { signed_in++; });
		Watch w(*s);
		s->begin();
		s->begin(); // ignored while one is running
		const auto waiting = w.until(Phase::Waiting);
		CHECK(waiting.user_code == "BCDF-GHJK");
		CHECK(waiting.url == "http://localhost:3001/integrations/obs/authorize?code=BCDF-GHJK");
		CHECK(w.until(Phase::SignedIn).phase == Phase::SignedIn);
		CHECK(s->state().user_code.empty()); // no longer needed
		CHECK(count("approve:start") == 1);
		CHECK(count("approve:too-fast") == 0); // it waited longer after slow_down
		CHECK(get(*s, token) == Status::Ok);
		CHECK_FALSE(token.empty());
		CHECK_FALSE(s->not_saved());
		for (int i = 0; i < 50 && signed_in == 0; i++)
			std::this_thread::sleep_for(10ms);
		CHECK(signed_in == 1);
	}
	const Json saved = disk->value();
	CHECK(saved.at("refreshToken") == "rt-approve-1");
	CHECK(saved.at("api") == mock_url());
	CHECK(disk->secret.find(token) == std::string::npos); // access tokens stay in memory only

	// OBS restarts
	auto again = sign_in(disk);
	CHECK(get(*again, token) == Status::Ok);
	CHECK(disk->value().at("refreshToken") == "rt-approve-2");
	CHECK_FALSE(disk->value().contains("rotationKey"));
}

TEST_CASE("sign-in problems are explained, and nothing is saved", "[auth]")
{
	for (const std::string name : {"deny", "expire", "old", "evil-url", "bad-code", "bad-reply"}) {
		INFO(name);
		auto disk = std::make_shared<Disk>();
		auto s = sign_in(disk, name);
		Watch w(*s);
		s->begin();
		const auto failed = w.until(Phase::Failed);
		CHECK(failed.phase == Phase::Failed);
		CHECK_FALSE(failed.message.empty());
		CHECK(failed.url.empty());
		CHECK(failed.user_code.empty());
		CHECK(disk->value().is_null());
		std::string token;
		CHECK(get(*s, token) == Status::SignedOut);
		{
			std::lock_guard lock(w.mutex);
			if (name == "evil-url" || name == "bad-code") // never even shown
				for (const auto &state : w.seen)
					CHECK(state.phase != Phase::Waiting);
		}
		// the user can try again
		s->begin();
		CHECK(s->state().phase != Phase::Idle);
	}
}

TEST_CASE("a short outage while waiting for approval does not end the sign-in", "[auth]")
{
	auto disk = std::make_shared<Disk>();
	auto s = sign_in(disk, "flaky");
	Watch w(*s);
	s->begin();
	CHECK(w.until(Phase::SignedIn).phase == Phase::SignedIn);
}

TEST_CASE("sign-in can be cancelled quickly, and then started again", "[auth]")
{
	auto disk = std::make_shared<Disk>();
	auto s = sign_in(disk, "never");
	Watch w(*s);
	s->begin();
	REQUIRE(w.until(Phase::Waiting).phase == Phase::Waiting);
	const auto start = std::chrono::steady_clock::now();
	s->cancel();
	s->cancel();
	CHECK(std::chrono::steady_clock::now() - start < 3s);
	CHECK(s->state().phase == Phase::Idle);
	CHECK(s->state().user_code.empty());
	s->begin();
	CHECK(w.until(Phase::Waiting).phase == Phase::Waiting);
} // the destructor must stop the sign-in that is still waiting

TEST_CASE("other workers can use the current access token, and tell when the account changes", "[auth]")
{
	SignIn auth(mock(), std::make_unique<MemoryStore>(stored("rt-current-1")), {"current", "windows", "11", "x64", "32.0.0", "1.0.0"}, {});
	CHECK_FALSE(auth.current_token()); // it never uses the network or storage itself
	std::string token;
	REQUIRE(auth.get(token, false, kRun) == Status::Ok);
	const auto current = auth.current_token();
	REQUIRE(current);
	CHECK(current->value == token);
	CHECK(current->account == auth.account());

	REQUIRE(auth.get(token, true, kRun) == Status::Ok);
	CHECK(auth.current_token()->value == token);
	CHECK(auth.account() == current->account); // renewing does not change the account
	auth.sign_out();
	CHECK_FALSE(auth.current_token());
	CHECK(auth.account() != current->account);
}

TEST_CASE("a valid access token is reused, and renewed when asked", "[auth]")
{
	auto disk = stored("rt-normal-1");
	auto s = sign_in(disk);
	std::string a, b, c;
	CHECK(get(*s, a) == Status::Ok);
	CHECK(get(*s, b) == Status::Ok);
	CHECK(a == b);
	CHECK(disk->value().at("refreshToken") == "rt-normal-2");
	CHECK(get(*s, c, true) == Status::Ok);
	CHECK(c != a);
	CHECK(disk->value().at("refreshToken") == "rt-normal-3");
}

TEST_CASE("an access token that is about to expire is renewed first", "[auth]")
{
	auto s = sign_in(stored("rt-shortlived-1"));
	std::string a, b;
	CHECK(get(*s, a) == Status::Ok);
	CHECK(get(*s, b) == Status::Ok);
	CHECK(a != b);
}

TEST_CASE("if a renewal's reply is lost, the sign-in survives, even if OBS restarts", "[auth]")
{
	auto disk = stored("rt-lost-1");
	std::string token;
	{
		auto s = sign_in(disk);
		CHECK(get(*s, token) == Status::Unavailable); // the server renewed it, but the reply never arrived
	}
	// the key was saved before the request, so it is still there after a restart
	const Json saved = disk->value();
	CHECK(saved.at("refreshToken") == "rt-lost-1");
	const auto key = saved.at("rotationKey").get<std::string>();
	CHECK(key.size() == 43); // 32 random bytes in base64url
	CHECK(key.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_") == std::string::npos);

	auto restarted = sign_in(disk);
	CHECK(get(*restarted, token) == Status::Ok);
	CHECK(disk->value().at("refreshToken") == "rt-lost-2");
	CHECK_FALSE(disk->value().contains("rotationKey"));
	CHECK(count("theft") == 0);

	// every renewal uses a new key
	CHECK(get(*restarted, token, true) == Status::Ok);
	std::vector<std::string> keys;
	for (const auto &entry : disk->history)
		if (const Json j = Json::parse(entry); j.contains("rotationKey"))
			keys.push_back(j.at("rotationKey").get<std::string>());
	REQUIRE(keys.size() == 2);
	CHECK(keys[0] != keys[1]);
}

TEST_CASE("server problems keep the sign-in, but a refused token deletes it", "[auth]")
{
	std::string token;
	auto busy = stored("rt-busy-1");
	CHECK(get(*sign_in(busy), token) == Status::Unavailable);
	CHECK(busy->value().at("refreshToken") == "rt-busy-1");

	auto old = stored("rt-old-1");
	CHECK(get(*sign_in(old), token) == Status::UpdateRequired);
	CHECK(old->value().at("refreshToken") == "rt-old-1"); // it works again after updating

	auto garbled = stored("rt-garbled-1");
	CHECK(get(*sign_in(garbled), token) == Status::Unavailable);
	CHECK_FALSE(garbled->value().is_null());

	auto revoked = stored("rt-revoked-1");
	auto s = sign_in(revoked);
	CHECK(get(*s, token) == Status::SignedOut);
	CHECK(token.empty());
	CHECK(revoked->value().is_null());
	CHECK(get(*s, token) == Status::SignedOut);
}

TEST_CASE("a saved token is only sent to the server it came from", "[auth]")
{
	auto disk = stored("rt-elsewhere-1", "https://api.versefloo.com");
	std::string token;
	CHECK(get(*sign_in(disk), token) == Status::SignedOut);
	CHECK(count("refresh:rt-elsewhere-1") == 0);
	CHECK(disk->value().at("refreshToken") == "rt-elsewhere-1"); // left alone for that server
}

TEST_CASE("damaged or unavailable storage is handled safely", "[auth]")
{
	std::string token;
	for (const char *bad : {"not json", "[]", "{}", R"({"v":2})", R"({"v":1,"api":5})", R"({"v":1,"api":"x","connectionId":"c","refreshToken":"a\r\nb"})"}) {
		auto disk = std::make_shared<Disk>();
		disk->secret = bad;
		CHECK(get(*sign_in(disk), token) == Status::SignedOut);
	}

	// storage that is locked is not the same as being signed out
	auto locked = stored("rt-locked-1");
	locked->broken = true;
	auto s = sign_in(locked);
	CHECK(get(*s, token) == Status::Unavailable);
	{
		std::lock_guard lock(locked->mutex);
		locked->broken = false;
	}
	CHECK(get(*s, token) == Status::Ok);

	// if saving fails during a service, the service continues and the dock can warn the user
	{
		std::lock_guard lock(locked->mutex);
		locked->broken = true;
	}
	CHECK(get(*s, token, true) == Status::Ok);
	CHECK(s->not_saved());
	{
		std::lock_guard lock(locked->mutex);
		locked->broken = false;
	}
	CHECK(get(*s, token, true) == Status::Ok);
	CHECK_FALSE(s->not_saved());
}

TEST_CASE("signing out deletes the sign-in at once, then tells the server", "[auth]")
{
	auto disk = stored("rt-signout-1");
	auto s = sign_in(disk);
	std::string token;
	REQUIRE(get(*s, token) == Status::Ok);
	s->sign_out();
	CHECK(disk->value().is_null());
	CHECK(get(*s, token) == Status::SignedOut);
	CHECK(s->state().phase == Phase::Idle);
	for (int i = 0; i < 100 && count("revoke:rt-signout-2") == 0; i++)
		std::this_thread::sleep_for(20ms);
	CHECK(count("revoke:rt-signout-2") == 1);
	s->sign_out(); // safe to repeat
	CHECK(count("revoke:rt-signout-2") == 1);
}

TEST_CASE("a sign-in found only in storage is also revoked on the server", "[auth]")
{
	auto disk = stored("rt-unused-1");
	auto s = sign_in(disk);
	s->sign_out(); // before it was ever loaded
	CHECK(disk->value().is_null());
	for (int i = 0; i < 100 && count("revoke:rt-unused-1") == 0; i++)
		std::this_thread::sleep_for(20ms);
	CHECK(count("revoke:rt-unused-1") == 1);
}

TEST_CASE("signing out during a renewal cannot bring the sign-in back", "[auth]")
{
	auto disk = stored("rt-slow-1"); // the mock answers this renewal after half a second
	auto s = sign_in(disk);
	std::string token;
	Status status = Status::Ok;
	std::thread renewing([&] { status = get(*s, token); });
	std::this_thread::sleep_for(150ms);
	s->sign_out();
	renewing.join();
	CHECK(status == Status::SignedOut);
	CHECK(token.empty());
	CHECK(disk->value().is_null());
	// the server had already created a newer token, so that one must be revoked too
	for (int i = 0; i < 150 && count("revoke:rt-slow-2") == 0; i++)
		std::this_thread::sleep_for(20ms);
	CHECK(count("revoke:rt-slow-2") == 1);
}

TEST_CASE("the server ending the sign-in deletes it without calling the server again", "[auth]")
{
	auto disk = stored("rt-forget-1");
	auto s = sign_in(disk);
	std::string token;
	REQUIRE(get(*s, token) == Status::Ok);
	s->forget();
	CHECK(disk->value().is_null());
	CHECK(get(*s, token) == Status::SignedOut);
	std::this_thread::sleep_for(200ms);
	CHECK(count("revoke:rt-forget-2") == 0);
}

// Uses the real operating system storage, with its own temporary entry that is always removed.
TEST_CASE("the operating system's secure storage works", "[auth][system-store]")
{
	const std::string name = "VerseFloo OBS test " + std::to_string(std::random_device{}());
	struct Cleanup {
		std::string name;
		~Cleanup() { make_system_store(name)->erase(); }
	} cleanup{name};
	std::string value = "unchanged";
	auto store = make_system_store(name);
	if (store->load(value) == SecureStore::Result::Failed)
		SKIP("secure storage is not available here");
	CHECK(store->load(value) == SecureStore::Result::Missing);
	CHECK(store->erase() == SecureStore::Result::Ok);
	const std::string secret = std::string("{\"token\":\"caf\xC3\xA9 ") + std::string(700, 'x') + "\"}";
	REQUIRE(store->save(secret) == SecureStore::Result::Ok);
	CHECK(make_system_store(name)->load(value) == SecureStore::Result::Ok); // a new object, as after a restart
	CHECK(value == secret);
	CHECK(store->save("short") == SecureStore::Result::Ok); // replaces it
	CHECK(store->load(value) == SecureStore::Result::Ok);
	CHECK(value == "short");
	CHECK(make_system_store(name + " other")->load(value) == SecureStore::Result::Missing);
	CHECK(store->erase() == SecureStore::Result::Ok);
	CHECK(store->load(value) == SecureStore::Result::Missing);
}
