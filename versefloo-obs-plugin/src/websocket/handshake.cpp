// SPDX-License-Identifier: GPL-2.0-or-later
#include "websocket/handshake.hpp"

#include <algorithm>
#include <random>
#include <vector>

namespace versefloo::ws {

namespace {
constexpr size_t kMaxHeaders = 16 * 1024;

uint32_t rotate_left(uint32_t v, int n)
{
	return (v << n) | (v >> (32 - n));
}

/// RFC 6455 requires SHA-1 for this one check. Nothing here relies on it for security.
std::array<uint8_t, 20> sha1(std::string_view input)
{
	uint32_t h[5] = {0x67452301u, 0xEFCDAB89u, 0x98BADCFEu, 0x10325476u, 0xC3D2E1F0u};
	std::vector<uint8_t> data(input.begin(), input.end());
	const uint64_t bits = uint64_t(data.size()) * 8;
	data.push_back(0x80);
	while (data.size() % 64 != 56)
		data.push_back(0);
	for (int shift = 56; shift >= 0; shift -= 8)
		data.push_back(uint8_t(bits >> shift));

	for (size_t block = 0; block < data.size(); block += 64) {
		uint32_t w[80];
		for (size_t i = 0; i < 16; i++) {
			const uint8_t *b = &data[block + i * 4];
			w[i] = uint32_t(b[0]) << 24 | uint32_t(b[1]) << 16 | uint32_t(b[2]) << 8 | uint32_t(b[3]);
		}
		for (size_t i = 16; i < 80; i++)
			w[i] = rotate_left(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);

		uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4];
		for (size_t i = 0; i < 80; i++) {
			uint32_t f = 0;
			uint32_t k = 0;
			if (i < 20) {
				f = (b & c) | (~b & d);
				k = 0x5A827999u;
			} else if (i < 40) {
				f = b ^ c ^ d;
				k = 0x6ED9EBA1u;
			} else if (i < 60) {
				f = (b & c) | (b & d) | (c & d);
				k = 0x8F1BBCDCu;
			} else {
				f = b ^ c ^ d;
				k = 0xCA62C1D6u;
			}
			const uint32_t next = rotate_left(a, 5) + f + e + k + w[i];
			e = d;
			d = c;
			c = rotate_left(b, 30);
			b = a;
			a = next;
		}
		h[0] += a;
		h[1] += b;
		h[2] += c;
		h[3] += d;
		h[4] += e;
	}

	std::array<uint8_t, 20> out{};
	for (size_t i = 0; i < out.size(); i++)
		out[i] = uint8_t(h[i / 4] >> (24 - 8 * (i % 4)));
	return out;
}

std::string base64(const uint8_t *data, size_t size)
{
	static constexpr char kAlphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
	std::string out;
	for (size_t i = 0; i < size; i += 3) {
		const size_t n = std::min<size_t>(3, size - i);
		uint32_t v = 0;
		for (size_t k = 0; k < 3; k++)
			v = (v << 8) | (k < n ? uint32_t(data[i + k]) : 0u);
		for (size_t k = 0; k < 4; k++)
			out += k <= n ? kAlphabet[(v >> (18 - 6 * k)) & 63u] : '=';
	}
	return out;
}

/// On all three target platforms, std::random_device uses a secure system generator.
template<size_t N> std::array<uint8_t, N> random_bytes()
{
	std::random_device device;
	std::array<uint8_t, N> out{};
	for (auto &b : out)
		b = uint8_t(device() & 0xFF);
	return out;
}

bool is_alnum(char c)
{
	return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9');
}

/// True when `s` is not empty and contains only letters, digits and the `extra` characters.
bool only(std::string_view s, std::string_view extra)
{
	return !s.empty() && std::all_of(s.begin(), s.end(), [&](char c) {
		return is_alnum(c) || extra.find(c) != std::string_view::npos;
	});
}

char lower(char c)
{
	return c >= 'A' && c <= 'Z' ? char(c - 'A' + 'a') : c;
}

bool same_ignoring_case(std::string_view a, std::string_view b)
{
	return a.size() == b.size() &&
	       std::equal(a.begin(), a.end(), b.begin(), [](char x, char y) { return lower(x) == lower(y); });
}

std::string_view trim(std::string_view s)
{
	while (!s.empty() && (s.front() == ' ' || s.front() == '\t'))
		s.remove_prefix(1);
	while (!s.empty() && (s.back() == ' ' || s.back() == '\t'))
		s.remove_suffix(1);
	return s;
}

/// Whether a comma-separated header value contains `token`.
bool has_token(std::string_view list, std::string_view token)
{
	while (true) {
		const size_t comma = list.find(',');
		if (same_ignoring_case(trim(list.substr(0, comma)), token))
			return true;
		if (comma == std::string_view::npos)
			return false;
		list.remove_prefix(comma + 1);
	}
}
} // namespace

std::string make_key()
{
	const auto bytes = random_bytes<16>();
	return base64(bytes.data(), bytes.size());
}

std::array<uint8_t, 4> make_mask()
{
	return random_bytes<4>();
}

std::string accept_key(std::string_view key)
{
	const auto digest = sha1(std::string(key) + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11");
	return base64(digest.data(), digest.size());
}

std::optional<std::string> build_request(std::string_view host, std::string_view path, std::string_view key,
					 std::string_view access_token)
{
	const bool path_ok = !path.empty() && path.front() == '/' &&
			     std::all_of(path.begin(), path.end(), [](char c) { return c > ' ' && c < 0x7F; });
	if (!path_ok || !only(host, ".-:[]") || !only(key, "+/=") || !only(access_token, "-._~+/="))
		return std::nullopt;

	std::string r;
	r.append("GET ").append(path).append(" HTTP/1.1\r\n");
	r.append("Host: ").append(host).append("\r\n");
	r.append("Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\n");
	r.append("Sec-WebSocket-Key: ").append(key).append("\r\n");
	r.append("Authorization: Bearer ").append(access_token).append("\r\n\r\n");
	return r;
}

HandshakeReply parse_response(std::string_view received, std::string_view key)
{
	HandshakeReply reply;
	const auto invalid = [&reply] {
		reply.result = HandshakeResult::Invalid;
		return reply;
	};

	const size_t end = received.substr(0, kMaxHeaders).find("\r\n\r\n");
	if (end == std::string_view::npos)
		return received.size() >= kMaxHeaders ? invalid() : reply;
	reply.consumed = end + 4;
	std::string_view rest = received.substr(0, end + 2); // every line, including the last, ends with \r\n

	const size_t first_end = rest.find("\r\n");
	const std::string_view status_line = rest.substr(0, first_end);
	rest.remove_prefix(first_end + 2);
	if (status_line.size() < 12 || !status_line.starts_with("HTTP/1.1 ") ||
	    (status_line.size() > 12 && status_line[12] != ' '))
		return invalid();
	for (char c : status_line.substr(9, 3)) {
		if (c < '0' || c > '9')
			return invalid();
		reply.status = reply.status * 10 + (c - '0');
	}
	if (reply.status != 101) {
		reply.result = HandshakeResult::Refused;
		return reply;
	}

	bool upgrade = false;
	bool connection = false;
	bool accept_matches = false;
	int accept_headers = 0;
	while (!rest.empty()) {
		const size_t line_end = rest.find("\r\n");
		const std::string_view line = rest.substr(0, line_end);
		rest.remove_prefix(line_end + 2);
		const size_t colon = line.find(':');
		if (colon == 0 || colon == std::string_view::npos)
			return invalid();
		const std::string_view name = line.substr(0, colon);
		const std::string_view value = trim(line.substr(colon + 1));
		if (same_ignoring_case(name, "Upgrade")) {
			upgrade = upgrade || same_ignoring_case(value, "websocket");
		} else if (same_ignoring_case(name, "Connection")) {
			connection = connection || has_token(value, "Upgrade");
		} else if (same_ignoring_case(name, "Sec-WebSocket-Accept")) {
			accept_headers++;
			accept_matches = value == accept_key(key);
		} else if (same_ignoring_case(name, "Sec-WebSocket-Extensions") ||
			   same_ignoring_case(name, "Sec-WebSocket-Protocol")) {
			return invalid(); // we never ask for either
		}
	}
	if (!upgrade || !connection || accept_headers != 1 || !accept_matches)
		return invalid();
	reply.result = HandshakeResult::Ok;
	return reply;
}

} // namespace versefloo::ws
