// SPDX-License-Identifier: GPL-2.0-or-later
// Checks whether a newer plugin release exists for this computer. The plugin only says so and opens the
// official download page; it never downloads or replaces files itself.
#pragma once

#include <atomic>
#include <chrono>
#include <string>
#include <string_view>

#include "api/endpoint.hpp"
#include "auth/sign_in.hpp"

namespace versefloo {

/// Compares versions such as "1.2.10": negative when `a` is older, 0 when equal, positive when newer.
/// Missing parts count as 0, and a pre-release ("1.2.0-beta") is older than the release itself.
int compare_versions(std::string_view a, std::string_view b);

/// True for versions the dock may show: digits and dots, with an optional pre-release of letters,
/// digits and dots, at most 32 characters.
bool is_version(std::string_view v);

struct UpdateCheck {
	std::string version; ///< A newer release for this computer, or empty when there is none.
	bool failed = false; ///< The check did not work; try again later. Never shown as an error.
};

/// Asks the API for the newest supported release for this OS, architecture and OBS version. It waits
/// for the reply, so call it only on a worker. Setting `stop` ends it within about a second.
UpdateCheck check_for_update(const Endpoint &api, const ClientInfo &client, std::chrono::milliseconds timeout, const std::atomic<bool> &stop);

} // namespace versefloo
