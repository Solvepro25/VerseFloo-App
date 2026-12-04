// SPDX-License-Identifier: GPL-2.0-or-later
#include "websocket/frame.hpp"

#include <utility>

namespace versefloo::ws {

namespace {
constexpr uint16_t kProtocolError = 1002;
constexpr uint16_t kInvalidText = 1007;
constexpr uint16_t kTooBig = 1009;

bool is_control(uint8_t opcode)
{
	return opcode >= 8;
}

/// Codes that may appear in a close frame (RFC 6455, section 7.4, and the IANA registry).
bool is_valid_close_code(uint16_t code)
{
	if (code >= 3000 && code <= 4999)
		return true;
	return code >= 1000 && code <= 1014 && code != 1004 && code != 1005 && code != 1006;
}
} // namespace

std::vector<uint8_t> encode(Opcode opcode, const uint8_t *data, size_t size, const std::array<uint8_t, 4> &mask)
{
	std::vector<uint8_t> out;
	out.reserve(size + 14);
	out.push_back(uint8_t(0x80 | uint8_t(opcode)));
	if (size < 126) {
		out.push_back(uint8_t(0x80 | size));
	} else {
		const bool wide = size > 0xFFFF;
		out.push_back(uint8_t(0x80 | (wide ? 127 : 126)));
		for (int shift = wide ? 56 : 8; shift >= 0; shift -= 8)
			out.push_back(uint8_t(uint64_t(size) >> shift));
	}
	out.insert(out.end(), mask.begin(), mask.end());
	for (size_t i = 0; i < size; i++)
		out.push_back(uint8_t(data[i] ^ mask[i % 4]));
	return out;
}

bool Decoder::fail(uint16_t code)
{
	error_ = code;
	buffer_.clear();
	offset_ = 0;
	partial_.reset();
	return false;
}

bool Decoder::feed(const uint8_t *data, size_t size)
{
	if (error_ != 0)
		return false;
	buffer_.insert(buffer_.end(), data, data + size);
	while (read_frame()) {
	}
	if (error_ != 0)
		return false;
	buffer_.erase(buffer_.begin(), buffer_.begin() + std::ptrdiff_t(offset_));
	offset_ = 0;
	return true;
}

std::optional<Message> Decoder::next()
{
	if (ready_.empty())
		return std::nullopt;
	std::optional<Message> m(std::move(ready_.front()));
	ready_.pop_front();
	return m;
}

bool Decoder::finish(Opcode opcode, std::vector<uint8_t> payload)
{
	if (opcode == Opcode::Text && !is_valid_utf8(payload.data(), payload.size()))
		return fail(kInvalidText);
	ready_.push_back({opcode, std::move(payload)});
	return true;
}

bool Decoder::read_frame()
{
	const uint8_t *p = buffer_.data() + offset_;
	const size_t available = buffer_.size() - offset_;
	if (available < 2)
		return false;

	const bool final = (p[0] & 0x80) != 0;
	const uint8_t opcode = p[0] & 0x0F;
	const uint8_t length7 = p[1] & 0x7F;
	if ((p[0] & 0x70) != 0) // reserved bits: no extension was agreed
		return fail(kProtocolError);
	if ((p[1] & 0x80) != 0) // servers never mask
		return fail(kProtocolError);
	if (!(opcode <= 2 || (opcode >= 8 && opcode <= 10)))
		return fail(kProtocolError);
	if (is_control(opcode) && (!final || length7 > 125))
		return fail(kProtocolError);
	if (opcode == 0 && !partial_) // nothing to continue
		return fail(kProtocolError);
	if ((opcode == 1 || opcode == 2) && partial_) // the previous message is unfinished
		return fail(kProtocolError);

	size_t header = 2;
	uint64_t length = length7;
	if (length7 >= 126) {
		const size_t extra = length7 == 126 ? 2 : 8;
		if (available < header + extra)
			return false;
		length = 0;
		for (size_t i = 0; i < extra; i++)
			length = (length << 8) | p[header + i];
		header += extra;
		const bool shortest = extra == 2 ? length >= 126 : length > 0xFFFF;
		if (!shortest || (length >> 63) != 0)
			return fail(kProtocolError);
	}
	// checked before waiting for the payload, so a false length cannot make us store data
	const size_t already = !is_control(opcode) && partial_ ? partial_->payload.size() : 0;
	if (length > max_message_ - already)
		return fail(kTooBig);
	if (available - header < length)
		return false;

	std::vector<uint8_t> payload(p + header, p + header + size_t(length));
	offset_ += header + size_t(length);

	if (opcode == uint8_t(Opcode::Close)) {
		const Message m{Opcode::Close, payload};
		if (payload.size() == 1 || (payload.size() >= 2 && !is_valid_close_code(close_code(m))))
			return fail(kProtocolError);
		if (payload.size() > 2 && !is_valid_utf8(payload.data() + 2, payload.size() - 2))
			return fail(kInvalidText);
	}
	if (is_control(opcode))
		return finish(Opcode(opcode), std::move(payload));
	if (!partial_) {
		if (final)
			return finish(Opcode(opcode), std::move(payload));
		partial_ = Message{Opcode(opcode), std::move(payload)};
		return true;
	}
	partial_->payload.insert(partial_->payload.end(), payload.begin(), payload.end());
	if (!final)
		return true;
	Message whole = std::move(*partial_);
	partial_.reset();
	return finish(whole.opcode, std::move(whole.payload));
}

uint16_t close_code(const Message &message)
{
	if (message.payload.size() < 2)
		return 1005;
	return uint16_t((message.payload[0] << 8) | message.payload[1]);
}

bool is_valid_utf8(const uint8_t *data, size_t size)
{
	size_t i = 0;
	while (i < size) {
		const uint8_t lead = data[i];
		if (lead < 0x80) {
			i++;
			continue;
		}
		size_t extra = 0;
		uint32_t code = 0;
		uint32_t smallest = 0;
		if ((lead & 0xE0) == 0xC0) {
			extra = 1;
			code = lead & 0x1Fu;
			smallest = 0x80;
		} else if ((lead & 0xF0) == 0xE0) {
			extra = 2;
			code = lead & 0x0Fu;
			smallest = 0x800;
		} else if ((lead & 0xF8) == 0xF0) {
			extra = 3;
			code = lead & 0x07u;
			smallest = 0x10000;
		} else {
			return false;
		}
		if (size - i <= extra)
			return false;
		for (size_t k = 1; k <= extra; k++) {
			if ((data[i + k] & 0xC0) != 0x80)
				return false;
			code = (code << 6) | (data[i + k] & 0x3Fu);
		}
		// overlong forms, surrogates and values beyond Unicode
		if (code < smallest || (code >= 0xD800 && code <= 0xDFFF) || code > 0x10FFFF)
			return false;
		i += extra + 1;
	}
	return true;
}

} // namespace versefloo::ws
