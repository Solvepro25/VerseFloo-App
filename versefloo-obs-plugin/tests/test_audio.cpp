// SPDX-License-Identifier: GPL-2.0-or-later
// Audio from OBS: the queue its audio thread writes to, conversion to 16 kHz, and the worker that frames it.
#include <catch2/catch_approx.hpp>
#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <functional>
#include <mutex>
#include <numbers>
#include <thread>
#include <vector>

#include "session/audio_capture.hpp"
#include "session/audio_framer.hpp"

using namespace versefloo;
using namespace std::chrono_literals;

namespace {

std::vector<float> tone(double hz, uint32_t rate, size_t count, float level = 0.5f, size_t offset = 0)
{
	std::vector<float> v(count);
	for (size_t i = 0; i < count; i++)
		v[i] = level * float(std::sin(2.0 * std::numbers::pi * hz * double(i + offset) / rate));
	return v;
}

/// Peak level of a steady tone, from its RMS, skipping the filter's start and end.
double level(const std::vector<float> &v)
{
	const size_t skip = v.size() / 10;
	double sum = 0;
	for (size_t i = skip; i < v.size() - skip; i++)
		sum += double(v[i]) * v[i];
	return std::sqrt(2.0 * sum / double(v.size() - 2 * skip));
}

/// Frequency from rising zero crossings, skipping the filter's start and end.
double frequency(const std::vector<float> &v, uint32_t rate)
{
	const size_t skip = v.size() / 10;
	size_t first = 0, last = 0, crossings = 0;
	for (size_t i = skip + 1; i < v.size() - skip; i++) {
		if (v[i - 1] < 0 && v[i] >= 0) {
			if (!crossings)
				first = i;
			last = i;
			crossings++;
		}
	}
	return crossings > 1 ? double(crossings - 1) * rate / double(last - first) : 0.0;
}

std::vector<float> resample(const std::vector<float> &in, uint32_t from, uint32_t to = 16000, size_t piece = 0)
{
	Resampler r(from, to);
	std::vector<float> out;
	if (!piece)
		piece = in.size();
	for (size_t i = 0; i < in.size(); i += piece)
		r.process(in.data() + i, std::min(piece, in.size() - i), out);
	return out;
}

/// Collects frames from a pipeline's worker.
struct Frames {
	std::mutex mutex;
	std::vector<std::vector<uint8_t>> list;
	std::atomic<bool> accept{true};

	AudioPipeline::Sink sink()
	{
		return [this](std::vector<uint8_t> f) {
			if (!accept)
				return false;
			std::lock_guard lock(mutex);
			list.push_back(std::move(f));
			return true;
		};
	}
	std::vector<size_t> sizes()
	{
		std::lock_guard lock(mutex);
		std::vector<size_t> v;
		for (const auto &f : list)
			v.push_back(f.size());
		return v;
	}
	size_t count()
	{
		std::lock_guard lock(mutex);
		return list.size();
	}
	std::vector<float> samples()
	{
		std::lock_guard lock(mutex);
		std::vector<float> v;
		for (const auto &f : list)
			for (size_t i = 0; i + 1 < f.size(); i += 2)
				v.push_back(float(int16_t(uint16_t(f[i] | (f[i + 1] << 8)))) / 32768.0f);
		return v;
	}
};

bool wait_for(const std::function<bool()> &done, std::chrono::milliseconds limit = 3000ms)
{
	const auto end = std::chrono::steady_clock::now() + limit;
	while (std::chrono::steady_clock::now() < end) {
		if (done())
			return true;
		std::this_thread::sleep_for(5ms);
	}
	return done();
}

/// Pushes interleaved-by-plane stereo, the way OBS hands it over, in blocks of `block` frames.
void push_stereo(AudioPipeline &p, const std::vector<float> &left, const std::vector<float> &right, size_t block, bool muted = false)
{
	for (size_t i = 0; i < left.size(); i += block) {
		const float *planes[2] = {left.data() + i, right.data() + i};
		p.push(planes, 2, std::min(block, left.size() - i), muted);
	}
}

} // namespace

TEST_CASE("the audio queue keeps order and drops a block whole when it is full", "[audio]")
{
	SampleRing ring(10);
	CHECK(ring.capacity() == 10);
	const float a[6] = {1, 2, 3, 4, 5, 6};
	REQUIRE(ring.write(a, 6));
	CHECK(ring.free_space() == 4);
	CHECK_FALSE(ring.write(a, 5)); // does not fit: nothing written
	CHECK(ring.free_space() == 4);
	float out[10] = {};
	REQUIRE(ring.read(out, 4) == 4);
	CHECK((out[0] == 1 && out[3] == 4));
	REQUIRE(ring.write(a, 6)); // wraps around the end
	REQUIRE(ring.read(out, 10) == 8);
	const float want[8] = {5, 6, 1, 2, 3, 4, 5, 6};
	for (int i = 0; i < 8; i++)
		CHECK(out[i] == want[i]);
	REQUIRE(ring.write(a, 3));
	ring.discard();
	CHECK(ring.read(out, 10) == 0);
	CHECK(ring.free_space() == 10);
}

TEST_CASE("the audio queue loses only whole blocks and never mixes them up across threads", "[audio][stress]")
{
	SampleRing ring(1000);
	constexpr int kBlocks = 20000;
	constexpr int kSize = 37;
	std::atomic<bool> done{false};
	int written = 0;
	std::thread writer([&] {
		std::vector<float> block(kSize);
		for (int b = 0; b < kBlocks; b++) {
			for (int i = 0; i < kSize; i++)
				block[size_t(i)] = float(b * kSize + i);
			written += ring.write(block.data(), block.size()) ? 1 : 0;
		}
		done = true;
	});
	std::vector<float> got;
	float buffer[64];
	const auto drain = [&] {
		size_t n;
		while ((n = ring.read(buffer, 64)) > 0)
			got.insert(got.end(), buffer, buffer + n);
	};
	while (!done)
		drain();
	writer.join();
	drain(); // whatever arrived after the last look
	REQUIRE(got.size() == size_t(written) * kSize);
	bool whole = true;
	for (size_t i = 0; i < got.size(); i += kSize) {
		const int start = int(got[i]);
		whole = whole && start % kSize == 0 && (i == 0 || got[i] > got[i - 1]);
		for (int k = 1; k < kSize; k++)
			whole = whole && int(got[i + size_t(k)]) == start + k;
	}
	CHECK(whole);
}

TEST_CASE("48 kHz becomes 16 kHz at the right speed and level", "[audio]")
{
	const auto out = resample(tone(1000, 48000, 48000), 48000);
	CHECK(std::abs(long(out.size()) - 16000) <= 60); // the filter holds back a few milliseconds
	CHECK(frequency(out, 16000) == Catch::Approx(1000).epsilon(0.002));
	CHECK(level(out) == Catch::Approx(0.5).epsilon(0.01));
}

TEST_CASE("44.1 kHz becomes 16 kHz at the right speed and level", "[audio]")
{
	const auto out = resample(tone(440, 44100, 44100 * 2), 44100);
	CHECK(std::abs(long(out.size()) - 32000) <= 60);
	CHECK(frequency(out, 16000) == Catch::Approx(440).epsilon(0.002));
	CHECK(level(out) == Catch::Approx(0.5).epsilon(0.01));
	const auto speech = resample(tone(3000, 44100, 44100), 44100);
	CHECK(level(speech) == Catch::Approx(0.5).epsilon(0.02)); // the top of normal speech passes
}

TEST_CASE("sounds too high for 16 kHz are removed instead of folding back as noise", "[audio]")
{
	for (const uint32_t rate : {48000u, 44100u}) {
		for (const double hz : {9000.0, 11000.0, 15000.0}) {
			const auto out = resample(tone(hz, rate, rate), rate);
			INFO(rate << " Hz input, " << hz << " Hz tone");
			CHECK(level(out) < 0.005); // at least 40 dB quieter
		}
	}
}

TEST_CASE("feeding audio in pieces gives exactly the same result", "[audio]")
{
	const auto in = tone(523.25, 48000, 48000);
	const auto whole = resample(in, 48000);
	for (const size_t piece : {size_t(1), size_t(7), size_t(480), size_t(1024)}) {
		INFO("pieces of " << piece);
		const auto parts = resample(in, 48000, 16000, piece);
		REQUIRE(parts.size() == whole.size());
		double worst = 0;
		for (size_t i = 0; i < whole.size(); i++)
			worst = std::max(worst, double(std::abs(parts[i] - whole[i])));
		CHECK(worst < 1e-6);
	}
}

TEST_CASE("steady levels and the same rate pass through unchanged", "[audio]")
{
	const auto dc = resample(std::vector<float>(4800, 0.25f), 48000);
	for (size_t i = 100; i < dc.size(); i++)
		REQUIRE(dc[i] == Catch::Approx(0.25f).margin(1e-4));
	const auto same = resample(tone(100, 16000, 1000), 16000);
	CHECK(same == tone(100, 16000, 1000));
	Resampler r(48000, 16000);
	std::vector<float> out;
	const auto a = tone(1000, 48000, 960);
	r.process(a.data(), a.size(), out);
	const auto first = out;
	r.reset();
	out.clear();
	r.process(a.data(), a.size(), out);
	CHECK(out == first); // reset forgets everything before it
}

TEST_CASE("OBS stereo becomes exact 100 ms mono 16 kHz frames", "[audio]")
{
	Frames frames;
	AudioPipeline pipeline(frames.sink());
	pipeline.start(48000);
	const auto left = tone(1000, 48000, 48000 * 12 / 10);
	push_stereo(pipeline, left, left, 480);
	REQUIRE(wait_for([&] { return frames.count() >= 11; }));
	std::this_thread::sleep_for(50ms);
	CHECK(frames.count() == 11); // 1.2 s, less the filter's few milliseconds, makes 11 full frames
	for (const size_t size : frames.sizes())
		CHECK(size == kFrameBytes);
	const auto mono = frames.samples();
	CHECK(frequency(mono, 16000) == Catch::Approx(1000).epsilon(0.003));
	CHECK(level(mono) == Catch::Approx(0.5).epsilon(0.02));
	CHECK(pipeline.stats().frames_sent == 11);
	CHECK(pipeline.stats().blocks_dropped == 0);
	pipeline.stop();
}

TEST_CASE("channels are averaged, and muted audio is sent as silence", "[audio]")
{
	Frames frames;
	AudioPipeline pipeline(frames.sink());
	pipeline.start(48000);
	auto left = tone(700, 48000, 9600);
	auto right = left;
	for (float &v : right)
		v = -v; // opposite channels cancel out
	push_stereo(pipeline, left, right, 1024);
	push_stereo(pipeline, left, left, 1024, true);
	REQUIRE(wait_for([&] { return frames.count() >= 3; }));
	for (const float v : frames.samples())
		REQUIRE(v == 0.0f);
	pipeline.stop();
}

TEST_CASE("stopping drops everything not yet sent, and nothing is accepted while stopped", "[audio]")
{
	Frames frames;
	AudioPipeline pipeline(frames.sink());
	const auto long_block = tone(440, 48000, 3840); // 80 ms
	const auto short_block = tone(440, 48000, 2400); // 50 ms
	push_stereo(pipeline, long_block, long_block, 480); // not started
	pipeline.start(48000);
	push_stereo(pipeline, long_block, long_block, 480);
	std::this_thread::sleep_for(80ms); // converted, waiting in a part-filled frame
	pipeline.stop(); // the part-filled frame must go
	push_stereo(pipeline, long_block, long_block, 480); // stopped
	pipeline.start(48000);
	push_stereo(pipeline, short_block, short_block, 480);
	std::this_thread::sleep_for(150ms);
	CHECK(frames.count() == 0); // 80 + 50 ms would have made a frame if anything had been kept
	push_stereo(pipeline, long_block, long_block, 480); // 50 + 80 ms now
	REQUIRE(wait_for([&] { return frames.count() == 1; }));
	std::this_thread::sleep_for(50ms);
	CHECK(frames.count() == 1);
	pipeline.stop();
}

TEST_CASE("when the network falls behind, OBS's audio thread never waits and old audio is dropped", "[audio]")
{
	std::atomic<bool> release{false};
	std::atomic<int> calls{0};
	AudioPipeline pipeline(
		[&](std::vector<uint8_t>) {
			calls++;
			while (!release)
				std::this_thread::sleep_for(1ms);
			return false;
		},
		0.5);
	pipeline.start(48000);
	const auto block = tone(440, 48000, 480);
	const float *planes[1] = {block.data()};
	REQUIRE(wait_for([&] {
		pipeline.push(planes, 1, 480, false);
		return calls.load() > 0;
	}));
	// the worker is stuck sending; five seconds of audio arrive
	const auto started = std::chrono::steady_clock::now();
	for (int i = 0; i < 500; i++)
		pipeline.push(planes, 1, 480, false);
	const auto took = std::chrono::steady_clock::now() - started;
	CHECK(took < 100ms);
	CHECK(pipeline.stats().blocks_dropped >= 400); // half a second fits
	release = true;
	pipeline.stop();
	CHECK(pipeline.stats().frames_refused >= 1);
}

TEST_CASE("audio still queued when listening stops is never sent later", "[audio]")
{
	std::atomic<bool> stuck{false}, release{false};
	std::atomic<int> sent{0};
	AudioPipeline pipeline([&](std::vector<uint8_t>) {
		stuck = true;
		while (!release)
			std::this_thread::sleep_for(1ms);
		sent++;
		return true;
	});
	pipeline.start(48000);
	const auto first = tone(440, 48000, 7200); // 150 ms: enough for the first frame
	const float *planes[1] = {first.data()};
	pipeline.push(planes, 1, first.size(), false);
	REQUIRE(wait_for([&] { return stuck.load(); }));
	const auto queued = tone(440, 48000, 14400); // 300 ms that the worker has not read yet
	const float *more[1] = {queued.data()};
	pipeline.push(more, 1, queued.size(), false);
	std::thread releaser([&] {
		std::this_thread::sleep_for(50ms);
		release = true;
	});
	pipeline.stop();
	releaser.join();
	const int at_stop = sent;
	pipeline.start(48000);
	std::this_thread::sleep_for(200ms);
	CHECK(sent == at_stop);
	pipeline.stop();
}

TEST_CASE("a block that does not fit is dropped whole, and the ones before it are all sent", "[audio]")
{
	std::atomic<bool> stuck{false}, release{false};
	std::atomic<int> sent{0};
	AudioPipeline pipeline(
		[&](std::vector<uint8_t>) {
			stuck = true;
			while (!release)
				std::this_thread::sleep_for(1ms);
			sent++;
			return true;
		},
		0.5); // room for 24,000 samples
	pipeline.start(48000);
	// 150 ms: the worker reads all of it, then waits inside the first frame, so the queue is empty
	const auto first = tone(440, 48000, 7200);
	const float *planes[1] = {first.data()};
	pipeline.push(planes, 1, first.size(), false);
	REQUIRE(wait_for([&] { return stuck.load(); }));
	const auto block = tone(440, 48000, 7000);
	const float *next[1] = {block.data()};
	for (int i = 0; i < 4; i++)
		pipeline.push(next, 1, block.size(), false); // three fit; the fourth does not
	CHECK(pipeline.stats().blocks_dropped == 1);
	release = true;
	// 7,200 + 21,000 samples at 48 kHz make 9,382 at 16 kHz: five whole frames
	REQUIRE(wait_for([&] { return sent.load() >= 5; }));
	std::this_thread::sleep_for(100ms);
	CHECK(sent == 5);
	pipeline.stop();
}

TEST_CASE("the pipeline can restart at another rate and be destroyed while running", "[audio]")
{
	Frames frames;
	{
		AudioPipeline pipeline(frames.sink());
		pipeline.start(44100);
		const auto a = tone(440, 44100, 44100 / 5);
		const float *planes[1] = {a.data()};
		pipeline.push(planes, 1, a.size(), false);
		REQUIRE(wait_for([&] { return frames.count() >= 1; }));
		pipeline.stop();
		pipeline.start(48000);
		const auto b = tone(440, 48000, 48000 / 2);
		const float *more[1] = {b.data()};
		pipeline.push(more, 1, b.size(), false);
		REQUIRE(wait_for([&] { return frames.count() >= 5; }));
		CHECK(frequency(frames.samples(), 16000) == Catch::Approx(440).epsilon(0.01));
		pipeline.push(more, 1, b.size(), false); // still converting when it is destroyed
	}
	SUCCEED("destroyed cleanly");
}
