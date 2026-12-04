// SPDX-License-Identifier: GPL-2.0-or-later
// Draws a source's text into an image. It needs Qt but not OBS.
#pragma once

#include <QImage>
#include <QString>

#include "presentation/style.hpp"

namespace versefloo {

/// Larger sources are not drawn, so a wrong size cannot use up the computer's memory.
constexpr int kMaxSourceSize = 8192;

struct RenderRequest {
	SourceText text;
	Style style;
	int width = 1920;
	int height = 1080;
	bool fit = true; ///< Shrink the text if it does not fit.
	bool operator==(const RenderRequest &) const = default;
};

/// Loads the fonts included with the plugin. Call it once, on Qt's main thread. False if any is missing.
bool load_fonts(const QString &folder);

/// Draws one request as premultiplied ARGB, on any thread but the graphics thread, because layout takes
/// time. The image is null when there is nothing to show or the size is not usable. All text is drawn as
/// plain text.
QImage render(const RenderRequest &request);

} // namespace versefloo
