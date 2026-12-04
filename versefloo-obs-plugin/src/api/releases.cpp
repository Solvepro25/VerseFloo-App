// SPDX-License-Identifier: GPL-2.0-or-later
#include "api/releases.hpp"

#include <algorithm>
#include <cstdint>
#include <optional>
#include <vector>

#include <nlohmann/json.hpp>

#include "api/http.hpp"

namespace versefloo {

namespace {
using Json = nlohmann::json;

struct Parsed {
	std::vector<uint64_t> numbers;
	std::string_view pre; ///< After the '-', or empty.
};

Parsed parse(std::string_view v)
{
	Parsed p;
	const size_t dash = v.find('-');
	if (dash != std::string_view::npos) {
		p.pre = v.substr(dash + 1);
		v = v.substr(0, dash);
	}
	uint64_t n = 0;
	for (const char c : v) {
		if (c == '.') {
			p.numbers.push_back(n);
			n = 0;
		} else if (c >= '0' && c <= '9' && n < 1'000'000'000) {
			n = n * 10 + uint64_t(c - '0');
		}
	}
	p.numbers.push_back(n);
	return p;
}

/// Letters and digits only, so the value is safe in a query string.
bool is_word(std::string_view s, size_t max)
{
	if (s.empty() || s.size() > max)
		return false;
	for (const char c : s)
		if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.'))
			return false;
	return true;
}
} // namespace

int compare_versions(std::string_view a, std::string_view b)
{
	const Parsed x = parse(a);
	const Parsed y = parse(b);
	for (size_t i = 0; i < std::max(x.numbers.size(), y.numbers.size()); i++) {
		const uint64_t l = i < x.numbers.size() ? x.numbers[i] : 0;
		const uint64_t r = i < y.numbers.size() ? y.numbers[i] : 0;
		if (l != r)
			return l < r ? -1 : 1;
	}
	if (x.pre.empty() != y.pre.empty())
		return x.pre.empty() ? 1 : -1; // the release is newer than its pre-releases
	const int c = x.pre.compare(y.pre);
	return c < 0 ? -1 : c > 0 ? 1 : 0;
}

bool is_version(std::string_view v)
{
	if (v.empty() || v.size() > 32 || !(v[0] >= '0' && v[0] <= '9'))
		return false;
	const size_t dash = v.find('-');
	for (const char c : v.substr(0, dash))
		if (!((c >= '0' && c <= '9') || c == '.'))
			return false;
	return dash == std::string_view::npos || is_word(v.substr(dash + 1), 32);
}

UpdateCheck check_for_update(const Endpoint &api, const ClientInfo &client, std::chrono::milliseconds timeout, const std::atomic<bool> &stop)
{
	std::string path = "/v1/obs/releases/latest?";
	// only values that need no encoding are sent; anything else is left out, which widens the search
	if (client.os == "windows" || client.os == "macos" || client.os == "linux")
		path += "os=" + client.os + "&";
	if (client.arch == "x64" || client.arch == "arm64")
		path += "arch=" + client.arch + "&";
	if (is_version(client.obs_version))
		path += "obsVersion=" + client.obs_version;
	const HttpResponse reply = http_request(api, "GET", path, "", std::nullopt, timeout, stop);
	if (reply.status != 200)
		return {"", true};
	const Json body = Json::parse(reply.body, nullptr, /* allow_exceptions */ false);
	if (!body.is_object() || !body.contains("release"))
		return {"", true};
	const Json &release = body["release"];
	if (release.is_null())
		return {};
	if (!release.is_object() || !release.contains("version") || !release["version"].is_string())
		return {"", true};
	const std::string version = release["version"].get<std::string>();
	if (!is_version(version))
		return {"", true};
	return {compare_versions(version, client.plugin_version) > 0 ? version : std::string(), false};
}

} // namespace versefloo
