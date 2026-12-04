// SPDX-License-Identifier: GPL-2.0-or-later
// WebSocket handshake and framing (RFC 6455). Everything from the network is treated as hostile.
#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <array>
#include <string>
#include <vector>

#include "websocket/frame.hpp"
#include "websocket/handshake.hpp"

using namespace versefloo::ws;
using Bytes = std::vector<uint8_t>;

namespace {
Bytes bytes(std::initializer_list<int> v)
{
	return Bytes(v.begin(), v.end());
}
Bytes server_frame(uint8_t first, const Bytes &payload)
{
	Bytes f{first};
	if (payload.size() < 126) {
		f.push_back(uint8_t(payload.size()));
	} else {
		f.push_back(126);
		f.push_back(uint8_t(payload.size() >> 8));
		f.push_back(uint8_t(payload.size()));
	}
	f.insert(f.end(), payload.begin(), payload.end());
	return f;
}
std::string text(const Message &m)
{
	return std::string(m.payload.begin(), m.payload.end());
}
} // namespace

TEST_CASE("the accept key matches the example in RFC 6455", "[handshake]")
{
	CHECK(accept_key("dGhlIHNhbXBsZSBub25jZQ==") == "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
}

TEST_CASE("handshake keys and frame masks are random", "[handshake]")
{
	const auto key = make_key();
	CHECK(key.size() == 24); // 16 bytes in base64
	CHECK(key.ends_with("=="));
	CHECK(key != make_key());
	std::vector<std::array<uint8_t, 4>> masks;
	for (int i = 0; i < 16; i++)
		masks.push_back(make_mask());
	CHECK(std::any_of(masks.begin(), masks.end(), [&](const auto &m) { return m != masks[0]; }));
}

TEST_CASE("the handshake request is complete and cannot be injected into", "[handshake]")
{
	const auto r = build_request("api.versefloo.com", "/v1/live/ws", "dGhlIHNhbXBsZSBub25jZQ==", "token-123");
	REQUIRE(r);
	CHECK(r->starts_with("GET /v1/live/ws HTTP/1.1\r\n"));
	for (const char *h : {"Host: api.versefloo.com\r\n", "Upgrade: websocket\r\n", "Connection: Upgrade\r\n", "Sec-WebSocket-Version: 13\r\n",
			      "Authorization: Bearer token-123\r\n"})
		CHECK(r->find(h) != std::string::npos);
	CHECK(r->find("Origin:") == std::string::npos); // the API refuses Bearer tokens sent with an Origin
	CHECK(r->ends_with("\r\n\r\n"));
	CHECK_FALSE(build_request("api.versefloo.com", "/v1/live/ws", "key", "bad\r\nX-Evil: 1"));
	CHECK_FALSE(build_request("host\r\nX-Evil: 1", "/v1/live/ws", "key", "token"));
	CHECK_FALSE(build_request("api.versefloo.com", "/a b", "key", "token"));
}

TEST_CASE("the handshake reply must prove it is a WebSocket server", "[handshake]")
{
	const std::string key = "dGhlIHNhbXBsZSBub25jZQ==";
	const std::string ok = "HTTP/1.1 101 Switching Protocols\r\nupgrade: WebSocket\r\nCONNECTION: keep-alive, Upgrade\r\n"
			       "Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\r\n\r\n";
	auto r = parse_response(ok + "extra", key);
	CHECK(r.result == HandshakeResult::Ok);
	CHECK(r.consumed == ok.size()); // bytes after the headers are the first frame
	CHECK(parse_response(ok.substr(0, 40), key).result == HandshakeResult::NeedMore);

	auto wrong = ok;
	wrong.replace(wrong.find("s3pP"), 4, "AAAA");
	CHECK(parse_response(wrong, key).result == HandshakeResult::Invalid);
	auto missing = ok;
	missing.erase(missing.find("upgrade:"), std::string("upgrade: WebSocket\r\n").size());
	CHECK(parse_response(missing, key).result == HandshakeResult::Invalid);
	auto extension = ok;
	extension.insert(extension.size() - 2, "Sec-WebSocket-Extensions: permessage-deflate\r\n"); // never requested
	CHECK(parse_response(extension, key).result == HandshakeResult::Invalid);

	const auto refused = parse_response("HTTP/1.1 401 Unauthorized\r\n\r\n", key);
	CHECK(refused.result == HandshakeResult::Refused);
	CHECK(refused.status == 401);
	CHECK(parse_response(std::string(20'000, 'x'), key).result == HandshakeResult::Invalid); // never ends
}

TEST_CASE("client frames are masked and use the shortest length encoding", "[frame]")
{
	const std::array<uint8_t, 4> mask{0x37, 0xfa, 0x21, 0x3d};
	const std::string hello = "Hello";
	// the masked "Hello" example in RFC 6455, section 5.7
	CHECK(encode(Opcode::Text, reinterpret_cast<const uint8_t *>(hello.data()), hello.size(), mask) ==
	      bytes({0x81, 0x85, 0x37, 0xfa, 0x21, 0x3d, 0x7f, 0x9f, 0x4d, 0x51, 0x58}));
	const Bytes mid(126, 1), big(65536, 1);
	CHECK(encode(Opcode::Binary, mid.data(), mid.size(), mask)[1] == (0x80 | 126));
	CHECK(encode(Opcode::Binary, big.data(), big.size(), mask)[1] == (0x80 | 127));
	CHECK(encode(Opcode::Close, nullptr, 0, mask).size() == 6);
}

TEST_CASE("decoding works however the network splits the bytes", "[frame]")
{
	Bytes stream = server_frame(0x81, bytes({'h', 'i'}));
	for (uint8_t b : server_frame(0x82, Bytes(300, 7)))
		stream.push_back(b);
	for (size_t step : {size_t(1), size_t(3), stream.size()}) {
		Decoder d(1024);
		std::vector<Message> got;
		for (size_t i = 0; i < stream.size(); i += step) {
			REQUIRE(d.feed(stream.data() + i, std::min(step, stream.size() - i)));
			while (auto m = d.next())
				got.push_back(std::move(*m));
		}
		REQUIRE(got.size() == 2);
		CHECK(text(got[0]) == "hi");
		CHECK(got[1].opcode == Opcode::Binary);
		CHECK(got[1].payload.size() == 300);
	}
}

TEST_CASE("fragments are joined, and control frames may arrive between them", "[frame]")
{
	Decoder d(1024);
	for (const auto &f : {server_frame(0x01, bytes({'a'})), server_frame(0x89, bytes({'p'})), server_frame(0x80, bytes({'b'}))})
		REQUIRE(d.feed(f.data(), f.size()));
	auto ping = d.next();
	REQUIRE(ping);
	CHECK(ping->opcode == Opcode::Ping);
	auto joined = d.next();
	REQUIRE(joined);
	CHECK(text(*joined) == "ab");
	CHECK_FALSE(d.next());
}

TEST_CASE("protocol errors close the connection with the right code", "[frame]")
{
	struct Case {
		const char *name;
		Bytes data;
		uint16_t code;
	};
	const std::vector<Case> cases = {
		{"masked server frame", bytes({0x81, 0x81, 1, 2, 3, 4, 5}), 1002},
		{"reserved bit", bytes({0xC1, 0x00}), 1002},
		{"unknown opcode", bytes({0x83, 0x00}), 1002},
		{"fragmented control frame", bytes({0x09, 0x00}), 1002},
		{"oversized control frame", server_frame(0x89, Bytes(126, 0)), 1002},
		{"continuation without a start", bytes({0x80, 0x00}), 1002},
		{"length not in its shortest form", bytes({0x81, 126, 0, 5, 'h', 'e', 'l', 'l', 'o'}), 1002},
		{"close frame with a one-byte body", bytes({0x88, 0x01, 0x03}), 1002},
		{"64-bit length with its top bit set", bytes({0x82, 127, 0x80, 0, 0, 0, 0, 0, 0, 0}), 1002},
		{"invalid UTF-8 text", server_frame(0x81, bytes({0xC3, 0x28})), 1007},
		{"UTF-8 surrogate", server_frame(0x81, bytes({0xED, 0xA0, 0x80})), 1007},
		{"over the size limit", server_frame(0x82, Bytes(1025, 0)), 1009},
		{"huge declared length, refused before any memory is reserved", bytes({0x82, 127, 0, 0, 0, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF}), 1009},
	};
	for (const auto &c : cases) {
		INFO(c.name);
		Decoder d(1024);
		d.feed(c.data.data(), c.data.size());
		CHECK_FALSE(d.next());
		CHECK(d.error() == c.code);
		const auto more = server_frame(0x81, bytes({'x'}));
		CHECK_FALSE(d.feed(more.data(), more.size())); // nothing more is accepted
	}
}

TEST_CASE("the size limit covers the whole fragmented message", "[frame]")
{
	Decoder d(1024);
	const auto a = server_frame(0x02, Bytes(1000, 0));
	const auto b = server_frame(0x80, Bytes(100, 0));
	CHECK(d.feed(a.data(), a.size()));
	d.feed(b.data(), b.size());
	CHECK_FALSE(d.next());
	CHECK(d.error() == 1009);
}

TEST_CASE("close frames carry their code", "[frame]")
{
	Decoder d(1024);
	const auto f = server_frame(0x88, bytes({0x0F, 0xA1})); // 4001
	REQUIRE(d.feed(f.data(), f.size()));
	auto m = d.next();
	REQUIRE(m);
	CHECK(m->opcode == Opcode::Close);
	CHECK(close_code(*m) == 4001);
	CHECK(close_code(Message{Opcode::Close, {}}) == 1005);
}
