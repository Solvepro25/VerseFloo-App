// SPDX-License-Identifier: GPL-2.0-or-later
// Takes audio from OBS's audio thread and turns it into the frames the API needs, on a worker of its
// own. No OBS, Qt or network, so it can be tested and sanitized on its own. Audio stays in memory: it is
// never written to disk or logged, and whatever is left is dropped when capture stops.
#pragma once

#include <atomic>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <mutex>
#include <thread>
#include <vector>

namespace versefloo {

/// A fixed-size queue of mono samples for exactly one writer thread and one reader thread. Neither side
/// locks, waits or allocates. A block that does not fit is dropped whole, never cut short.
class SampleRing {
public:
	explicit SampleRing(size_t capacity);
	/// Writer only. False, and nothing is written, when there is not room for all `count` samples.
	bool write(const float *samples, size_t count);
	/// Writer only. Room for at least this many samples; it can only grow until the next write.
	size_t free_space() const;
	/// Reader only. Copies up to `max` samples into `out` and returns how many.
	size_t read(float *out, size_t max);
	/// Reader only. Throws away everything written so far.
	void discard();
	size_t capacity() const { return buffer_.size() - 1; }

private:
	std::vector<float> buffer_;
	std::atomic<size_t> head_{0}; ///< The next slot to write; only the writer changes it.
	std::atomic<size_t> tail_{0}; ///< The next slot to read; only the reader changes it.
};

/// Converts mono audio from one sample rate to another with a windowed-sinc filter, which removes
/// everything above the new rate's limit so it does not fold back as noise. Feeding the audio in pieces
/// gives the same result as feeding it all at once.
class Resampler {
public:
	Resampler(uint32_t from_rate, uint32_t to_rate);
	/// Appends the converted samples to `out`.
	void process(const float *in, size_t count, std::vector<float> &out);
	/// Forgets earlier audio, for example when capture restarts.
	void reset();
	uint32_t from_rate() const { return from_; }

private:
	float kernel(double x) const;

	uint32_t from_;
	uint32_t to_;
	double step_;   ///< Input samples per output sample.
	int half_ = 0;  ///< Filter half-width, in input samples.
	double scale_ = 1.0; ///< Turns input-sample distance into table position.
	std::vector<float> table_;
	std::vector<float> history_;
	double position_ = 0.0; ///< Where the next output sample falls, in `history_`.
};

/// Mono 16 kHz frames of 100 ms leave through `sink`, on the pipeline's own worker. The sink returns
/// false when it drops a frame, which is counted.
class AudioPipeline {
public:
	using Sink = std::function<bool(std::vector<uint8_t>)>;

	struct Stats {
		uint64_t blocks_dropped = 0; ///< Blocks from OBS that did not fit because the worker fell behind.
		uint64_t frames_sent = 0;
		uint64_t frames_refused = 0; ///< Frames the sink did not accept.
	};

	/// `buffer_seconds` of audio can wait for the worker; more than that is dropped, never delayed.
	explicit AudioPipeline(Sink sink, double buffer_seconds = 2.0);
	/// Stops and joins the worker. Call stop() first, after OBS no longer calls push().
	~AudioPipeline();
	AudioPipeline(const AudioPipeline &) = delete;
	AudioPipeline &operator=(const AudioPipeline &) = delete;

	/// Starts accepting audio at `sample_rate`, after stopping any earlier capture. Call it before OBS
	/// starts calling push().
	void start(uint32_t sample_rate);
	/// Stops accepting audio and drops everything not yet sent, including a partly filled frame. Call it
	/// after OBS has stopped calling push(). When it returns, no frame from before it will be sent.
	void stop();

	/// OBS's audio thread only, one writer at a time. `planes` holds one float array per channel, each
	/// `frames` long. Muted audio is sent as silence. Never blocks, waits, locks or allocates.
	void push(const float *const *planes, size_t channels, size_t frames, bool muted);

	Stats stats() const;
	bool running() const { return accepting_.load(std::memory_order_acquire); }

private:
	void work();

	Sink sink_;
	std::atomic<bool> accepting_{false};
	std::atomic<uint64_t> dropped_{0};
	std::atomic<uint64_t> sent_{0};
	std::atomic<uint64_t> refused_{0};
	/// Rises on every start and stop, so the worker drops older audio.
	std::atomic<uint64_t> generation_{0};
	SampleRing ring_;

	std::mutex mutex_; ///< Guards quit_, rate_ and acknowledged_.
	std::condition_variable wake_;    ///< Wakes the worker.
	std::condition_variable settled_; ///< Tells stop() the worker has caught up.
	bool quit_ = false;
	uint32_t rate_ = 0;
	uint64_t acknowledged_ = 0; ///< The last generation the worker has acted on.
	std::thread worker_;
};

} // namespace versefloo
