// SPDX-License-Identifier: GPL-2.0-or-later
// WebSocket opening handshake for a client (RFC 6455, section 4). TLS is set up before this runs.
#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

namespace versefloo::ws {

/// A new random Sec-WebSocket-Key.
std::string make_key();
/// A new unpredictable frame mask.
std::array<uint8_t, 4> make_mask();
/// The Sec-WebSocket-Accept value the server must send back for `key`.
std::string accept_key(std::string_view key);

/// Returns nothing if any part contains a character that could add or change a header.
std::optional<std::string> build_request(std::string_view host, std::string_view path, std::string_view key,
					 std::string_view access_token);

enum class HandshakeResult {
	NeedMore,
	Ok,
	Refused, ///< A normal HTTP reply such as 401; see `status`.
	Invalid, ///< Not a valid reply: close the connection.
};

struct HandshakeReply {
	HandshakeResult result = HandshakeResult::NeedMore;
	int status = 0;
	size_t consumed = 0; ///< Size of the headers. After Ok, any bytes after them are WebSocket frames.
};

HandshakeReply parse_response(std::string_view received, std::string_view key);

} // namespace versefloo::ws
