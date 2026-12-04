// SPDX-License-Identifier: GPL-2.0-or-later
#include "sources/obs_source.hpp"

#include <obs-module.h>

#include <algorithm>
#include <atomic>
#include <cstdint>
#include <exception>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <utility>

#include "sources/cross_fade.hpp"

namespace versefloo {

namespace {
/* Saved in scene files, so these names must never change. They hold only how a source looks and behaves. */
constexpr const char *kSession = "session";
constexpr const char *kOffline = "offline";
constexpr const char *kOfflineMessage = "offline_message";
constexpr const char *kWidth = "width";
constexpr const char *kHeight = "height";
constexpr const char *kFit = "fit";
constexpr const char *kTheme = "theme";
constexpr const char *kLyricsTheme = "lyrics_theme";
constexpr const char *kOwnFont = "own_font";
constexpr const char *kFont = "font";
constexpr const char *kOwnLayout = "own_layout";
constexpr const char *kAlign = "align";
constexpr const char *kLineSpacing = "line_spacing";
constexpr const char *kMargin = "margin";
constexpr const char *kOwnTextColor = "own_text_color";
constexpr const char *kTextColor = "text_color";
constexpr const char *kOwnBackground = "own_background";
constexpr const char *kBackgroundColor = "background_color";
constexpr const char *kOwnOpacity = "own_opacity";
constexpr const char *kOpacity = "background_opacity";
constexpr const char *kOwnTransition = "own_transition";
constexpr const char *kTransition = "transition";
constexpr const char *kTransitionMs = "transition_ms";
constexpr const char *kShowReference = "show_reference";
constexpr const char *kShowTranslation = "show_translation";
constexpr const char *kShowAttribution = "show_attribution";
constexpr const char *kShowTitle = "show_title";
constexpr const char *kShowCredits = "show_credits";
constexpr const char *kRefresh = "refresh";

/// Blends the two pictures before drawing them, so a solid background stays solid during a fade. Both
/// pictures come from to_obs_pixels(), so reading them as sRGB gives premultiplied linear colours.
constexpr const char *kCrossFadeEffect = R"(
uniform float4x4 ViewProj;
uniform texture2d previous_image;
uniform texture2d current_image;
uniform float amount;

sampler_state def_sampler {
	Filter   = Linear;
	AddressU = Clamp;
	AddressV = Clamp;
};

struct VertInOut {
	float4 pos : POSITION;
	float2 uv  : TEXCOORD0;
};

VertInOut VSDefault(VertInOut vert_in)
{
	VertInOut vert_out;
	vert_out.pos = mul(float4(vert_in.pos.xyz, 1.0), ViewProj);
	vert_out.uv  = vert_in.uv;
	return vert_out;
}

float4 PSDraw(VertInOut vert_in) : TARGET
{
	return lerp(previous_image.Sample(def_sampler, vert_in.uv), current_image.Sample(def_sampler, vert_in.uv), amount);
}

technique Draw
{
	pass
	{
		vertex_shader = VSDefault(vert_in);
		pixel_shader  = PSDraw(vert_in);
	}
}
)";

/* Set on the main thread while the plugin loads, and cleared when it unloads. */
SessionManager *manager = nullptr;
RenderQueue *queue = nullptr;

/* Used only inside OBS's graphics lock. */
gs_effect_t *effect = nullptr;
gs_texture_t *nothing = nullptr; ///< One transparent pixel, to fade from or to.

std::string text(obs_data_t *settings, const char *key)
{
	const char *value = obs_data_get_string(settings, key);
	return value ? value : "";
}

/// Scene files can be edited by hand, so every number is checked.
int integer(obs_data_t *settings, const char *key, int min, int max)
{
	return int(std::clamp<long long>(obs_data_get_int(settings, key), min, max));
}

/// OBS stores colours with red in the lowest byte.
Color color(obs_data_t *settings, const char *key)
{
	const auto value = uint32_t(obs_data_get_int(settings, key));
	return {uint8_t(value & 0xFF), uint8_t((value >> 8) & 0xFF), uint8_t((value >> 16) & 0xFF)};
}

std::optional<Theme> theme(obs_data_t *settings, const char *key)
{
	const std::string value = text(settings, key);
	if (value == "classic")
		return Theme::Classic;
	if (value == "light")
		return Theme::Light;
	if (value == "high-contrast")
		return Theme::HighContrast;
	return std::nullopt; // use the shared setting
}

std::optional<bool> shown(obs_data_t *settings, const char *key)
{
	const std::string value = text(settings, key);
	if (value == "show")
		return true;
	if (value == "hide")
		return false;
	return std::nullopt;
}

SourceOptions read_options(obs_data_t *settings)
{
	SourceOptions o;
	o.follow = text(settings, kSession) != "none";
	if (text(settings, kOffline) == "message")
		o.offline_message = text(settings, kOfflineMessage);
	o.width = integer(settings, kWidth, 16, kMaxSourceSize);
	o.height = integer(settings, kHeight, 16, kMaxSourceSize);
	o.fit = obs_data_get_bool(settings, kFit);

	StyleSettings &s = o.style;
	s.theme = theme(settings, kTheme);
	s.lyrics_theme = theme(settings, kLyricsTheme);
	if (obs_data_get_bool(settings, kOwnFont)) {
		obs_data_t *font = obs_data_get_obj(settings, kFont);
		s.font = text(font, "face");
		s.font_size = integer(font, "size", 12, 300);
		obs_data_release(font);
	}
	if (obs_data_get_bool(settings, kOwnLayout)) {
		const std::string align = text(settings, kAlign);
		s.align = align == "left" ? Align::Left : align == "right" ? Align::Right : Align::Center;
		s.line_spacing = std::clamp(obs_data_get_double(settings, kLineSpacing), 0.8, 3.0);
		s.margin = integer(settings, kMargin, 0, 500);
	}
	if (obs_data_get_bool(settings, kOwnTextColor))
		s.text_color = color(settings, kTextColor);
	if (obs_data_get_bool(settings, kOwnBackground))
		s.background_color = color(settings, kBackgroundColor);
	if (obs_data_get_bool(settings, kOwnOpacity))
		s.background_opacity = integer(settings, kOpacity, 0, 100) / 100.0;
	if (obs_data_get_bool(settings, kOwnTransition)) {
		s.fade = text(settings, kTransition) != "none";
		s.transition_ms = integer(settings, kTransitionMs, 0, 3000);
	}
	s.show_reference = shown(settings, kShowReference);
	s.show_translation = shown(settings, kShowTranslation);
	s.show_attribution = shown(settings, kShowAttribution);
	s.show_title = shown(settings, kShowTitle);
	s.show_credits = shown(settings, kShowCredits);
	return o;
}

struct Source {
	SourceView view;
	std::atomic<uint32_t> width{1920};
	std::atomic<uint32_t> height{1080};
	CrossFade<gs_texture_t *> fade{gs_texture_destroy}; ///< Used only inside OBS's graphics lock.
	SessionManager &session;
	std::mutex sync_mutex;
	Subscription updates; ///< Last, so it ends before anything its callback uses.

	Source(SourceKind kind, SessionManager &m, RenderQueue &q) : view(kind, q), session(m)
	{
		// Subscribed first, so no update is missed. Both calls read the newest state while holding the same
		// lock, so an older state can never replace a newer one.
		updates = session.on_change([this](const SnapshotPtr &) { sync(); });
		sync();
	}

	void sync()
	{
		std::lock_guard lock(sync_mutex);
		view.set_snapshot(session.snapshot());
	}

	void set_options(obs_data_t *settings)
	{
		const SourceOptions options = read_options(settings);
		width = uint32_t(options.width);
		height = uint32_t(options.height);
		view.set_options(options);
	}

	/// For each video frame. Finished pictures are only uploaded here: they are drawn elsewhere.
	void tick(float seconds)
	{
		auto frame = view.take_frame();
		if (!frame && fade.amount() >= 1)
			return;
		obs_enter_graphics();
		fade.tick(seconds);
		if (frame) {
			gs_texture_t *texture = nullptr;
			if (!frame->image.isNull()) {
				const uint8_t *pixels = frame->image.constBits();
				texture = gs_texture_create(uint32_t(frame->image.width()), uint32_t(frame->image.height()), GS_BGRA, 1, &pixels, 0);
			}
			fade.replace(texture, frame->fade_ms);
		}
		obs_leave_graphics();
	}

	void draw()
	{
		if (!fade.visible() || !effect || !nothing)
			return;
		gs_texture_t *previous = fade.previous() ? fade.previous() : nothing;
		gs_texture_t *current = fade.current() ? fade.current() : nothing;
		const bool srgb = gs_framebuffer_srgb_enabled();
		gs_enable_framebuffer_srgb(true);
		gs_blend_state_push();
		gs_blend_function(GS_BLEND_ONE, GS_BLEND_INVSRCALPHA);

		gs_effect_set_texture_srgb(gs_effect_get_param_by_name(effect, "previous_image"), previous);
		gs_effect_set_texture_srgb(gs_effect_get_param_by_name(effect, "current_image"), current);
		gs_effect_set_float(gs_effect_get_param_by_name(effect, "amount"), fade.amount());
		while (gs_effect_loop(effect, "Draw"))
			gs_draw_sprite(nullptr, 0, width, height);

		gs_blend_state_pop();
		gs_enable_framebuffer_srgb(srgb);
	}
};

/* ───── OBS callbacks. An exception must never reach OBS. ───── */

template<SourceKind kind> void *create(obs_data_t *settings, obs_source_t *)
{
	if (!manager || !queue)
		return nullptr;
	try {
		auto source = std::make_unique<Source>(kind, *manager, *queue);
		source->set_options(settings);
		return source.release();
	} catch (const std::exception &e) {
		blog(LOG_ERROR, "[versefloo] A source could not be created: %s", e.what());
		return nullptr;
	}
}

void destroy(void *data)
{
	auto *source = static_cast<Source *>(data);
	source->updates.reset(); // waits for a running update, so it must come before the graphics lock
	obs_enter_graphics();
	source->fade.clear();
	obs_leave_graphics();
	delete source;
}

void update(void *data, obs_data_t *settings)
{
	try {
		static_cast<Source *>(data)->set_options(settings);
	} catch (const std::exception &e) {
		blog(LOG_ERROR, "[versefloo] Settings could not be used: %s", e.what());
	}
}

void video_tick(void *data, float seconds)
{
	static_cast<Source *>(data)->tick(seconds);
}

void video_render(void *data, gs_effect_t *)
{
	static_cast<Source *>(data)->draw();
}

uint32_t get_width(void *data)
{
	return static_cast<Source *>(data)->width;
}

uint32_t get_height(void *data)
{
	return static_cast<Source *>(data)->height;
}

void get_defaults(obs_data_t *settings)
{
	obs_video_info video = {};
	const bool known = obs_get_video_info(&video) && video.base_width && video.base_height;
	const Style style;
	obs_data_set_default_string(settings, kSession, "current");
	obs_data_set_default_string(settings, kOffline, "nothing");
	obs_data_set_default_string(settings, kOfflineMessage, "");
	obs_data_set_default_int(settings, kWidth, known ? video.base_width : 1920);
	obs_data_set_default_int(settings, kHeight, known ? video.base_height : 1080);
	obs_data_set_default_bool(settings, kFit, true);
	obs_data_t *font = obs_data_create();
	obs_data_set_default_string(font, "face", "Plus Jakarta Sans");
	obs_data_set_default_int(font, "size", style.font_size);
	obs_data_set_default_obj(settings, kFont, font);
	obs_data_release(font);
	obs_data_set_default_string(settings, kAlign, "center");
	obs_data_set_default_double(settings, kLineSpacing, style.line_spacing);
	obs_data_set_default_int(settings, kMargin, style.margin);
	obs_data_set_default_int(settings, kTextColor, 0xFFFFFFFF);
	obs_data_set_default_int(settings, kBackgroundColor, 0xFF2B1F7A); // #7A1F2B
	obs_data_set_default_int(settings, kOpacity, 100);
	obs_data_set_default_string(settings, kTransition, "fade");
	obs_data_set_default_int(settings, kTransitionMs, style.transition_ms);
}

void add_shown(obs_properties_t *props, const char *key, const char *name)
{
	obs_property_t *list = obs_properties_add_list(props, key, name, OBS_COMBO_TYPE_LIST, OBS_COMBO_FORMAT_STRING);
	obs_property_list_add_string(list, "Use VerseFloo's setting", "");
	obs_property_list_add_string(list, "Show", "show");
	obs_property_list_add_string(list, "Hide", "hide");
}

void add_theme(obs_properties_t *props, const char *key, const char *name)
{
	obs_property_t *list = obs_properties_add_list(props, key, name, OBS_COMBO_TYPE_LIST, OBS_COMBO_FORMAT_STRING);
	obs_property_list_add_string(list, "Use VerseFloo's setting", "");
	obs_property_list_add_string(list, "Classic", "classic");
	obs_property_list_add_string(list, "Light", "light");
	obs_property_list_add_string(list, "High contrast", "high-contrast");
}

bool refresh_clicked(obs_properties_t *, obs_property_t *, void *data)
{
	if (auto *source = static_cast<Source *>(data)) {
		try {
			source->sync();
			source->view.refresh();
		} catch (const std::exception &) {
			// the picture on screen stays as it is
		}
	}
	return false; // the settings did not change
}

template<SourceKind kind> obs_properties_t *get_properties(void *)
{
	constexpr bool scripture = kind != SourceKind::Lyrics;
	constexpr bool lyrics = kind != SourceKind::Scripture;
	obs_properties_t *props = obs_properties_create();

	obs_property_t *session = obs_properties_add_list(props, kSession, "Session", OBS_COMBO_TYPE_LIST, OBS_COMBO_FORMAT_STRING);
	obs_property_list_add_string(session, "Your church's current service", "current");
	obs_property_list_add_string(session, "None (pause this source)", "none");
	obs_property_t *offline = obs_properties_add_list(props, kOffline, "When not connected", OBS_COMBO_TYPE_LIST, OBS_COMBO_FORMAT_STRING);
	obs_property_list_add_string(offline, "Show nothing", "nothing");
	obs_property_list_add_string(offline, "Show the message below", "message");
	obs_properties_add_text(props, kOfflineMessage, "Message", OBS_TEXT_DEFAULT);

	obs_property_int_set_suffix(obs_properties_add_int(props, kWidth, "Width", 16, kMaxSourceSize, 1), " px");
	obs_property_int_set_suffix(obs_properties_add_int(props, kHeight, "Height", 16, kMaxSourceSize, 1), " px");
	obs_properties_add_bool(props, kFit, "Shrink long text to fit");

	// each group has its own settings only when it is ticked; otherwise the shared ones are used
	if (scripture)
		add_theme(props, kTheme, "Scripture theme");
	if (lyrics)
		add_theme(props, kLyricsTheme, "Lyrics theme");
	const auto group = [props](const char *key, const char *name) {
		obs_properties_t *content = obs_properties_create();
		obs_properties_add_group(props, key, name, OBS_GROUP_CHECKABLE, content);
		return content;
	};
	obs_properties_add_font(group(kOwnFont, "Use a different font and size"), kFont, "Font");

	obs_properties_t *layout = group(kOwnLayout, "Use a different layout");
	obs_property_t *align = obs_properties_add_list(layout, kAlign, "Alignment", OBS_COMBO_TYPE_LIST, OBS_COMBO_FORMAT_STRING);
	obs_property_list_add_string(align, "Left", "left");
	obs_property_list_add_string(align, "Centre", "center");
	obs_property_list_add_string(align, "Right", "right");
	obs_properties_add_float_slider(layout, kLineSpacing, "Line spacing", 0.8, 3.0, 0.05);
	obs_property_int_set_suffix(obs_properties_add_int_slider(layout, kMargin, "Margins", 0, 500, 1), " px");

	obs_properties_add_color(group(kOwnTextColor, "Use a different text colour"), kTextColor, "Text colour");
	obs_properties_add_color(group(kOwnBackground, "Use a different background colour"), kBackgroundColor, "Background colour");
	obs_property_int_set_suffix(
		obs_properties_add_int_slider(group(kOwnOpacity, "Use a different background opacity"), kOpacity, "Background opacity", 0, 100, 1),
		"%");

	obs_properties_t *transition = group(kOwnTransition, "Use a different transition");
	obs_property_t *style = obs_properties_add_list(transition, kTransition, "Transition", OBS_COMBO_TYPE_LIST, OBS_COMBO_FORMAT_STRING);
	obs_property_list_add_string(style, "Fade", "fade");
	obs_property_list_add_string(style, "None", "none");
	obs_property_int_set_suffix(obs_properties_add_int_slider(transition, kTransitionMs, "Length", 0, 3000, 50), " ms");

	if (scripture) {
		add_shown(props, kShowReference, "Reference");
		add_shown(props, kShowTranslation, "Bible version");
		add_shown(props, kShowAttribution, "Copyright notice");
	}
	if (lyrics) {
		add_shown(props, kShowTitle, "Song title");
		add_shown(props, kShowCredits, "Song credits");
	}
	// with no extra data, OBS passes the source itself, so nothing here can point to a deleted source
	obs_properties_add_button2(props, kRefresh, "Refresh", refresh_clicked, nullptr);
	return props;
}

template<SourceKind kind> void register_source(const char *id, const char *(*name)(void *))
{
	obs_source_info info = {};
	info.id = id; // saved in scene files, so it must never change
	info.type = OBS_SOURCE_TYPE_INPUT;
	info.output_flags = OBS_SOURCE_VIDEO | OBS_SOURCE_CUSTOM_DRAW | OBS_SOURCE_SRGB;
	info.get_name = name;
	info.create = create<kind>;
	info.destroy = destroy;
	info.get_width = get_width;
	info.get_height = get_height;
	info.get_defaults = get_defaults;
	info.get_properties = get_properties<kind>;
	info.update = update;
	info.video_tick = video_tick;
	info.video_render = video_render;
	info.icon_type = OBS_ICON_TYPE_TEXT;
	obs_register_source(&info);
}
} // namespace

void register_sources(SessionManager &m, RenderQueue &q)
{
	obs_enter_graphics();
	char *error = nullptr;
	effect = gs_effect_create(kCrossFadeEffect, "versefloo_cross_fade.effect", &error);
	if (!effect)
		blog(LOG_ERROR, "[versefloo] The drawing effect could not be loaded: %s", error ? error : "unknown error");
	bfree(error);
	const uint32_t pixel = 0;
	const uint8_t *pixels = reinterpret_cast<const uint8_t *>(&pixel);
	nothing = gs_texture_create(1, 1, GS_BGRA, 1, &pixels, 0);
	obs_leave_graphics();

	manager = &m;
	queue = &q;
	register_source<SourceKind::Scripture>("versefloo_scripture", [](void *) { return "VerseFloo Scripture"; });
	register_source<SourceKind::Lyrics>("versefloo_lyrics", [](void *) { return "VerseFloo Lyrics"; });
	register_source<SourceKind::Presentation>("versefloo_presentation", [](void *) { return "VerseFloo Presentation"; });
}

void release_sources()
{
	manager = nullptr;
	queue = nullptr;
	obs_enter_graphics();
	gs_effect_destroy(std::exchange(effect, nullptr));
	gs_texture_destroy(std::exchange(nothing, nullptr));
	obs_leave_graphics();
}

} // namespace versefloo
