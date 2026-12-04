// SPDX-License-Identifier: GPL-2.0-or-later
// The plugin's one connection to VerseFloo, shared by the dock and every source.
#pragma once

#include <atomic>
#include <chrono>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

#include "api/endpoint.hpp"
#include "session/publisher.hpp"
#include "session/session_client.hpp"

namespace versefloo {

/// Supplies access tokens. Called only on the network worker, so it may use the network.
class TokenSource {
public:
	enum class Status {
		Ok,
		SignedOut,   ///< There is no sign-in, or it is no longer valid.
		Unavailable, ///< Try again later, for example when there is no internet.
		UpdateRequired, ///< This plugin version is no longer supported.
	};

	virtual ~TokenSource() = default;
	/// `refresh` asks for a new token even if the current one looks valid. Return soon after `stop` is set.
	virtual Status get(std::string &access_token, bool refresh, const std::atomic<bool> &stop) = 0;
	/// The server ended this sign-in: delete it, including any stored copy.
	virtual void forget() = 0;
};

using SnapshotPtr = std::shared_ptr<const SessionSnapshot>;

/// All public methods are safe to call from any thread and never wait for the network. The exceptions
/// are stop() and the destructor, which wait briefly for the worker to finish.
class SessionManager {
public:
	struct Options {
		std::chrono::milliseconds first_retry{500};
		std::chrono::milliseconds longest_retry{10'000};
		std::chrono::milliseconds connect_timeout{15'000};
	};

	SessionManager(Endpoint endpoint, std::shared_ptr<TokenSource> tokens, Options options);
	~SessionManager();
	SessionManager(const SessionManager &) = delete;
	SessionManager &operator=(const SessionManager &) = delete;

	void start();
	/// Stops and joins the worker. After it returns, no more callbacks run. Never call it from a callback.
	void stop();

	/// Try again now: after sign-in, or when the user chooses Reconnect.
	void reconnect();

	/// The latest snapshot; never null. This only copies a pointer, so it is cheap enough to call while drawing.
	SnapshotPtr snapshot() const;

	/// Callbacks run on the worker whenever the snapshot changes (see Subscription for the rules). They
	/// do not get the current snapshot first, so call snapshot() after subscribing.
	[[nodiscard]] Subscription on_change(Publisher<SnapshotPtr>::Callback callback);
	/// The result of every command, including any that could not be sent.
	[[nodiscard]] Subscription on_result(Publisher<CommandResult>::Callback callback);

	/// Queues a command (see SessionClient::command). False when stopped or too many are waiting.
	bool command(std::string type, std::string fields = "{}");

	/// Queues one audio frame. False, and the frame is dropped, unless this OBS is the connected audio
	/// source and there is room. Old audio is never kept and sent later. Call it from the audio worker,
	/// not from OBS's audio callback.
	bool send_audio(std::vector<uint8_t> frame);

private:
	struct Impl;
	std::unique_ptr<Impl> impl_;
};

} // namespace versefloo
