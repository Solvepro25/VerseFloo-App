// SPDX-License-Identifier: GPL-2.0-or-later
#include "session/audio_capture.hpp"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <memory>
#include <numbers>
#include <utility>

#include "session/audio_framer.hpp"

namespace versefloo {

/* ───── SampleRing ───── */

SampleRing::SampleRing(size_t capacity) : buffer_(std::max<size_t>(capacity, 1) + 1) {}

size_t SampleRing::free_space() const
{
	const size_t head = head_.load(std::memory_order_relaxed);
	const size_t tail = tail_.load(std::memory_order_acquire);
	const size_t used = head >= tail ? head - tail : buffer_.size() - tail + head;
	return capacity() - used;
}

bool SampleRing::write(const float *samples, size_t count)
{
	if (count > free_space())
		return false;
	size_t head = head_.load(std::memory_order_relaxed);
	const size_t first = std::min(count, buffer_.size() - head);
	std::copy_n(samples, first, buffer_.data() + head);
	std::copy_n(samples + first, count - first, buffer_.data());
	head = (head + count) % buffer_.size();
	head_.store(head, std::memory_order_release);
	return true;
}

size_t SampleRing::read(float *out, size_t max)
{
	const size_t head = head_.load(std::memory_order_acquire);
	size_t tail = tail_.load(std::memory_order_relaxed);
	const size_t available = head >= tail ? head - tail : buffer_.size() - tail + head;
	const size_t count = std::min(max, available);
	const size_t first = std::min(count, buffer_.size() - tail);
	std::copy_n(buffer_.data() + tail, first, out);
	std::copy_n(buffer_.data(), count - first, out + first);
	tail = (tail + count) % buffer_.size();
	tail_.store(tail, std::memory_order_release);
	return count;
}

void SampleRing::discard()
{
	tail_.store(head_.load(std::memory_order_acquire), std::memory_order_release);
}

/* ───── Resampler ───── */

namespace {
constexpr int kZeroCrossings = 16; ///< Per side of the filter; more is sharper and slower.
constexpr int kTableSteps = 64;    ///< Table entries per input sample.

double sinc(double x)
{
	if (std::abs(x) < 1e-9)
		return 1.0;
	return std::sin(std::numbers::pi * x) / (std::numbers::pi * x);
}
} // namespace

Resampler::Resampler(uint32_t from_rate, uint32_t to_rate)
	: from_(std::max<uint32_t>(from_rate, 1)),
	  to_(std::max<uint32_t>(to_rate, 1)),
	  step_(double(from_) / double(to_))
{
	if (from_ == to_)
		return;
	// keep 90% of the lower rate's range, so the filter can roll off before the limit
	const double cutoff = 0.45 * double(std::min(from_, to_)) / double(from_); // cycles per input sample
	half_ = int(std::ceil(kZeroCrossings / (2.0 * cutoff)));
	table_.resize(size_t(half_) * kTableSteps + 2);
	for (size_t i = 0; i < table_.size(); i++) {
		const double d = double(i) / kTableSteps;
		const double r = std::min(d / half_, 1.0);
		const double blackman = 0.42 + 0.5 * std::cos(std::numbers::pi * r) + 0.08 * std::cos(2.0 * std::numbers::pi * r);
		table_[i] = float(2.0 * cutoff * sinc(2.0 * cutoff * d) * blackman);
	}
	reset();
}

void Resampler::reset()
{
	history_.assign(size_t(half_), 0.0f);
	position_ = half_;
}

float Resampler::kernel(double x) const
{
	const double p = std::abs(x) * kTableSteps;
	const size_t i = size_t(p);
	if (i + 1 >= table_.size())
		return 0.0f;
	const float f = float(p - double(i));
	return table_[i] * (1.0f - f) + table_[i + 1] * f;
}

void Resampler::process(const float *in, size_t count, std::vector<float> &out)
{
	if (from_ == to_) {
		out.insert(out.end(), in, in + count);
		return;
	}
	history_.insert(history_.end(), in, in + count);
	const long size = long(history_.size());
	for (;;) {
		const long centre = long(std::floor(position_));
		const long first = centre - half_ + 1;
		const long last = centre + half_;
		if (last >= size)
			break;
		double sum = 0.0;
		double weights = 0.0;
		for (long i = first; i <= last; i++) {
			const float w = kernel(position_ - double(i));
			sum += double(w) * double(history_[size_t(i)]);
			weights += w;
		}
		out.push_back(weights > 0.0 ? float(sum / weights) : 0.0f);
		position_ += step_;
	}
	// keep only what later output still needs
	const long drop = std::min<long>(long(std::floor(position_)) - half_ + 1, size);
	if (drop > 0) {
		history_.erase(history_.begin(), history_.begin() + drop);
		position_ -= double(drop);
	}
}

/* ───── AudioPipeline ───── */

namespace {
constexpr uint32_t kHighestRate = 48000; ///< OBS offers 44.1 and 48 kHz.
constexpr size_t kMixBlock = 256;        ///< Samples mixed at a time on OBS's audio thread.
constexpr size_t kReadBlock = 4800;      ///< Samples converted at a time on the worker.
constexpr auto kPoll = std::chrono::milliseconds(10);
} // namespace

AudioPipeline::AudioPipeline(Sink sink, double buffer_seconds)
	: sink_(std::move(sink)),
	  ring_(size_t(std::max(buffer_seconds, 0.1) * kHighestRate))
{
	worker_ = std::thread([this] { work(); });
}

AudioPipeline::~AudioPipeline()
{
	accepting_.store(false, std::memory_order_release);
	{
		std::lock_guard lock(mutex_);
		quit_ = true;
	}
	wake_.notify_all();
	settled_.notify_all();
	worker_.join();
}

void AudioPipeline::start(uint32_t sample_rate)
{
	stop(); // the queue is empty from here, so everything in it later belongs to this start
	if (!sample_rate)
		return;
	{
		std::lock_guard lock(mutex_);
		rate_ = sample_rate;
		generation_.fetch_add(1, std::memory_order_acq_rel);
	}
	accepting_.store(true, std::memory_order_release);
	wake_.notify_all();
}

void AudioPipeline::stop()
{
	accepting_.store(false, std::memory_order_release);
	std::unique_lock lock(mutex_);
	rate_ = 0;
	const uint64_t target = generation_.fetch_add(1, std::memory_order_acq_rel) + 1;
	wake_.notify_all();
	// the worker confirms between pieces, after emptying the queue, so nothing from before is sent later
	settled_.wait(lock, [&] { return quit_ || acknowledged_ >= target; });
}

void AudioPipeline::push(const float *const *planes, size_t channels, size_t frames, bool muted)
{
	if (!accepting_.load(std::memory_order_acquire) || !planes || channels == 0)
		return;
	if (frames > ring_.free_space()) {
		dropped_.fetch_add(1, std::memory_order_relaxed);
		return;
	}
	// there is room for the whole block, and the room can only grow, so each piece fits
	float mono[kMixBlock];
	const float scale = 1.0f / float(channels);
	for (size_t done = 0; done < frames;) {
		const size_t n = std::min(kMixBlock, frames - done);
		for (size_t i = 0; i < n; i++) {
			float sum = 0.0f;
			if (!muted) {
				for (size_t c = 0; c < channels; c++)
					sum += planes[c] ? planes[c][done + i] : 0.0f;
			}
			mono[i] = sum * scale;
		}
		ring_.write(mono, n);
		done += n;
	}
}

AudioPipeline::Stats AudioPipeline::stats() const
{
	return {dropped_.load(std::memory_order_relaxed), sent_.load(std::memory_order_relaxed),
		refused_.load(std::memory_order_relaxed)};
}

void AudioPipeline::work()
{
	std::vector<float> in(kReadBlock);
	std::vector<float> out;
	out.reserve(kReadBlock);
	std::unique_ptr<Resampler> resampler;
	uint64_t seen = ~uint64_t(0);
	AudioFramer framer([this](std::vector<uint8_t> frame) {
		if (sink_(std::move(frame)))
			sent_.fetch_add(1, std::memory_order_relaxed);
		else
			refused_.fetch_add(1, std::memory_order_relaxed);
	});
	const auto changed = [&] { return quit_ || generation_.load(std::memory_order_acquire) != seen; };

	for (;;) {
		{
			std::unique_lock lock(mutex_);
			if (quit_)
				return;
			if (generation_.load(std::memory_order_acquire) != seen) {
				seen = generation_.load(std::memory_order_acquire);
				framer.reset();
				if (rate_) {
					resampler = std::make_unique<Resampler>(rate_, kAudioSampleRate);
				} else {
					// stopped: drop everything; OBS no longer writes, so the queue stays empty
					ring_.discard();
					resampler.reset();
				}
				acknowledged_ = seen;
				settled_.notify_all();
			}
			if (!resampler) {
				wake_.wait(lock, changed);
				continue;
			}
			if (wake_.wait_for(lock, kPoll, changed))
				continue;
		}

		while (generation_.load(std::memory_order_acquire) == seen) {
			const size_t n = ring_.read(in.data(), in.size());
			if (n == 0)
				break;
			out.clear();
			resampler->process(in.data(), n, out);
			framer.push(out.data(), out.size());
		}
	}
}

} // namespace versefloo
