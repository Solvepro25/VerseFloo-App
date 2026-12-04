// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once

#include <atomic>
#include <chrono>
#include <optional>
#include <string>
#include <string_view>

#include "api/endpoint.hpp"

namespace versefloo {

struct HttpResponse {
	int status = 0; ///< 0 when there was no usable reply; see `error`.
	std::string body;
	std::string error; ///< Safe to log: never contains tokens, request data or reply data.
	bool certificate_error = false;
};

/// One request. It waits for the reply, so call it only on the network worker. Setting `stop` ends it
/// within about a second. Redirects are never followed, and replies over 1 MB are refused.
HttpResponse http_request(const Endpoint &endpoint, std::string_view method, std::string_view path,
			  std::string_view access_token, const std::optional<std::string> &json,
			  std::chrono::milliseconds timeout, const std::atomic<bool> &stop);

} // namespace versefloo
