// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once

#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <string_view>

#include "api/endpoint.hpp"
#include "websocket/frame.hpp"

namespace versefloo::ws {

enum class OpenResult {
	Ok,
	Refused, ///< The server answered with a normal HTTP status, such as 401.
	Failed,  ///< No connection, or a reply that is not valid.
};

struct Opened {
	OpenResult result = OpenResult::Failed;
	int status = 0;
	std::string error; ///< Safe to log: never contains the token.
	bool certificate_error = false;
};

/// WebSocket client. Only the network worker may use it, except for wake(), which any thread may call.
class Connection {
public:
	static constexpr size_t kMaxPending = 256 * 1024;

	explicit Connection(size_t max_message);
	~Connection();
	Connection(const Connection &) = delete;
	Connection &operator=(const Connection &) = delete;

	/// Connects and completes the handshake, replacing any earlier connection.
	Opened open(const Endpoint &endpoint, std::string_view path, std::string_view access_token,
		    std::chrono::milliseconds timeout, const std::atomic<bool> &stop);

	/// Queues one message and sends as much as it can without waiting. False when closed, or when too
	/// much is already waiting: then drop audio, and retry a command later with the same ID.
	bool send(Opcode opcode, const uint8_t *data, size_t size);

	/// The next text or binary message. Returns nothing after the timeout, wake() or a close. Pings are
	/// answered automatically.
	std::optional<Message> receive(std::chrono::milliseconds timeout);

	/// Makes a waiting receive() return early. Safe from any thread while this object exists.
	void wake();

	/// Sends a close frame if it can without a long wait, then disconnects.
	void close(uint16_t code);

	bool is_open() const;
	/// Why the last connection closed. 1006 means it dropped without a close frame.
	uint16_t close_code() const;
	size_t pending_bytes() const;

private:
	struct Impl;
	std::unique_ptr<Impl> impl_;
};

} // namespace versefloo::ws
