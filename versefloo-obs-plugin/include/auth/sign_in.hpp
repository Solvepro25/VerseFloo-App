// SPDX-License-Identifier: GPL-2.0-or-later
// Browser sign-in (device authorization), token renewal and secure storage.
#pragma once

#include <atomic>
#include <chrono>
#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <string_view>

#include "api/endpoint.hpp"
#include "auth/secure_store.hpp"
#include "session/publisher.hpp"
#include "session/session_manager.hpp"

namespace versefloo {

/// What this OBS reports about itself. The user sees it on the approval page.
struct ClientInfo {
	std::string name;
	std::string os; ///< windows, macos or linux
	std::string os_version;
	std::string arch; ///< x64 or arm64
	std::string obs_version;
	std::string plugin_version;
};

/// For the dock. It never contains a token or the device code.
struct SignInState {
	enum class Phase {
		Idle,
		Starting,
		Waiting, ///< Show `user_code`. The user approves at `url`.
		SignedIn,
		Failed, ///< See `message`.
	};
	Phase phase = Phase::Idle;
	std::string user_code;
	std::string url; ///< Already checked by is_sign_in_page().
	std::string message;

	bool operator==(const SignInState &) const = default;
};

struct AccessToken {
	std::string value;
	uint64_t account = 0; ///< SignIn::account() when the token was read.
};

/// True only for the VerseFloo approval page: https:// on versefloo.com or a subdomain. With a
/// development API on this computer, http://localhost is allowed too. Check every address before
/// opening it: a browser or the operating system could be told to run something else.
bool is_sign_in_page(std::string_view url, const Endpoint &api);

/// All public methods are safe to call from any thread. begin(), cancel(), sign_out() and the destructor
/// may wait for another thread, so never call them from a callback. get() and forget() are only for the
/// SessionManager's worker.
class SignIn : public TokenSource {
public:
	struct Options {
		std::chrono::milliseconds shortest_poll{5'000};
		std::chrono::milliseconds request_timeout{10'000};
	};

	SignIn(Endpoint api, std::unique_ptr<SecureStore> store, ClientInfo info, Options options);
	~SignIn() override;
	SignIn(const SignIn &) = delete;
	SignIn &operator=(const SignIn &) = delete;

	/* TokenSource, called by the SessionManager's worker */
	Status get(std::string &access_token, bool refresh, const std::atomic<bool> &stop) override;
	void forget() override;

	/// Starts browser sign-in on its own thread. Does nothing if it is already running.
	void begin();
	/// Stops a sign-in that has not finished. Waits up to about a second.
	void cancel();
	/// Deletes the sign-in from this computer at once, then tells the server in the background.
	void sign_out();

	SignInState state() const;
	[[nodiscard]] Subscription on_change(Publisher<SignInState>::Callback callback);
	/// Called on the sign-in thread after a successful sign-in. Set it before begin().
	void on_signed_in(std::function<void()> callback);
	/// A copy of the current access token, for workers other than the SessionManager's. Nothing if there
	/// is none yet or it has expired. It never uses the network, but may wait for secure storage, so do
	/// not call it on OBS's main thread.
	std::optional<AccessToken> current_token();
	/// Changes on every sign-in and sign-out. If it changed during a request, the reply belongs to the
	/// old account. It never waits.
	uint64_t account() const;
	/// What this OBS tells the server about itself (never a token).
	const ClientInfo &client_info() const;
	/// True if the sign-in works now but could not be saved, so it is lost when OBS closes.
	bool not_saved() const;

private:
	struct Impl;
	std::unique_ptr<Impl> impl_;
};

} // namespace versefloo
