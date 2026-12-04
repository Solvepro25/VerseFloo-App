// SPDX-License-Identifier: GPL-2.0-or-later
#include "sources/source_view.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <condition_variable>
#include <cstdint>
#include <deque>
#include <exception>
#include <mutex>
#include <thread>
#include <utility>

namespace versefloo {

namespace {
/// sRGB to linear light and back. The second table's steps are finer than one sRGB level.
struct Tables {
	std::array<float, 256> to_linear{};
	std::array<uint8_t, 4096> to_srgb{};

	Tables()
	{
		for (size_t i = 0; i < to_linear.size(); i++) {
			const double v = double(i) / 255;
			to_linear[i] = float(v <= 0.04045 ? v / 12.92 : std::pow((v + 0.055) / 1.055, 2.4));
		}
		for (size_t i = 0; i < to_srgb.size(); i++) {
			const double v = double(i) / double(to_srgb.size() - 1);
			to_srgb[i] = uint8_t(std::lround(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * std::pow(v, 1 / 2.4) - 0.055)));
		}
	}

	/// `value` is one colour channel, already multiplied by `alpha` the way Qt does it.
	int convert(int value, int alpha) const
	{
		const int color = std::min(255, (value * 255 + alpha / 2) / alpha);
		const float linear = to_linear[size_t(color)] * float(alpha) / 255;
		return to_srgb[size_t(std::lround(linear * float(to_srgb.size() - 1)))];
	}
};
} // namespace

QImage to_obs_pixels(const QImage &premultiplied)
{
	static const Tables tables;
	// QRgb is stored as blue, green, red and alpha bytes on every system OBS supports
	QImage out(premultiplied.size(), QImage::Format_ARGB32);
	if (premultiplied.isNull() || out.isNull() || premultiplied.format() != QImage::Format_ARGB32_Premultiplied)
		return {};
	for (int y = 0; y < out.height(); y++) {
		const auto *from = reinterpret_cast<const QRgb *>(premultiplied.constScanLine(y));
		auto *to = reinterpret_cast<QRgb *>(out.scanLine(y));
		for (int x = 0; x < out.width(); x++) {
			const QRgb p = from[x];
			const int a = qAlpha(p);
			if (a == 0)
				to[x] = 0;
			else if (a == 255)
				to[x] = p;
			else
				to[x] = qRgba(tables.convert(qRed(p), a), tables.convert(qGreen(p), a), tables.convert(qBlue(p), a), a);
		}
	}
	return out;
}

/* ───── the drawing thread ───── */

struct RenderQueue::Impl {
	std::mutex mutex;
	std::condition_variable changed;
	std::deque<std::weak_ptr<SourceView::Shared>> waiting;
	bool stopping = false;
	std::thread thread;

	void post(std::weak_ptr<SourceView::Shared> source)
	{
		{
			std::lock_guard lock(mutex);
			waiting.push_back(std::move(source));
		}
		changed.notify_one();
	}

	void run();
};

struct SourceView::Shared {
	const SourceKind kind;
	const std::weak_ptr<RenderQueue::Impl> queue;

	/* held only for moments, and never while drawing */
	std::mutex mutex;
	SourceOptions options;
	SnapshotPtr snapshot;
	std::string appearance_json; ///< What `appearance` was read from.
	StyleSettings appearance;
	ItemKind last_kind = ItemKind::Scripture; ///< Chooses the fade when the screen is cleared.
	RenderRequest wanted;
	bool asked = false;   ///< `wanted` has been set.
	bool offline = false; ///< The last change was made while not connected.
	int fade_ms = 0;
	uint64_t generation = 0; ///< Changes with every request, so older pictures are dropped.
	bool queued = false;

	/* held only to move one picture, so the graphics thread can always try again on the next frame */
	std::mutex ready_mutex;
	std::optional<Frame> ready;

	Shared(SourceKind k, std::weak_ptr<RenderQueue::Impl> q) : kind(k), queue(std::move(q)) {}

	void deliver(Frame frame)
	{
		std::optional<Frame> next(std::move(frame));
		std::lock_guard lock(ready_mutex);
		ready.swap(next);
		// `lock` is released first, then `next` frees the older picture, which can take time
	}

	/// Call with `mutex` locked. True if this source must be queued for drawing.
	[[nodiscard]] bool update(bool force)
	{
		const SessionSnapshot empty;
		const SessionSnapshot &s = snapshot ? *snapshot : empty;
		const bool now_offline = options.follow && snapshot && s.link != Link::Connected;
		// parsed only when it changes
		const std::string &json = s.state ? s.state->appearance_json : appearance_json;
		if (json != appearance_json) {
			appearance_json = json;
			appearance = parse_appearance(appearance_json);
		}
		if (s.item.kind != ItemKind::Cleared)
			last_kind = s.item.kind;
		Style style = resolve_style(options.style, appearance, last_kind);
		const int fade = now_offline ? 0 : std::exchange(style.transition_ms, 0); // so a new fade length alone draws nothing

		RenderRequest next; // stays the same for every reason there is nothing to show
		if (now_offline)
			next.text.body = options.offline_message;
		else if (options.follow)
			next.text = source_text(kind, s.item, style);
		if (!next.text.empty()) {
			style.transition_ms = 0;
			next.style = std::move(style);
			next.width = options.width;
			next.height = options.height;
			next.fit = options.fit;
		}

		// going offline must also cut short a fade that is still showing old content
		const bool went_offline = now_offline && !offline;
		offline = now_offline;
		if (asked && next == wanted && !went_offline && !force)
			return false;
		asked = true;
		wanted = std::move(next);
		fade_ms = fade;
		generation++;
		if (wanted.text.empty()) {
			deliver({{}, fade_ms}); // straight away, without waiting for the drawing thread
			return false;
		}
		if (went_offline)
			deliver({{}, 0}); // hide the old content now; the message follows
		return !std::exchange(queued, true);
	}

	void draw()
	{
		RenderRequest request;
		uint64_t started = 0;
		{
			std::lock_guard lock(mutex);
			queued = false;
			if (wanted.text.empty())
				return;
			request = wanted;
			started = generation;
		}
		QImage image = to_obs_pixels(render(request));
		std::lock_guard lock(mutex);
		if (generation == started)
			deliver({std::move(image), fade_ms});
	}
};

void RenderQueue::Impl::run()
{
	std::unique_lock lock(mutex);
	while (true) {
		changed.wait(lock, [this] { return stopping || !waiting.empty(); });
		if (stopping)
			return;
		const auto source = waiting.front().lock();
		waiting.pop_front();
		lock.unlock();
		try {
			if (source)
				source->draw();
		} catch (const std::exception &) {
			// an exception must not end OBS, for example when memory runs out
		}
		lock.lock();
	}
}

RenderQueue::RenderQueue() : impl_(std::make_shared<Impl>())
{
	impl_->thread = std::thread([impl = impl_.get()] { impl->run(); });
}

RenderQueue::~RenderQueue()
{
	{
		std::lock_guard lock(impl_->mutex);
		impl_->stopping = true;
	}
	impl_->changed.notify_all();
	impl_->thread.join();
}

/* ───── one source ───── */

SourceView::SourceView(SourceKind kind, RenderQueue &queue) : shared_(std::make_shared<Shared>(kind, queue.impl_)) {}
SourceView::~SourceView() = default;

namespace {
/// Changes a source, then queues it for drawing if needed.
template<typename S, typename Change> void change(const std::shared_ptr<S> &shared, bool force, Change apply)
{
	{
		std::lock_guard lock(shared->mutex);
		apply(*shared);
		if (!shared->update(force))
			return;
	}
	if (const auto queue = shared->queue.lock())
		queue->post(shared);
}
} // namespace

void SourceView::set_options(const SourceOptions &options)
{
	change(shared_, false, [&options](Shared &s) { s.options = options; });
}

void SourceView::set_snapshot(const SnapshotPtr &snapshot)
{
	change(shared_, false, [&snapshot](Shared &s) { s.snapshot = snapshot; });
}

void SourceView::refresh()
{
	change(shared_, true, [](Shared &) {});
}

std::optional<Frame> SourceView::take_frame()
{
	std::unique_lock lock(shared_->ready_mutex, std::try_to_lock);
	if (!lock)
		return std::nullopt;
	return std::exchange(shared_->ready, std::nullopt);
}

} // namespace versefloo
