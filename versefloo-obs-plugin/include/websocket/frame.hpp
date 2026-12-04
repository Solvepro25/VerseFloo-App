// SPDX-License-Identifier: GPL-2.0-or-later
// WebSocket framing for a client (RFC 6455). Everything received is untrusted.
#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <optional>
#include <vector>

namespace versefloo::ws {

enum class Opcode : uint8_t { Continuation = 0, Text = 1, Binary = 2, Close = 8, Ping = 9, Pong = 10 };

struct Message {
	Opcode opcode = Opcode::Text;
	std::vector<uint8_t> payload;
};

/// One complete, masked client frame. Use a new unpredictable mask for every frame.
std::vector<uint8_t> encode(Opcode opcode, const uint8_t *data, size_t size, const std::array<uint8_t, 4> &mask);

/// Turns received bytes into complete messages. Any protocol error is permanent: the caller must
/// close the connection with error().
class Decoder {
public:
	/// `max_message` limits each message, including all of its fragments.
	explicit Decoder(size_t max_message) : max_message_(max_message) {}

	/// False after a protocol error. Feed pieces as they arrive from the network.
	bool feed(const uint8_t *data, size_t size);
	std::optional<Message> next();
	/// The close code to send, or 0 when there is no error.
	uint16_t error() const { return error_; }

private:
	/// Reads one frame from the buffer. False if more bytes are needed, or after an error.
	bool read_frame();
	bool fail(uint16_t code);
	bool finish(Opcode opcode, std::vector<uint8_t> payload);

	const size_t max_message_;
	std::vector<uint8_t> buffer_;
	size_t offset_ = 0;
	std::optional<Message> partial_;
	std::deque<Message> ready_;
	uint16_t error_ = 0;
};

/// The code in a close message, or 1005 when it has none.
uint16_t close_code(const Message &message);

bool is_valid_utf8(const uint8_t *data, size_t size);

} // namespace versefloo::ws
