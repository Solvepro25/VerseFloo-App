// SPDX-License-Identifier: GPL-2.0-or-later
#include "presentation/style.hpp"

#include <algorithm>

#include <nlohmann/json.hpp>

namespace versefloo {

namespace {
using Json = nlohmann::json;

constexpr const char *kSeparator = " · "; // the same as the audience screen

const Json *find(const Json &o, const char *key)
{
	const auto it = o.find(key);
	return it == o.end() ? nullptr : &*it;
}

std::optional<std::string> text(const Json &o, const char *key)
{
	const Json *v = find(o, key);
	return v && v->is_string() ? std::optional(v->get<std::string>()) : std::nullopt;
}

std::optional<bool> boolean(const Json &o, const char *key)
{
	const Json *v = find(o, key);
	return v && v->is_boolean() ? std::optional(v->get<bool>()) : std::nullopt;
}

std::optional<int> integer(const Json &o, const char *key, int min, int max)
{
	const Json *v = find(o, key);
	if (!v || !v->is_number_integer())
		return std::nullopt;
	// compared as 64 bits: cutting a huge number to 32 bits first could bring it back within the limits
	const auto n = v->get<int64_t>();
	return n >= min && n <= max ? std::optional(int(n)) : std::nullopt;
}

std::optional<double> number(const Json &o, const char *key, double min, double max)
{
	const Json *v = find(o, key);
	if (!v || !v->is_number())
		return std::nullopt;
	const double n = v->get<double>();
	return n >= min && n <= max ? std::optional(n) : std::nullopt;
}

std::optional<Theme> theme(const Json &o, const char *key)
{
	const auto name = text(o, key);
	if (name == "classic")
		return Theme::Classic;
	if (name == "light")
		return Theme::Light;
	if (name == "high-contrast")
		return Theme::HighContrast;
	return std::nullopt;
}

std::optional<Align> align(const Json &o, const char *key)
{
	const auto name = text(o, key);
	if (name == "left")
		return Align::Left;
	if (name == "center")
		return Align::Center;
	if (name == "right")
		return Align::Right;
	return std::nullopt;
}

std::optional<std::string> font_name(const Json &o, const char *key)
{
	auto name = text(o, key);
	if (!name || name->empty())
		return std::nullopt;
	// the API's limit is in characters, and in UTF-8 every character has one byte that is not 10xxxxxx
	const auto characters = std::count_if(name->begin(), name->end(), [](char c) { return (static_cast<unsigned char>(c) & 0xC0) != 0x80; });
	return characters <= 80 ? name : std::nullopt;
}

/// The audience screen's background colours.
Color theme_background(Theme theme, ItemKind kind)
{
	const bool lyrics = kind == ItemKind::Lyrics;
	switch (theme) {
	case Theme::Light:
		return lyrics ? Color{0x2B, 0x4A, 0x7A} : Color{0x9B, 0x3A, 0x47};
	case Theme::HighContrast:
		return lyrics ? Color{0x0A, 0x17, 0x30} : Color{0x5A, 0x0F, 0x1A};
	case Theme::Classic:
		break;
	}
	return lyrics ? Color{0x14, 0x28, 0x4B} : Color{0x7A, 0x1F, 0x2B};
}

/// Joins two parts with the separator, or returns the one that is there.
std::string join(const std::string &a, const std::string &b)
{
	return a.empty() ? b : b.empty() ? a : a + kSeparator + b;
}
} // namespace

std::optional<Color> parse_color(std::string_view value)
{
	if (value.size() != 7 || value[0] != '#')
		return std::nullopt;
	uint8_t parts[3] = {};
	for (size_t i = 0; i < 6; i++) {
		const char c = value[i + 1];
		int digit = 0;
		if (c >= '0' && c <= '9')
			digit = c - '0';
		else if (c >= 'a' && c <= 'f')
			digit = c - 'a' + 10;
		else if (c >= 'A' && c <= 'F')
			digit = c - 'A' + 10;
		else
			return std::nullopt;
		parts[i / 2] = uint8_t(parts[i / 2] * 16 + digit);
	}
	return Color{parts[0], parts[1], parts[2]};
}

StyleSettings parse_appearance(std::string_view json)
{
	const Json o = Json::parse(json, nullptr, /* allow_exceptions */ false);
	if (!o.is_object())
		return {};
	const auto color = [&o](const char *key) {
		const auto value = text(o, key);
		return value ? parse_color(*value) : std::nullopt;
	};
	StyleSettings s;
	s.theme = theme(o, "theme");
	s.lyrics_theme = theme(o, "lyricsTheme");
	s.font = font_name(o, "fontFamily");
	s.font_size = integer(o, "fontSize", 12, 300);
	s.align = align(o, "align");
	s.text_color = color("textColor");
	s.background_color = color("backgroundColor");
	s.background_opacity = number(o, "backgroundOpacity", 0, 1);
	s.line_spacing = number(o, "lineSpacing", 0.8, 3);
	s.margin = integer(o, "margin", 0, 500);
	if (const auto transition = text(o, "transition"); transition == "fade" || transition == "none")
		s.fade = transition == "fade";
	s.transition_ms = integer(o, "transitionMs", 0, 3000);
	s.show_reference = boolean(o, "showReference");
	s.show_translation = boolean(o, "showTranslation");
	s.show_attribution = boolean(o, "showAttribution");
	s.show_title = boolean(o, "showTitle");
	s.show_credits = boolean(o, "showCredits");
	return s;
}

Style resolve_style(const StyleSettings &source, const StyleSettings &shared, ItemKind kind)
{
	Style s;
	// leaves the default when neither place has the setting
	const auto use = [](auto &out, const auto &first, const auto &second) {
		if (first)
			out = *first;
		else if (second)
			out = *second;
	};
	use(s.font, source.font, shared.font);
	use(s.font_size, source.font_size, shared.font_size);
	use(s.align, source.align, shared.align);
	use(s.text_color, source.text_color, shared.text_color);
	use(s.background_opacity, source.background_opacity, shared.background_opacity);
	use(s.line_spacing, source.line_spacing, shared.line_spacing);
	use(s.margin, source.margin, shared.margin);
	use(s.transition_ms, source.transition_ms, shared.transition_ms);
	use(s.show_reference, source.show_reference, shared.show_reference);
	use(s.show_translation, source.show_translation, shared.show_translation);
	use(s.show_attribution, source.show_attribution, shared.show_attribution);
	use(s.show_title, source.show_title, shared.show_title);
	use(s.show_credits, source.show_credits, shared.show_credits);

	bool fade = true;
	use(fade, source.fade, shared.fade);
	if (!fade)
		s.transition_ms = 0;

	// one place at a time, so this source's theme is not hidden by the shared colour
	const auto background = [kind](const StyleSettings &from) -> std::optional<Color> {
		if (from.background_color)
			return from.background_color;
		const auto &theme = kind == ItemKind::Lyrics ? from.lyrics_theme : from.theme;
		return theme ? std::optional(theme_background(*theme, kind)) : std::nullopt;
	};
	s.background_color = theme_background(Theme::Classic, kind);
	use(s.background_color, background(source), background(shared));
	return s;
}

SourceText source_text(SourceKind source, const Item &item, const Style &style)
{
	const bool scripture = item.kind == ItemKind::Scripture && source != SourceKind::Lyrics;
	const bool lyrics = item.kind == ItemKind::Lyrics && source != SourceKind::Scripture;
	if ((!scripture && !lyrics) || item.text.empty())
		return {};
	SourceText out;
	out.body = item.text;
	if (scripture) {
		out.reference = join(style.show_reference ? item.reference : std::string(), style.show_translation ? item.translation : std::string());
		if (style.show_attribution)
			out.notice = item.copyright;
	} else {
		if (style.show_title && !item.title.empty())
			out.heading = join(item.title, item.stanza_label);
		if (style.show_credits)
			out.notice = item.credits;
	}
	return out;
}

} // namespace versefloo
