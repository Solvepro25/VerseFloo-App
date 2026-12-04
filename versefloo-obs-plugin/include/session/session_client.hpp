// SPDX-License-Identifier: GPL-2.0-or-later
// The OBS side of the live protocol (docs/LIVE_PROTOCOL.md): which messages to send, and what may be
// shown. It has no threads, network or clock of its own, so it behaves the same way every time.
#pragma once

#include <chrono>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "presentation/state.hpp"
#include "websocket/backoff.hpp"

namespace versefloo {

enum class Link {
	Disconnected, ///< Not trying to connect.
	Connecting,
	Connected,
	Reconnecting,
	SignedOut, ///< The account must be connected again.
};

struct Translation {
	std::string code;
	std::string name;
	bool operator==(const Translation &) const = default;
};

struct Suggestion {
	std::string id;
	std::string reference;
	double confidence = 0;
	bool operator==(const Suggestion &) const = default;
};

struct SongFollow {
	std::string song_id;
	std::string title;
	std::string credit;
	double confidence = 0;
	std::vector<std::string> stanzas;
	int current = 0;
	bool operator==(const SongFollow &) const = default;
};

struct Usage {
	int64_t used_seconds = 0;
	int64_t allowance_seconds = 0;
	int64_t remaining_seconds = 0;
	int64_t session_seconds = 0; ///< How long the current session has run, or 0.
	bool operator==(const Usage &) const = default;
};

/// Everything the dock and the sources may show. It never contains tokens. Content is present only
/// while connected, joined and up to date.
struct SessionSnapshot {
	Link link = Link::Disconnected;
	std::string church;
	std::string subscription_state;
	bool can_go_live = false;
	bool update_advised = false; ///< The server lists this plugin version as deprecated.
	std::string default_bible_code;
	std::vector<Translation> translations;
	Usage usage;
	std::optional<int> latency_ms; ///< Round trip to the server.

	bool joined = false;
	std::optional<State> state;
	Item item;
	bool publishing = false; ///< This OBS is the audio source.
	std::vector<Suggestion> suggestions;
	std::optional<SongFollow> song;
	int screens = 0;
	std::string speech_provider;
	bool backup_speech = false;
	std::optional<int> speech_latency_ms;

	std::string notice_code; ///< The latest warning or error.
	std::string notice_message;

	bool operator==(const SessionSnapshot &) const = default;
};

struct CommandResult {
	std::string id;
	bool ok = false;
	std::string code;
	std::string message;
};

/// Used by one thread only (the network worker). Other threads get copies of snapshot().
class SessionClient {
public:
	using Time = std::chrono::steady_clock::time_point;

	SessionClient();
	~SessionClient();
	SessionClient(const SessionClient &) = delete;
	SessionClient &operator=(const SessionClient &) = delete;

	/// The WebSocket is open.
	void on_open(Time now);
	void on_message(std::string_view text, Time now);
	/// The WebSocket closed or could not be opened. The content is hidden at once.
	CloseAction on_close(uint16_t code);
	/// Call about once a second while the WebSocket is open.
	void tick(Time now);
	/// True when the server has been silent too long: close the WebSocket and reconnect.
	bool is_lost(Time now) const;

	/// Queues a command and returns its ID, or nothing if it cannot be sent. `fields` is a JSON object
	/// that must not set "type" or "id". The result arrives later in take_results().
	std::optional<std::string> command(std::string_view type, std::string_view fields, Time now);

	std::vector<std::string> take_outgoing();
	std::vector<CommandResult> take_results();
	/// True once for each time the server asks for a new access token.
	bool take_refresh_needed();

	const SessionSnapshot &snapshot() const;

private:
	struct Impl;
	std::unique_ptr<Impl> impl_;
};

} // namespace versefloo
