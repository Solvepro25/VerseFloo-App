// SPDX-License-Identifier: GPL-2.0-or-later
// curl makes the TCP and TLS connection (CURLOPT_CONNECT_ONLY) and checks the certificate. The
// handshake and framing on top are ours, so this works with any libcurl, with or without its own
// WebSocket support.
#include "websocket/connection.hpp"

#include <algorithm>
#include <array>
#include <deque>
#include <utility>
#include <vector>

#include "../api/curl_setup.hpp"
#include "websocket/handshake.hpp"

namespace versefloo::ws {

using Clock = std::chrono::steady_clock;
using std::chrono::milliseconds;

namespace {
constexpr milliseconds kCloseWait{500};
/// Short steps, so `stop` is noticed quickly during the handshake.
constexpr milliseconds kHandshakeStep{200};
constexpr uint16_t kDropped = 1006;

milliseconds until(Clock::time_point deadline)
{
	return std::max(milliseconds(0), std::chrono::ceil<milliseconds>(deadline - Clock::now()));
}
} // namespace

struct Connection::Impl {
	enum class Read { Data, Nothing, Closed };

	explicit Impl(size_t max) : max_message(max), multi(curl_multi_init()) {}
	~Impl()
	{
		curl.reset();
		if (multi)
			curl_multi_cleanup(multi);
	}
	Impl(const Impl &) = delete;
	Impl &operator=(const Impl &) = delete;

	const size_t max_message;
	std::optional<Decoder> decoder; ///< New for every connection, so nothing is left over from the last one.
	CURLM *const multi; ///< Only for waiting and waking. Lives as long as this object, so wake() is always safe.
	CurlHandle curl;
	curl_socket_t socket = CURL_SOCKET_BAD;
	bool open = false;
	uint16_t code = kDropped;
	/// Frames stay at a fixed address until fully sent: some TLS libraries require a retry to use the same data.
	std::deque<std::vector<uint8_t>> outbox;
	size_t sent = 0; ///< Bytes of the first frame already sent.
	size_t pending = 0;

	void disconnect(uint16_t why)
	{
		if (open)
			code = why;
		open = false;
		curl.reset();
		socket = CURL_SOCKET_BAD;
		outbox.clear();
		sent = 0;
		pending = 0;
	}

	void queue(std::vector<uint8_t> bytes)
	{
		pending += bytes.size();
		outbox.push_back(std::move(bytes));
	}

	/// Sends what it can without waiting. False if the connection failed.
	bool flush()
	{
		while (!outbox.empty()) {
			const auto &frame = outbox.front();
			size_t n = 0;
			const CURLcode result = curl_easy_send(curl.get(), frame.data() + sent, frame.size() - sent, &n);
			if (result == CURLE_AGAIN || (result == CURLE_OK && n == 0))
				return true;
			if (result != CURLE_OK)
				return false;
			sent += n;
			pending -= n;
			if (sent == frame.size()) {
				outbox.pop_front();
				sent = 0;
			}
		}
		return true;
	}

	Read read(std::array<char, 16384> &buffer, size_t &n)
	{
		n = 0;
		const CURLcode result = curl_easy_recv(curl.get(), buffer.data(), buffer.size(), &n);
		if (result == CURLE_AGAIN)
			return Read::Nothing;
		return result == CURLE_OK && n > 0 ? Read::Data : Read::Closed;
	}

	/// Waits until the socket is ready, the time is up or wake() is called. True if the socket is ready.
	bool wait(milliseconds timeout)
	{
		curl_waitfd fd{};
		fd.fd = socket;
		fd.events = short(CURL_WAIT_POLLIN | (outbox.empty() ? 0 : CURL_WAIT_POLLOUT));
		int ready = 0;
		const int ms = int(std::min<int64_t>(timeout.count(), 60'000));
		return curl_multi_poll(multi, &fd, 1, ms, &ready) == CURLM_OK && fd.revents != 0;
	}

	void queue_close(uint16_t why)
	{
		const std::array<uint8_t, 2> body{uint8_t(why >> 8), uint8_t(why & 0xFF)};
		queue(encode(Opcode::Close, body.data(), body.size(), make_mask()));
	}

	/// Sends what is queued, waiting only briefly, then disconnects.
	void finish(uint16_t why)
	{
		const auto deadline = Clock::now() + kCloseWait;
		while (flush() && !outbox.empty() && until(deadline) > milliseconds(0))
			wait(until(deadline));
		disconnect(why);
	}
};

Connection::Connection(size_t max_message) : impl_(std::make_unique<Impl>(max_message)) {}

Connection::~Connection()
{
	close(1001); // going away
}

Opened Connection::open(const Endpoint &endpoint, std::string_view path, std::string_view access_token,
			milliseconds timeout, const std::atomic<bool> &stop)
{
	Impl &c = *impl_;
	close(1000);
	c.decoder.emplace(c.max_message);
	c.code = kDropped;

	Opened opened;
	const auto fail = [&](const char *error) {
		c.disconnect(kDropped);
		opened.error = error;
		return opened;
	};

	const std::string key = make_key();
	const auto request = build_request(endpoint.host_header(), path, key, access_token);
	if (!c.multi || !request)
		return fail("could not prepare the connection");

	const auto deadline = Clock::now() + timeout;
	c.curl = make_curl(endpoint, endpoint.url("/"), timeout, stop);
	if (!c.curl || curl_easy_setopt(c.curl.get(), CURLOPT_CONNECT_ONLY, 1L) != CURLE_OK ||
	    curl_easy_setopt(c.curl.get(), CURLOPT_HTTPPROXYTUNNEL, 1L) != CURLE_OK)
		return fail("could not prepare the connection");
	const CURLcode connected = curl_easy_perform(c.curl.get());
	if (connected != CURLE_OK) {
		opened.certificate_error = is_certificate_error(connected);
		return fail(curl_easy_strerror(connected));
	}
	if (curl_easy_getinfo(c.curl.get(), CURLINFO_ACTIVESOCKET, &c.socket) != CURLE_OK || c.socket == CURL_SOCKET_BAD)
		return fail("the connection closed at once");

	c.queue(std::vector<uint8_t>(request->begin(), request->end()));
	std::string received;
	std::array<char, 16384> buffer;
	while (true) {
		if (stop.load())
			return fail("stopped");
		if (until(deadline) == milliseconds(0))
			return fail("the handshake timed out");
		if (!c.flush())
			return fail("the connection closed during the handshake");
		size_t n = 0;
		const auto got = c.read(buffer, n);
		if (got == Impl::Read::Closed)
			return fail("the connection closed during the handshake");
		if (got == Impl::Read::Nothing) {
			c.wait(std::min(kHandshakeStep, until(deadline)));
			continue;
		}
		received.append(buffer.data(), n);
		const HandshakeReply reply = parse_response(received, key);
		if (reply.result == HandshakeResult::NeedMore)
			continue;
		opened.status = reply.status;
		if (reply.result == HandshakeResult::Refused) {
			opened.result = OpenResult::Refused;
			return fail("the server refused the connection");
		}
		if (reply.result == HandshakeResult::Invalid)
			return fail("the server's handshake reply was not valid");
		// the first messages can arrive together with the reply
		const auto *rest = reinterpret_cast<const uint8_t *>(received.data()) + reply.consumed;
		c.decoder->feed(rest, received.size() - reply.consumed); // receive() handles any error
		c.open = true;
		opened.result = OpenResult::Ok;
		return opened;
	}
}

bool Connection::send(Opcode opcode, const uint8_t *data, size_t size)
{
	Impl &c = *impl_;
	if (!c.open)
		return false;
	// 14 bytes is the largest frame header
	if (size > kMaxPending || c.pending + size + 14 > kMaxPending)
		return false;
	c.queue(encode(opcode, data, size, make_mask()));
	if (!c.flush()) {
		c.disconnect(kDropped);
		return false;
	}
	return true;
}

std::optional<Message> Connection::receive(milliseconds timeout)
{
	Impl &c = *impl_;
	const auto deadline = Clock::now() + timeout;
	std::array<char, 16384> buffer;
	while (c.open) {
		while (auto m = c.decoder->next()) {
			if (m->opcode == Opcode::Text || m->opcode == Opcode::Binary)
				return m;
			if (m->opcode == Opcode::Ping) {
				c.queue(encode(Opcode::Pong, m->payload.data(), m->payload.size(), make_mask()));
				// answering pings must not use up memory if the server never reads the replies
				if (c.pending > 2 * kMaxPending) {
					c.disconnect(kDropped);
					return std::nullopt;
				}
			} else if (m->opcode == Opcode::Close) {
				const uint16_t why = ws::close_code(*m);
				c.queue_close(why == 1005 ? uint16_t(1000) : why); // 1005 must never be sent
				c.finish(why);
				return std::nullopt;
			}
		}
		if (c.decoder->error() != 0) {
			const uint16_t why = c.decoder->error();
			c.queue_close(why);
			c.finish(why);
			return std::nullopt;
		}
		if (!c.flush()) {
			c.disconnect(kDropped);
			return std::nullopt;
		}
		// always try to read before waiting: TLS may already hold data that the socket no longer shows
		size_t n = 0;
		const auto got = c.read(buffer, n);
		if (got == Impl::Read::Data) {
			c.decoder->feed(reinterpret_cast<const uint8_t *>(buffer.data()), n);
			continue;
		}
		if (got == Impl::Read::Closed) {
			c.disconnect(kDropped);
			return std::nullopt;
		}
		const auto left = until(deadline);
		if (left == milliseconds(0) || !c.wait(left))
			return std::nullopt; // time is up, or wake() was called
	}
	return std::nullopt;
}

void Connection::wake()
{
	if (impl_->multi)
		curl_multi_wakeup(impl_->multi);
}

void Connection::close(uint16_t code)
{
	Impl &c = *impl_;
	if (c.open) {
		c.queue_close(code);
		c.finish(code);
	} else {
		c.disconnect(kDropped);
	}
}

bool Connection::is_open() const
{
	return impl_->open;
}

uint16_t Connection::close_code() const
{
	return impl_->code;
}

size_t Connection::pending_bytes() const
{
	return impl_->pending;
}

} // namespace versefloo::ws
