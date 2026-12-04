// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once

#include <chrono>
#include <cstdint>
#include <random>

namespace versefloo {

/// Reconnect delays that double up to a limit. Each one is picked at random from the top half of its
/// range, so many plugins do not all reconnect to the server at the same moment.
class Backoff {
public:
	Backoff(std::chrono::milliseconds initial, std::chrono::milliseconds max, uint32_t seed);
	std::chrono::milliseconds next();
	/// Call after a successful connection.
	void reset();

private:
	const std::chrono::milliseconds initial_;
	const std::chrono::milliseconds max_;
	std::chrono::milliseconds cap_;
	std::mt19937 random_;
};

enum class CloseAction {
	Reconnect,
	RefreshThenReconnect, ///< 4401: the access token expired.
	SignOut,              ///< 4001: revoked or signed out, so delete the stored sign-in.
	Stop,                 ///< 4009: a newer socket took over. Reconnecting would make the two replace each other forever.
};

CloseAction after_close(uint16_t code);

} // namespace versefloo
