// SPDX-License-Identifier: GPL-2.0-or-later
// Turns mono 16 kHz float samples into the frames the API needs. Runs on the audio worker, never in
// OBS's audio callback.
#pragma once

#include <cstddef>
#include <cstdint>
#include <functional>
#include <vector>

namespace versefloo {

constexpr int kAudioSampleRate = 16000;
constexpr size_t kFrameBytes = 3200; ///< 100 ms: 1,600 samples of 2 bytes.

/// Limits loud samples and turns invalid ones (NaN) into silence.
int16_t to_pcm16(float sample);

class AudioFramer {
public:
	using OnFrame = std::function<void(std::vector<uint8_t>)>;

	explicit AudioFramer(OnFrame on_frame);
	void push(const float *samples, size_t count);
	/// Drops a partly filled frame, for example when capture stops.
	void reset();

private:
	OnFrame on_frame_;
	std::vector<uint8_t> frame_;
};

} // namespace versefloo
