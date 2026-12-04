// SPDX-License-Identifier: GPL-2.0-or-later
#include <catch2/catch_test_macros.hpp>

#include "presentation/style.hpp"

using namespace versefloo;

namespace {
Item john()
{
	Item item;
	item.kind = ItemKind::Scripture;
	item.text = "For God so loved the world";
	item.reference = "John 3:16";
	item.translation = "KJV";
	item.translation_name = "King James Version";
	item.copyright = "Public domain";
	return item;
}

Item grace()
{
	Item item;
	item.kind = ItemKind::Lyrics;
	item.title = "Amazing Grace";
	item.stanza_label = "Verse 1";
	item.text = "Amazing grace, how sweet the sound\nThat saved a wretch like me";
	item.credits = "Words: John Newton";
	return item;
}
} // namespace

TEST_CASE("only complete hex colours are read", "[style]")
{
	CHECK(parse_color("#7A1F2B") == Color{0x7A, 0x1F, 0x2B});
	CHECK(parse_color("#ffffff") == Color{255, 255, 255});
	for (const char *bad : {"", "#", "#FFF", "7A1F2B", "#7A1F2", "#7A1F2BB", "#7A1F2G", "#-1F2BA", "#+1F2BA", "# 1F2BA", "red"}) {
		INFO(bad);
		CHECK_FALSE(parse_color(bad));
	}
}

TEST_CASE("the shared appearance is read in full", "[style]")
{
	const auto s = parse_appearance(R"({"theme":"light","lyricsTheme":"high-contrast","fontFamily":"Georgia","fontSize":72,"align":"left",
		"textColor":"#112233","backgroundColor":"#445566","backgroundOpacity":0.5,"lineSpacing":1.2,"margin":40,"transition":"fade",
		"transitionMs":500,"showReference":false,"showTranslation":false,"showAttribution":false,"showTitle":false,"showCredits":false})");
	CHECK(s.theme == Theme::Light);
	CHECK(s.lyrics_theme == Theme::HighContrast);
	CHECK(s.font == "Georgia");
	CHECK(s.font_size == 72);
	CHECK(s.align == Align::Left);
	CHECK(s.text_color == Color{0x11, 0x22, 0x33});
	CHECK(s.background_color == Color{0x44, 0x55, 0x66});
	CHECK(s.background_opacity == 0.5);
	CHECK(s.line_spacing == 1.2);
	CHECK(s.margin == 40);
	CHECK(s.fade == true);
	CHECK(s.transition_ms == 500);
	CHECK(s.show_reference == false);
	CHECK(s.show_translation == false);
	CHECK(s.show_attribution == false);
	CHECK(s.show_title == false);
	CHECK(s.show_credits == false);
	CHECK(parse_appearance(R"({"lineSpacing":2,"backgroundOpacity":1})").line_spacing == 2.0); // whole numbers count too
	CHECK(parse_appearance(R"({"transition":"none"})").fade == false);
}

TEST_CASE("a setting that is wrong is ignored, and the others still work", "[style]")
{
	for (const char *bad : {"", "not json", "[]", "null", "7", R"("text")"}) {
		INFO(bad);
		CHECK(parse_appearance(bad) == StyleSettings{});
	}
	const auto s = parse_appearance(R"({"theme":"neon","lyricsTheme":3,"fontFamily":"","fontSize":5000,"align":"justify","textColor":"red",
		"backgroundColor":"#12","backgroundOpacity":1.5,"lineSpacing":0.1,"margin":-1,"transition":"spin","transitionMs":60000,
		"showReference":"yes","showTranslation":null,"showTitle":1,"showCredits":false,"unknown":true})");
	StyleSettings expected;
	expected.show_credits = false;
	CHECK(s == expected);

	// the API's limits, and just past them
	CHECK(parse_appearance(R"({"fontSize":12})").font_size == 12);
	CHECK(parse_appearance(R"({"fontSize":300})").font_size == 300);
	CHECK_FALSE(parse_appearance(R"({"fontSize":11})").font_size);
	CHECK_FALSE(parse_appearance(R"({"fontSize":301})").font_size);
	CHECK_FALSE(parse_appearance(R"({"fontSize":60.5})").font_size);
	CHECK_FALSE(parse_appearance(R"({"fontSize":1e300})").font_size);
	CHECK_FALSE(parse_appearance(R"({"fontSize":4294967372})").font_size); // would become 76 if cut to 32 bits
	CHECK(parse_appearance(R"({"margin":500})").margin == 500);
	CHECK_FALSE(parse_appearance(R"({"margin":501})").margin);
	CHECK(parse_appearance(R"({"lineSpacing":0.8})").line_spacing == 0.8);
	CHECK(parse_appearance(R"({"lineSpacing":3})").line_spacing == 3.0);
	CHECK_FALSE(parse_appearance(R"({"lineSpacing":3.01})").line_spacing);
	CHECK(parse_appearance(R"({"transitionMs":3000})").transition_ms == 3000);
	CHECK_FALSE(parse_appearance(R"({"transitionMs":3001})").transition_ms);
	CHECK_FALSE(parse_appearance("{\"fontFamily\":\"" + std::string(81, 'a') + "\"}").font);
}

TEST_CASE("with nothing set, text is white on a transparent background, and notices are shown", "[style]")
{
	const Style s = resolve_style({}, {}, ItemKind::Scripture);
	CHECK(s.font.empty()); // the font included with the plugin
	CHECK(s.background_opacity == 0);
	CHECK(s.text_color == Color{255, 255, 255});
	CHECK(s.background_color == Color{0x7A, 0x1F, 0x2B}); // used once the user makes it visible
	CHECK(s.show_attribution);
	CHECK(s.show_credits);
	CHECK(s.transition_ms > 0);
	CHECK(resolve_style({}, {}, ItemKind::Lyrics).background_color == Color{0x14, 0x28, 0x4B});
}

TEST_CASE("the source's own settings come first, then the shared ones, then the defaults", "[style]")
{
	StyleSettings source, shared;
	shared.font_size = 80;
	shared.margin = 10;
	shared.show_reference = false;
	shared.background_opacity = 0.7;
	source.font_size = 100;
	source.show_reference = true;
	source.background_opacity = 0.0; // set to zero, which is not the same as not set
	const Style s = resolve_style(source, shared, ItemKind::Scripture);
	CHECK(s.font_size == 100);
	CHECK(s.margin == 10);
	CHECK(s.show_reference);
	CHECK(s.background_opacity == 0.0);
	CHECK(s.line_spacing == Style{}.line_spacing);
}

TEST_CASE("themes set the background, separately for scripture and lyrics", "[style]")
{
	const Color light_scripture{0x9B, 0x3A, 0x47}, light_lyrics{0x2B, 0x4A, 0x7A};
	const Color contrast_scripture{0x5A, 0x0F, 0x1A}, contrast_lyrics{0x0A, 0x17, 0x30};
	StyleSettings shared;
	shared.theme = Theme::Light;
	shared.lyrics_theme = Theme::HighContrast;
	CHECK(resolve_style({}, shared, ItemKind::Scripture).background_color == light_scripture);
	CHECK(resolve_style({}, shared, ItemKind::Lyrics).background_color == contrast_lyrics);

	StyleSettings source;
	source.theme = Theme::HighContrast;
	CHECK(resolve_style(source, shared, ItemKind::Scripture).background_color == contrast_scripture);
	CHECK(resolve_style(source, shared, ItemKind::Lyrics).background_color == contrast_lyrics); // the shared lyrics theme
	source.lyrics_theme = Theme::Light;
	CHECK(resolve_style(source, shared, ItemKind::Lyrics).background_color == light_lyrics);

	// a colour is more exact than a theme from the same place…
	shared.background_color = Color{1, 2, 3};
	CHECK(resolve_style({}, shared, ItemKind::Scripture).background_color == Color{1, 2, 3});
	// …but a theme chosen for this source replaces the shared colour
	CHECK(resolve_style(source, shared, ItemKind::Scripture).background_color == contrast_scripture);
	source.background_color = Color{4, 5, 6};
	CHECK(resolve_style(source, shared, ItemKind::Scripture).background_color == Color{4, 5, 6});
}

TEST_CASE("fading can be turned off without losing its length", "[style]")
{
	StyleSettings shared;
	shared.transition_ms = 900;
	CHECK(resolve_style({}, shared, ItemKind::Scripture).transition_ms == 900);
	shared.fade = false;
	CHECK(resolve_style({}, shared, ItemKind::Scripture).transition_ms == 0);
	StyleSettings source;
	source.fade = true;
	CHECK(resolve_style(source, shared, ItemKind::Scripture).transition_ms == 900);
}

TEST_CASE("each source shows only its own kind of item", "[style]")
{
	const Style style;
	CHECK(source_text(SourceKind::Scripture, john(), style).body == john().text);
	CHECK(source_text(SourceKind::Scripture, grace(), style).empty());
	CHECK(source_text(SourceKind::Lyrics, grace(), style).body == grace().text);
	CHECK(source_text(SourceKind::Lyrics, john(), style).empty());
	CHECK(source_text(SourceKind::Presentation, john(), style).body == john().text);
	CHECK(source_text(SourceKind::Presentation, grace(), style).body == grace().text);
	for (const auto kind : {SourceKind::Scripture, SourceKind::Lyrics, SourceKind::Presentation}) {
		CHECK(source_text(kind, Item{}, style) == SourceText{});
		// nothing is left on screen when an item has no text, not even its reference or credits
		Item blank = kind == SourceKind::Lyrics ? grace() : john();
		blank.text.clear();
		CHECK(source_text(kind, blank, style) == SourceText{});
	}
}

TEST_CASE("the parts use the audience screen's wording, and each can be hidden", "[style]")
{
	Style style;
	auto scripture = source_text(SourceKind::Scripture, john(), style);
	CHECK(scripture.heading.empty());
	CHECK(scripture.reference == "John 3:16 · KJV");
	CHECK(scripture.notice == "Public domain");
	style.show_translation = false;
	CHECK(source_text(SourceKind::Scripture, john(), style).reference == "John 3:16");
	style.show_reference = false;
	CHECK(source_text(SourceKind::Scripture, john(), style).reference.empty());
	style.show_translation = true;
	CHECK(source_text(SourceKind::Scripture, john(), style).reference == "KJV");
	style.show_attribution = false;
	CHECK(source_text(SourceKind::Scripture, john(), style).notice.empty());

	// scripture settings do not affect lyrics
	auto lyrics = source_text(SourceKind::Lyrics, grace(), style);
	CHECK(lyrics.heading == "Amazing Grace · Verse 1");
	CHECK(lyrics.reference.empty());
	CHECK(lyrics.notice == "Words: John Newton");
	style.show_title = false;
	CHECK(source_text(SourceKind::Lyrics, grace(), style).heading.empty());
	style.show_credits = false;
	CHECK(source_text(SourceKind::Lyrics, grace(), style).notice.empty());

	// a missing part leaves no stray separator
	Item item = grace();
	item.stanza_label.clear();
	CHECK(source_text(SourceKind::Lyrics, item, Style{}).heading == "Amazing Grace");
	item.title.clear();
	CHECK(source_text(SourceKind::Lyrics, item, Style{}).heading.empty());
}
