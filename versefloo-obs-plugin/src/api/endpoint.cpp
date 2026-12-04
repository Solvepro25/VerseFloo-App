// SPDX-License-Identifier: GPL-2.0-or-later
#include "api/endpoint.hpp"

#include <algorithm>

namespace versefloo {

namespace {
bool is_alnum(char c)
{
	return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9');
}

bool only(std::string_view s, std::string_view extra)
{
	return !s.empty() && std::all_of(s.begin(), s.end(), [&](char c) {
		return is_alnum(c) || extra.find(c) != std::string_view::npos;
	});
}
} // namespace

std::string Endpoint::host_header() const
{
	return port == (tls ? 443 : 80) ? host : host + ":" + std::to_string(port);
}

std::string Endpoint::url(std::string_view path) const
{
	std::string out = tls ? "https://" : "http://";
	out.append(host).append(":").append(std::to_string(port)).append(path);
	return out;
}

std::optional<Endpoint> parse_endpoint(std::string_view base_url)
{
	Endpoint e;
	if (base_url.starts_with("https://")) {
		base_url.remove_prefix(8);
	} else if (base_url.starts_with("http://")) {
		e.tls = false;
		e.port = 80;
		base_url.remove_prefix(7);
	} else {
		return std::nullopt;
	}
	if (base_url.ends_with('/'))
		base_url.remove_suffix(1);

	const size_t colon = base_url.find(':');
	const std::string_view host = base_url.substr(0, colon);
	if (!only(host, ".-"))
		return std::nullopt;
	if (colon != std::string_view::npos) {
		const std::string_view digits = base_url.substr(colon + 1);
		if (digits.empty() || digits.size() > 5)
			return std::nullopt;
		uint32_t port = 0;
		for (char c : digits) {
			if (c < '0' || c > '9')
				return std::nullopt;
			port = port * 10 + uint32_t(c - '0');
		}
		if (port == 0 || port > 65535)
			return std::nullopt;
		e.port = uint16_t(port);
	}
	if (!e.tls && host != "127.0.0.1" && host != "localhost")
		return std::nullopt;
	e.host = std::string(host);
	return e;
}

bool is_safe_path(std::string_view path)
{
	return !path.empty() && path.front() == '/' &&
	       std::all_of(path.begin(), path.end(), [](char c) { return c > ' ' && c < 0x7F; });
}

bool is_safe_token(std::string_view token)
{
	return only(token, "-._~+/=");
}

} // namespace versefloo
