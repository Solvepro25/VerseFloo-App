// SPDX-License-Identifier: GPL-2.0-or-later
#include "api/songs.hpp"

#include <cstdint>
#include <optional>

#include <nlohmann/json.hpp>

#include "api/http.hpp"

namespace versefloo {

namespace {
using Json = nlohmann::json;

/// Encodes everything except the characters that are always safe, so the text stays one value.
std::string encode(std::string_view text)
{
	static constexpr char kHex[] = "0123456789ABCDEF";
	std::string out;
	for (const char c : text) {
		const auto byte = static_cast<unsigned char>(c);
		if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' || c == '_' || c == '.' || c == '~') {
			out += c;
		} else {
			out += '%';
			out += kHex[byte >> 4];
			out += kHex[byte & 15];
		}
	}
	return out;
}

std::string explain(const HttpResponse &reply, const char *otherwise)
{
	if (reply.certificate_error)
		return "The connection is not secure, so it was stopped. Check this computer's date and time, and your network.";
	if (reply.status == 0)
		return "Cannot reach VerseFloo. Check your internet connection and try again.";
	if (reply.status == 401)
		return "VerseFloo is checking your sign-in. Try again in a moment.";
	if (reply.status == 429)
		return "Too many requests. Wait a minute and try again.";
	return otherwise;
}

std::optional<SongResult> parse_song(const Json &o)
{
	if (!o.is_object())
		return std::nullopt;
	const auto text = [&o](const char *key, std::string &out) {
		const auto it = o.find(key);
		if (it == o.end() || !it->is_string())
			return false;
		out = it->get<std::string>();
		return true;
	};
	SongResult song;
	if (!text("id", song.id) || !text("title", song.title) || !text("author", song.author))
		return std::nullopt;
	text("credits", song.credits); // may be null
	if (const auto it = o.find("stanzas"); it != o.end() && it->is_number_unsigned() && it->get<uint64_t>() <= 1000)
		song.stanzas = it->get<int>();
	if (const auto it = o.find("inSet"); it != o.end() && it->is_boolean())
		song.in_set = it->get<bool>();
	return song;
}
} // namespace

SongSearch search_songs(const Endpoint &api, std::string_view access_token, std::string_view text, std::chrono::milliseconds timeout,
			const std::atomic<bool> &stop)
{
	const HttpResponse reply = http_request(api, "GET", "/v1/obs/songs?q=" + encode(text), access_token, std::nullopt, timeout, stop);
	const char *failed = "VerseFloo could not search for songs. Try again.";
	if (reply.status != 200)
		return {{}, explain(reply, failed)};
	const Json body = Json::parse(reply.body, nullptr, /* allow_exceptions */ false);
	if (!body.is_object() || !body.contains("items") || !body["items"].is_array())
		return {{}, failed};
	SongSearch found;
	for (const Json &item : body["items"]) {
		auto song = parse_song(item);
		if (!song)
			return {{}, failed};
		found.songs.push_back(std::move(*song));
	}
	return found;
}

std::string add_song_to_set(const Endpoint &api, std::string_view access_token, std::string_view id, std::chrono::milliseconds timeout,
			    const std::atomic<bool> &stop)
{
	const HttpResponse reply =
		http_request(api, "POST", "/v1/obs/songs/" + encode(id) + "/add-to-set", access_token, std::nullopt, timeout, stop);
	if (reply.status >= 200 && reply.status < 300)
		return {};
	if (reply.status == 404)
		return "That song is no longer available.";
	return explain(reply, "The song could not be added. Try again.");
}

} // namespace versefloo
