// SPDX-License-Identifier: GPL-2.0-or-later
#include "audio/obs_audio.hpp"

#include <media-io/audio-io.h>

#include <algorithm>
#include <utility>
#include <vector>

#include "session/session_manager.hpp"

namespace versefloo {

ObsAudioCapture::ObsAudioCapture(SessionManager &manager)
	: pipeline_([&manager](std::vector<uint8_t> frame) { return manager.send_audio(std::move(frame)); })
{
}

ObsAudioCapture::~ObsAudioCapture()
{
	detach();
}

void ObsAudioCapture::update(bool publishing, const std::string &source_id)
{
	const bool wanted = publishing && !source_id.empty();
	if (source_ && (!wanted || source_id != id_ || obs_source_removed(source_)))
		detach();
	if (wanted && !source_)
		attach(source_id);
}

bool ObsAudioCapture::attach(const std::string &source_id)
{
	obs_audio_info info{};
	if (!obs_get_audio_info(&info) || info.samples_per_sec == 0) {
		blog(LOG_WARNING, "[versefloo] OBS has no audio output, so there is nothing to listen to");
		return false;
	}
	obs_source_t *source = obs_get_source_by_uuid(source_id.c_str());
	if (!source)
		return false; // not in this scene collection; the dock asks for another
	if (obs_source_removed(source) || !(obs_source_get_output_flags(source) & OBS_SOURCE_AUDIO)) {
		obs_source_release(source);
		return false;
	}
	channels_ = std::min<size_t>(get_audio_channels(info.speakers), MAX_AV_PLANES);
	pipeline_.start(info.samples_per_sec);
	obs_source_add_audio_capture_callback(source, captured, this);
	source_ = source;
	id_ = source_id;
	// no source name: it is the user's own label
	blog(LOG_INFO, "[versefloo] Listening to the chosen audio source (%u Hz, %zu channels)", info.samples_per_sec, channels_);
	return true;
}

void ObsAudioCapture::detach()
{
	if (!source_)
		return;
	// OBS calls the callback while holding the source's callback lock, so once this returns it is not
	// running and will not run again
	obs_source_remove_audio_capture_callback(source_, captured, this);
	obs_source_release(std::exchange(source_, nullptr));
	id_.clear();
	pipeline_.stop();
	const AudioPipeline::Stats stats = pipeline_.stats();
	blog(LOG_INFO, "[versefloo] Stopped listening (%llu frames sent, %llu not sent, %llu blocks dropped so far)",
	     static_cast<unsigned long long>(stats.frames_sent), static_cast<unsigned long long>(stats.frames_refused),
	     static_cast<unsigned long long>(stats.blocks_dropped));
}

void ObsAudioCapture::captured(void *param, obs_source_t *, const struct audio_data *audio, bool muted)
{
	auto *self = static_cast<ObsAudioCapture *>(param);
	if (!audio || audio->frames == 0)
		return;
	// OBS hands sources' audio to these callbacks as planar 32-bit float, one plane per channel
	const float *planes[MAX_AV_PLANES] = {};
	for (size_t c = 0; c < self->channels_; c++)
		planes[c] = reinterpret_cast<const float *>(audio->data[c]);
	self->pipeline_.push(planes, self->channels_, audio->frames, muted);
}

} // namespace versefloo
