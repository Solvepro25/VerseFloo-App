// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

namespace versefloo {

/// The API server: scheme, host and port only.
struct Endpoint {
	bool tls = true;
	std::string host;
	uint16_t port = 443;

	/// For the Host header: the port is left out when it is the default.
	std::string host_header() const;
	std::string url(std::string_view path) const;
};

/// Accepts https:// for any host, and http:// only for 127.0.0.1 and localhost (development and
/// tests). Refuses anything with a user name, path or query.
std::optional<Endpoint> parse_endpoint(std::string_view base_url);

/// True for a path that starts with '/' and has no spaces or control characters.
bool is_safe_path(std::string_view path);
/// True for a bearer token that cannot add or change a header.
bool is_safe_token(std::string_view token);

} // namespace versefloo
