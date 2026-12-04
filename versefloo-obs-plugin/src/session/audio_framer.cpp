// SPDX-License-Identifier: GPL-2.0-or-later
#include "session/audio_framer.hpp"

#include <algorithm>
#include <cmath>
#include <utility>

namespace versefloo {

int16_t to_pcm16(float sample)
{
	if (std::isnan(sample))
		return 0;
	const float v = std::clamp(sample, -1.0f, 1.0f);
	return int16_t(std::lround(v < 0.0f ? v * 32768.0f : v * 32767.0f));
}

AudioFramer::AudioFramer(OnFrame on_frame) : on_frame_(std::move(on_frame))
{
	frame_.reserve(kFrameBytes);
}

void AudioFramer::push(const float *samples, size_t count)
{
	for (size_t i = 0; i < count; i++) {
		const uint16_t v = uint16_t(to_pcm16(samples[i]));
		frame_.push_back(uint8_t(v & 0xFF)); // little-endian on every platform
		frame_.push_back(uint8_t(v >> 8));
		if (frame_.size() == kFrameBytes) {
			std::vector<uint8_t> full;
			full.reserve(kFrameBytes);
			full.swap(frame_);
			on_frame_(std::move(full));
		}
	}
}

void AudioFramer::reset()
{
	frame_.clear();
}

} // namespace versefloo
