// SPDX-License-Identifier: GPL-2.0-or-later
// Nothing here may log a code, key or token, or put one in an error message.
#include "auth/sign_in.hpp"

#include <algorithm>
#include <array>
#include <condition_variable>
#include <cstdint>
#include <deque>
#include <exception>
#include <mutex>
#include <optional>
#include <random>
#include <thread>
#include <utility>

#include <nlohmann/json.hpp>

#include "api/http.hpp"

namespace versefloo {

using Json = nlohmann::json;
using namespace std::chrono_literals;
using Clock = std::chrono::steady_clock;
using std::chrono::milliseconds;
using Phase = SignInState::Phase;

namespace {
constexpr const char *kTokenPath = "/v1/obs/device-token";
constexpr const char *kDeviceGrant = "urn:ietf:params:oauth:grant-type:device_code";
constexpr const char *kUpdateMessage =
	"This version of the VerseFloo plugin is no longer supported. Download the latest version from versefloo.com.";
/// Renew this long before a token expires, so it cannot expire on its way to the server.
constexpr auto kExpiryMargin = 60s;
constexpr milliseconds kSlowDown{5'000};
constexpr milliseconds kLongestPoll{30'000};

Json parse(const std::string &text)
{
	return Json::parse(text, nullptr, /* allow_exceptions */ false);
}

std::string text(const Json &o, const char *key)
{
	if (!o.is_object())
		return {};
	const auto it = o.find(key);
	return it != o.end() && it->is_string() ? it->get<std::string>() : std::string();
}

/// A number from 0 to a day, in seconds, or nothing.
std::optional<double> seconds(const Json &o, const char *key)
{
	if (!o.is_object())
		return std::nullopt;
	const auto it = o.find(key);
	if (it == o.end() || !it->is_number())
		return std::nullopt;
	const double v = it->get<double>();
	return v >= 0 && v <= 86'400 ? std::optional<double>(v) : std::nullopt;
}

milliseconds to_ms(double s)
{
	return milliseconds(int64_t(s * 1000));
}

struct ApiError {
	std::string code;
	std::string message;
	std::optional<double> interval;
};

ApiError api_error(const HttpResponse &r)
{
	const Json body = parse(r.body);
	if (!body.is_object() || !body.contains("error") || !body["error"].is_object())
		return {};
	const Json &e = body["error"];
	ApiError out{text(e, "code"), text(e, "message"), std::nullopt};
	if (e.contains("details"))
		out.interval = seconds(e["details"], "interval");
	return out;
}

/// 32 random bytes in base64url, without padding. std::random_device uses a secure system generator
/// on all three target platforms.
std::string random_key()
{
	static constexpr char kAlphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
	std::random_device device;
	std::array<uint8_t, 33> bytes{}; // the last byte stays zero: 32 bytes are 42 full characters and 4 spare bits
	for (size_t i = 0; i < 32; i++)
		bytes[i] = uint8_t(device() & 0xFF);
	std::string out;
	for (size_t i = 0; i < bytes.size(); i += 3) {
		const uint32_t v = uint32_t(bytes[i]) << 16 | uint32_t(bytes[i + 1]) << 8 | uint32_t(bytes[i + 2]);
		for (int shift = 18; shift >= 0; shift -= 6)
			out += kAlphabet[(v >> shift) & 63u];
	}
	out.resize(43);
	return out;
}

bool is_user_code(const std::string &code)
{
	if (code.size() != 9 || code[4] != '-')
		return false;
	for (size_t i = 0; i < code.size(); i++) {
		const char c = code[i];
		if (i != 4 && !((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')))
			return false;
	}
	return true;
}

struct Credential {
	std::string connection_id;
	std::string refresh_token;
	/// Saved before a renewal is sent and deleted once it succeeds. While it exists, a renewal may have
	/// reached the server without its reply arriving, so the same request must be sent again.
	std::string rotation_key;
};

struct Tokens {
	Credential credential;
	std::string access_token;
	Clock::time_point expires;
};

std::optional<Tokens> parse_tokens(const HttpResponse &r)
{
	const Json body = parse(r.body);
	Tokens t;
	t.credential.connection_id = text(body, "connectionId");
	t.credential.refresh_token = text(body, "refreshToken");
	t.access_token = text(body, "accessToken");
	const auto life = seconds(body, "expiresIn");
	if (!is_safe_token(t.credential.connection_id) || !is_safe_token(t.credential.refresh_token) || !is_safe_token(t.access_token) ||
	    !life)
		return std::nullopt;
	t.expires = Clock::now() + to_ms(*life);
	return t;
}
} // namespace

bool is_sign_in_page(std::string_view url, const Endpoint &api)
{
	const auto safe = [](char c) {
		return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') ||
		       std::string_view("-._~/?&=%:").find(c) != std::string_view::npos;
	};
	if (!std::all_of(url.begin(), url.end(), safe))
		return false;
	const bool https = url.starts_with("https://");
	if (!https && !url.starts_with("http://"))
		return false;
	url.remove_prefix(https ? 8 : 7);
	const size_t slash = url.find('/');
	if (slash == std::string_view::npos)
		return false;
	std::string_view host = url.substr(0, slash);

	if (!https) {
		// only for developers, and only when the API is on this computer too
		if (api.tls)
			return false;
		if (const size_t colon = host.find(':'); colon != std::string_view::npos) {
			const std::string_view port = host.substr(colon + 1);
			if (port.empty() || port.find_first_not_of("0123456789") != std::string_view::npos)
				return false;
			host = host.substr(0, colon);
		}
		return host == "localhost" || host == "127.0.0.1";
	}
	constexpr std::string_view kDomain = "versefloo.com";
	if (host == kDomain)
		return true;
	if (!host.ends_with(kDomain))
		return false;
	std::string_view prefix = host.substr(0, host.size() - kDomain.size()); // such as "app."
	return prefix.size() >= 2 && prefix.ends_with('.') && prefix.front() != '.' &&
	       prefix.find_first_not_of("abcdefghijklmnopqrstuvwxyz0123456789-.") == std::string_view::npos &&
	       prefix.find("..") == std::string_view::npos;
}

struct SignIn::Impl {
	Impl(Endpoint a, std::unique_ptr<SecureStore> s, ClientInfo i, Options o)
		: api(std::move(a)),
		  api_name((api.tls ? "https://" : "http://") + api.host_header()),
		  store(std::move(s)),
		  info(std::move(i)),
		  options(o)
	{
	}

	const Endpoint api;
	const std::string api_name; ///< Saved with the token, so it is only ever sent to this server.
	const std::unique_ptr<SecureStore> store;
	const ClientInfo info;
	const Options options;

	/* the sign-in. Never held during a network request. */
	std::mutex data;
	bool loaded = false;
	bool other_server = false; ///< Storage holds a sign-in for another server, which must be left alone.
	std::optional<Credential> credential;
	std::string access_token;
	Clock::time_point access_expires{};
	/// Changes on every sign-in and sign-out, so a late reply cannot bring back an old sign-in.
	/// Written only with `data` locked, but any thread may read it.
	std::atomic<uint64_t> generation{0};

	/* for the dock. Held only for moments, so it never delays OBS's interface. */
	mutable std::mutex ui;
	SignInState shown;
	bool unsaved = false;
	std::function<void()> signed_in;
	Publisher<SignInState> states;

	/* browser sign-in thread */
	std::mutex turn; ///< Makes begin() and cancel() take turns.
	std::thread flow;
	std::atomic<bool> flow_running{false};
	std::atomic<bool> flow_stop{false};
	std::mutex flow_mutex;
	std::condition_variable flow_wake;

	/* thread that tells the server about sign-outs */
	std::mutex revoke_mutex;
	std::condition_variable revoke_wake;
	std::deque<std::string> to_revoke;
	std::thread revoker;
	std::atomic<bool> closing{false};

	void show(SignInState next)
	{
		{
			std::lock_guard lock(ui);
			if (shown == next)
				return;
			shown = next;
		}
		states.publish(next);
	}

	/// Call with `data` locked.
	void persist()
	{
		Json value = {{"v", 1}, {"api", api_name}, {"connectionId", credential->connection_id}, {"refreshToken", credential->refresh_token}};
		if (!credential->rotation_key.empty())
			value["rotationKey"] = credential->rotation_key;
		const bool saved = store->save(value.dump()) == SecureStore::Result::Ok;
		if (saved)
			other_server = false;
		std::lock_guard lock(ui);
		unsaved = !saved;
	}

	/// Call with `data` locked. False if storage cannot be read right now.
	bool load()
	{
		if (loaded)
			return true;
		std::string secret;
		const auto result = store->load(secret);
		if (result == SecureStore::Result::Failed)
			return false;
		loaded = true;
		if (result == SecureStore::Result::Missing)
			return true;
		const Json value = parse(secret);
		const std::string saved_for = text(value, "api");
		if (!value.is_object() || !value.contains("v") || value["v"] != 1 || saved_for.empty())
			return true; // damaged, so treat it as signed out: the next sign-in replaces it
		if (saved_for != api_name) {
			other_server = true;
			return true;
		}
		Credential c{text(value, "connectionId"), text(value, "refreshToken"), text(value, "rotationKey")};
		if (is_safe_token(c.connection_id) && is_safe_token(c.refresh_token) && (c.rotation_key.empty() || is_safe_token(c.rotation_key)))
			credential = std::move(c);
		return true;
	}

	/// Call with `data` locked.
	void accept(Tokens tokens)
	{
		credential = std::move(tokens.credential);
		access_token = std::move(tokens.access_token);
		access_expires = tokens.expires;
		persist();
	}

	/// Call with `data` locked. Deletes the sign-in from memory and storage.
	void clear()
	{
		generation++;
		loaded = true;
		credential.reset();
		access_token.clear();
		if (!other_server)
			store->erase();
		std::lock_guard lock(ui);
		unsaved = false;
	}

	/* telling the server about sign-outs */

	void revoke_later(std::string token)
	{
		{
			std::lock_guard lock(revoke_mutex);
			if (closing || token.empty())
				return;
			to_revoke.push_back(std::move(token));
			if (!revoker.joinable())
				revoker = std::thread([this] { run_revoker(); });
		}
		revoke_wake.notify_one();
	}

	void run_revoker()
	{
		std::unique_lock lock(revoke_mutex);
		while (true) {
			revoke_wake.wait(lock, [this] { return closing.load() || !to_revoke.empty(); });
			if (closing)
				return;
			const std::string token = std::exchange(to_revoke.front(), {});
			to_revoke.pop_front();
			lock.unlock();
			try {
				// one try only: the sign-in is already gone from this computer, and the church can also
				// remove it in their account
				http_request(api, "POST", "/v1/obs/revoke", "", Json{{"token", token}}.dump(), options.request_timeout, closing);
			} catch (const std::exception &) {
				// an exception must not end OBS
			}
			lock.lock();
		}
	}

	/* renewing tokens */

	Status renew(std::unique_lock<std::mutex> &lock, std::string &out, const std::atomic<bool> &stop)
	{
		if (credential->rotation_key.empty()) {
			// saved first: if the reply is lost, even a restarted OBS can repeat this exact request. If
			// saving fails, carry on, because a live service matters more than the next start.
			credential->rotation_key = random_key();
			persist();
		}
		const Json request = {{"grantType", "refresh_token"},
				      {"refreshToken", credential->refresh_token},
				      {"rotationKey", credential->rotation_key},
				      {"pluginVersion", info.plugin_version},
				      {"obsVersion", info.obs_version}};
		const uint64_t started = generation;
		lock.unlock();
		const HttpResponse reply = http_request(api, "POST", kTokenPath, "", request.dump(), options.request_timeout, stop);
		auto tokens = reply.status == 200 ? parse_tokens(reply) : std::nullopt;
		lock.lock();

		if (generation != started) {
			// signed out, or signed in again, while waiting: this reply belongs to the old sign-in
			if (tokens)
				revoke_later(std::move(tokens->credential.refresh_token));
			return credential ? Status::Unavailable : Status::SignedOut;
		}
		if (tokens) {
			accept(std::move(*tokens));
			out = access_token;
			return Status::Ok;
		}
		const std::string code = api_error(reply).code;
		if (reply.status == 400 && code == "invalid_grant") {
			clear();
			return Status::SignedOut;
		}
		if (reply.status == 409 && code == "plugin_version_unsupported")
			return Status::UpdateRequired;
		return Status::Unavailable; // keep the token and its key, and repeat the same request later
	}

	/* browser sign-in */

	/// False if the sign-in was cancelled.
	bool pause(milliseconds time)
	{
		std::unique_lock lock(flow_mutex);
		flow_wake.wait_for(lock, time, [this] { return flow_stop.load(); });
		return !flow_stop;
	}

	HttpResponse post(const char *path, const Json &body)
	{
		return http_request(api, "POST", path, "", body.dump(), options.request_timeout, flow_stop);
	}

	static std::string explain(const HttpResponse &reply, const ApiError &error)
	{
		if (reply.certificate_error)
			return "The connection is not secure, so it was stopped. Check this computer's date and time, and your network.";
		if (reply.status == 0)
			return "Cannot reach VerseFloo. Check your internet connection and try again.";
		if (error.code == "plugin_version_unsupported")
			return kUpdateMessage;
		if (error.code == "access_denied")
			return "The request was denied in the browser.";
		if (error.code == "expired_token")
			return "The code expired. Connect again to get a new one.";
		if (error.code == "invalid_grant")
			return "This sign-in is no longer valid. Connect again.";
		if (error.code == "obs_connection_limit" && !error.message.empty())
			return error.message;
		if (reply.status == 429)
			return "Too many attempts. Wait a few minutes and try again.";
		return "VerseFloo could not start the sign-in. Try again in a few minutes.";
	}

	/// Returns the final state, or nothing if the sign-in was cancelled.
	std::optional<SignInState> sign_in()
	{
		const auto failed = [](std::string message) { return SignInState{Phase::Failed, "", "", std::move(message)}; };

		Json request = {{"clientName", info.name}, {"os", info.os}, {"arch", info.arch}, {"obsVersion", info.obs_version}, {"pluginVersion", info.plugin_version}};
		if (!info.os_version.empty())
			request["osVersion"] = info.os_version;
		const HttpResponse start = post("/v1/obs/device-authorization", request);
		if (flow_stop)
			return std::nullopt;
		if (start.status != 200)
			return failed(explain(start, api_error(start)));

		const Json body = parse(start.body);
		const std::string device_code = text(body, "deviceCode");
		const std::string user_code = text(body, "userCode");
		const std::string url = text(body, "verificationUriComplete");
		const auto life = seconds(body, "expiresIn");
		const auto pace = seconds(body, "interval");
		// the address is opened in a browser and the code is shown, so neither is trusted until checked
		if (!is_safe_token(device_code) || !is_user_code(user_code) || !is_sign_in_page(url, api) || !life || !pace)
			return failed("VerseFloo sent a reply that this plugin cannot use. Update the plugin, or try again later.");
		const auto deadline = Clock::now() + to_ms(*life);
		milliseconds interval = std::max(options.shortest_poll, to_ms(*pace));
		show({Phase::Waiting, user_code, url, ""});

		while (true) {
			if (!pause(interval))
				return std::nullopt;
			if (Clock::now() >= deadline)
				return failed("The code expired. Connect again to get a new one.");
			const HttpResponse reply = post(kTokenPath, {{"grantType", kDeviceGrant}, {"deviceCode", device_code}});
			if (reply.status == 200) {
				auto tokens = parse_tokens(reply);
				if (!tokens)
					return failed("VerseFloo sent a reply that this plugin cannot use. Update the plugin, or try again later.");
				std::lock_guard lock(data);
				if (flow_stop) {
					// cancelled at the last moment, after the server had already signed in
					revoke_later(std::move(tokens->credential.refresh_token));
					return std::nullopt;
				}
				generation++;
				loaded = true;
				accept(std::move(*tokens));
				return SignInState{Phase::SignedIn, "", "", ""};
			}
			if (flow_stop)
				return std::nullopt;

			const ApiError error = api_error(reply);
			if (error.code == "authorization_pending") {
				if (error.interval)
					interval = std::max(options.shortest_poll, to_ms(*error.interval));
			} else if (error.code == "slow_down") {
				interval = error.interval ? std::max(interval, to_ms(*error.interval)) : interval + kSlowDown;
			} else if (reply.status == 0 || reply.status == 429 || reply.status >= 500) {
				if (reply.certificate_error)
					return failed(explain(reply, error));
				interval = std::min(interval * 2, std::max(interval, kLongestPoll)); // a short outage: keep waiting
			} else {
				return failed(explain(reply, error));
			}
		}
	}

	void run_flow()
	{
		std::optional<SignInState> result;
		try {
			result = sign_in();
		} catch (const std::exception &) {
			result = SignInState{Phase::Failed, "", "", "Something went wrong. Try again."};
		}
		flow_running = false; // before the result is shown, so the user can try again straight away
		if (!result)
			return;
		show(*result);
		if (result->phase != Phase::SignedIn)
			return;
		std::function<void()> callback;
		{
			std::lock_guard lock(ui);
			callback = signed_in;
		}
		if (callback)
			callback();
	}

	void stop_flow()
	{
		{
			// set under the lock, so a thread that is about to wait cannot miss it
			std::lock_guard lock(flow_mutex);
			flow_stop = true;
		}
		flow_wake.notify_all();
		if (flow.joinable())
			flow.join();
	}
};

SignIn::SignIn(Endpoint api, std::unique_ptr<SecureStore> store, ClientInfo info, Options options)
	: impl_(std::make_unique<Impl>(std::move(api), std::move(store), std::move(info), options))
{
}

SignIn::~SignIn()
{
	Impl &s = *impl_;
	{
		std::lock_guard turn(s.turn);
		s.stop_flow();
	}
	{
		std::lock_guard lock(s.revoke_mutex);
		s.closing = true;
	}
	s.revoke_wake.notify_all();
	if (s.revoker.joinable())
		s.revoker.join();
}

TokenSource::Status SignIn::get(std::string &access_token, bool refresh, const std::atomic<bool> &stop)
{
	Impl &s = *impl_;
	access_token.clear();
	std::unique_lock lock(s.data);
	if (!s.load())
		return Status::Unavailable;
	if (!s.credential)
		return Status::SignedOut;
	if (!refresh && !s.access_token.empty() && Clock::now() + kExpiryMargin < s.access_expires) {
		access_token = s.access_token;
		return Status::Ok;
	}
	const Status status = s.renew(lock, access_token, stop);
	const bool ended = status == Status::SignedOut;
	lock.unlock();
	if (ended && state().phase == Phase::SignedIn)
		s.show({});
	return status;
}

void SignIn::forget()
{
	Impl &s = *impl_;
	{
		std::lock_guard lock(s.data);
		s.clear();
	}
	if (state().phase == Phase::SignedIn)
		s.show({});
}

void SignIn::begin()
{
	Impl &s = *impl_;
	std::lock_guard turn(s.turn);
	if (s.flow_running)
		return;
	if (s.flow.joinable())
		s.flow.join();
	s.flow_stop = false;
	s.flow_running = true;
	s.show({Phase::Starting, "", "", ""});
	s.flow = std::thread([&s] { s.run_flow(); });
}

void SignIn::cancel()
{
	Impl &s = *impl_;
	std::lock_guard turn(s.turn);
	s.stop_flow();
	s.flow_running = false;
	if (state().phase != Phase::SignedIn)
		s.show({});
}

void SignIn::sign_out()
{
	Impl &s = *impl_;
	cancel();
	std::string token;
	{
		std::lock_guard lock(s.data);
		s.load(); // the server must be told even if this sign-in was never used
		if (s.credential)
			token = s.credential->refresh_token;
		s.clear();
	}
	s.show({});
	s.revoke_later(std::move(token));
}

SignInState SignIn::state() const
{
	std::lock_guard lock(impl_->ui);
	return impl_->shown;
}

Subscription SignIn::on_change(Publisher<SignInState>::Callback callback)
{
	return impl_->states.subscribe(std::move(callback));
}

void SignIn::on_signed_in(std::function<void()> callback)
{
	std::lock_guard lock(impl_->ui);
	impl_->signed_in = std::move(callback);
}

std::optional<AccessToken> SignIn::current_token()
{
	std::lock_guard lock(impl_->data);
	if (impl_->access_token.empty() || Clock::now() >= impl_->access_expires)
		return std::nullopt;
	return AccessToken{impl_->access_token, impl_->generation};
}

uint64_t SignIn::account() const
{
	return impl_->generation;
}

const ClientInfo &SignIn::client_info() const
{
	return impl_->info; // set once, never changed
}

bool SignIn::not_saved() const
{
	std::lock_guard lock(impl_->ui);
	return impl_->unsaved;
}

} // namespace versefloo
