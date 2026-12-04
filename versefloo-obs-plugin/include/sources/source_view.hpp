// SPDX-License-Identifier: GPL-2.0-or-later
// What one source shows, from its settings and the latest session snapshot. It needs Qt but not OBS.
#pragma once

#include <memory>
#include <optional>
#include <string>

#include <QImage>

#include "presentation/style.hpp"
#include "session/session_manager.hpp"
#include "sources/renderer.hpp"

namespace versefloo {

/// A source's own settings. They are saved in OBS's scene files, so they must never include a token,
/// account details or content.
struct SourceOptions {
	StyleSettings style;
	int width = 1920;
	int height = 1080;
	bool fit = true;
	bool follow = true;          ///< False pauses the source: it shows nothing.
	std::string offline_message; ///< Shown whenever VerseFloo is not connected. Empty shows nothing.
	bool operator==(const SourceOptions &) const = default;
};

/// Draws for every source, one request at a time, on its own thread.
class RenderQueue {
public:
	RenderQueue();
	/// Waits for the request being drawn, and drops the others.
	~RenderQueue();
	RenderQueue(const RenderQueue &) = delete;
	RenderQueue &operator=(const RenderQueue &) = delete;

private:
	friend class SourceView;
	struct Impl;
	std::shared_ptr<Impl> impl_; ///< Shared, because a source may outlive the queue.
};

/// A picture ready for OBS.
struct Frame {
	QImage image; ///< From to_obs_pixels(). Null shows nothing.
	int fade_ms = 0;
};

/// Converts a picture to the format OBS blends correctly: 8-bit BGRA, with each colour multiplied by its
/// alpha in linear light and then stored as sRGB.
QImage to_obs_pixels(const QImage &premultiplied);

/// Thread-safe, and nothing here waits for drawing to finish. Each change draws only the newest request,
/// so quick changes never show old content. It may outlive its RenderQueue.
class SourceView {
public:
	SourceView(SourceKind kind, RenderQueue &queue);
	~SourceView();
	SourceView(const SourceView &) = delete;
	SourceView &operator=(const SourceView &) = delete;

	void set_options(const SourceOptions &options);
	void set_snapshot(const SnapshotPtr &snapshot);
	/// Draws again even if nothing has changed.
	void refresh();

	/// The newest picture, if there is one since the last call. For the graphics thread: it never waits,
	/// so if another thread is busy, the picture comes with the next frame.
	std::optional<Frame> take_frame();

	/// Internal.
	struct Shared;

private:
	std::shared_ptr<Shared> shared_;
};

} // namespace versefloo
