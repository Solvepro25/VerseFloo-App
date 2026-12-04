// SPDX-License-Identifier: GPL-2.0-or-later
#include "websocket/backoff.hpp"

#include <algorithm>

namespace versefloo {

Backoff::Backoff(std::chrono::milliseconds initial, std::chrono::milliseconds max, uint32_t seed)
	: initial_(initial), max_(max), cap_(initial), random_(seed)
{
}

std::chrono::milliseconds Backoff::next()
{
	const auto cap = cap_;
	cap_ = std::min(cap_ * 2, max_);
	std::uniform_int_distribution<int64_t> pick(cap.count() / 2, cap.count());
	return std::chrono::milliseconds(pick(random_));
}

void Backoff::reset()
{
	cap_ = initial_;
}

CloseAction after_close(uint16_t code)
{
	switch (code) {
	case 4001:
		return CloseAction::SignOut;
	case 4009:
		return CloseAction::Stop;
	case 4401:
		return CloseAction::RefreshThenReconnect;
	default:
		return CloseAction::Reconnect;
	}
}

} // namespace versefloo
