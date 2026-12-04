// SPDX-License-Identifier: GPL-2.0-or-later
// Captures the audio source chosen in the dock while this OBS is the session's audio source, through
// OBS's audio capture callback (obs_source_add_audio_capture_callback, checked in the 32.0.0 SDK). Part of the
// plugin only: it needs libobs.
#pragma once

#include <obs.h>

#include <string>

#include "session/audio_capture.hpp"

namespace versefloo {

class SessionManager;

/// OBS's main thread only, apart from the callback, which OBS runs on the source's audio thread.
class ObsAudioCapture {
public:
	explicit ObsAudioCapture(SessionManager &manager);
	/// Stops capturing first, so OBS calls nothing here afterwards.
	~ObsAudioCapture();
	ObsAudioCapture(const ObsAudioCapture &) = delete;
	ObsAudioCapture &operator=(const ObsAudioCapture &) = delete;

	/// Starts, switches or stops capture. `source_id` is the chosen source's UUID, or empty.
	void update(bool publishing, const std::string &source_id);
	/// The UUID of the source being captured, or empty.
	const std::string &capturing() const { return id_; }

private:
	static void captured(void *param, obs_source_t *source, const struct audio_data *audio, bool muted);
	bool attach(const std::string &source_id);
	void detach();

	AudioPipeline pipeline_;
	obs_source_t *source_ = nullptr; ///< Held while capturing, so it cannot be destroyed under the callback.
	std::string id_;
	size_t channels_ = 0; ///< OBS's channel count when capture started; read by the callback.
};

} // namespace versefloo
