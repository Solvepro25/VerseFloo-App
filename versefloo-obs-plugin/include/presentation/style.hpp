// SPDX-License-Identifier: GPL-2.0-or-later
// How a source's text looks. Each setting comes from the first place that has it: the source's own
// properties, then the church's shared appearance, then VerseFloo's defaults.
#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

#include "presentation/state.hpp"

namespace versefloo {

enum class Theme { Classic, Light, HighContrast };
enum class Align { Left, Center, Right };

struct Color {
	uint8_t r = 0, g = 0, b = 0;
	bool operator==(const Color &) const = default;
};

/// "#RRGGBB" in either case, or nothing.
std::optional<Color> parse_color(std::string_view text);

/// Settings from one place. Anything missing was not set there.
struct StyleSettings {
	std::optional<Theme> theme; ///< For scripture.
	std::optional<Theme> lyrics_theme;
	std::optional<std::string> font;
	std::optional<int> font_size;
	std::optional<Align> align;
	std::optional<Color> text_color;
	std::optional<Color> background_color;
	std::optional<double> background_opacity;
	std::optional<double> line_spacing;
	std::optional<int> margin;
	std::optional<bool> fade;
	std::optional<int> transition_ms;
	std::optional<bool> show_reference;
	std::optional<bool> show_translation;
	std::optional<bool> show_attribution;
	std::optional<bool> show_title;
	std::optional<bool> show_credits;
	bool operator==(const StyleSettings &) const = default;
};

/// Reads the shared appearance (AppearanceSettings in the API). A setting that is invalid or outside
/// the API's limits is ignored, and the others are still used.
StyleSettings parse_appearance(std::string_view json);

/// The final look, with every setting filled in.
struct Style {
	std::string font; ///< Empty means the font included with the plugin.
	int font_size = 64;
	Align align = Align::Center;
	Color text_color{255, 255, 255};
	Color background_color;
	double background_opacity = 0; ///< Transparent by default.
	double line_spacing = 1.4;
	int margin = 60;
	int transition_ms = 300; ///< 0 means no fade.
	bool show_reference = true;
	bool show_translation = true;
	bool show_attribution = true; ///< Bible licences can require the copyright notice.
	bool show_title = true;
	bool show_credits = true; ///< The API sends credits only when the song's licence requires them.
	bool operator==(const Style &) const = default;
};

/// `kind` chooses between the scripture and lyrics themes. A background colour or theme in the source's
/// own properties replaces both from the shared appearance.
Style resolve_style(const StyleSettings &source, const StyleSettings &shared, ItemKind kind);

/// What a source draws, ready for layout. Every part can be empty.
struct SourceText {
	std::string heading; ///< Above the text, such as "Amazing Grace · Verse 1".
	std::string body;
	std::string reference; ///< Below the text, such as "John 3:16 · KJV".
	std::string notice;    ///< Copyright or credits, in small text.
	bool empty() const { return body.empty(); }
	bool operator==(const SourceText &) const = default;
};

enum class SourceKind { Scripture, Lyrics, Presentation };

/// The text a source shows for an item. Nothing if it is the wrong kind of item, or the screen is clear.
SourceText source_text(SourceKind source, const Item &item, const Style &style);

} // namespace versefloo
