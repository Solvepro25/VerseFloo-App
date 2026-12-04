// SPDX-License-Identifier: GPL-2.0-or-later
// Text drawing for the sources, with the fonts included with the plugin. Set VERSEFLOO_DOCK_IMAGES to a
// folder to save pictures for review.
#include <catch2/catch_test_macros.hpp>

#include <cstdlib>
#include <string>
#include <thread>
#include <vector>

#include <QDir>
#include <QFont>
#include <QFontInfo>
#include <QPainter>
#include <QRawFont>
#include <QRect>

#include "sources/renderer.hpp"

using namespace versefloo;

namespace {
void fonts()
{
	static const bool loaded = load_fonts(QStringLiteral(VERSEFLOO_FONT_FOLDER));
	REQUIRE(loaded);
}

RenderRequest request(const std::string &body, int width = 1280, int height = 720)
{
	RenderRequest r;
	r.text.body = body;
	r.width = width;
	r.height = height;
	r.style.margin = 50;
	return r;
}

/// The smallest area that contains everything drawn.
QRect ink(const QImage &image)
{
	QRect area;
	for (int y = 0; y < image.height(); y++) {
		const auto *line = reinterpret_cast<const QRgb *>(image.constScanLine(y));
		for (int x = 0; x < image.width(); x++) {
			if (qAlpha(line[x]) > 8)
				area |= QRect(x, y, 1, 1);
		}
	}
	return area;
}

/// The area that the margins leave for text.
QRect inside(const RenderRequest &r)
{
	// accents and slanted strokes may go a few pixels past a line's edges
	return QRect(0, 0, r.width, r.height).adjusted(r.style.margin, r.style.margin, -r.style.margin, -r.style.margin).adjusted(-4, -4, 4, 4);
}

void picture(const QImage &image, const char *name)
{
	const QString folder = qEnvironmentVariable("VERSEFLOO_DOCK_IMAGES");
	if (folder.isEmpty())
		return;
	QDir().mkpath(folder);
	// on grey, so transparent areas are easy to see
	QImage shown(image.size(), QImage::Format_RGB32);
	shown.fill(QColor(90, 100, 110));
	QPainter(&shown).drawImage(0, 0, image);
	CHECK(shown.save(folder + "/" + QString::fromLatin1(name) + ".png"));
}

const std::string kJohn =
	"For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.";
} // namespace

TEST_CASE("the included fonts load, with every letter our languages need", "[render]")
{
	fonts();
	CHECK_FALSE(load_fonts(QStringLiteral("no-such-folder")));
	for (const auto weight : {QFont::Normal, QFont::DemiBold}) {
		QFont font(QStringLiteral("Plus Jakarta Sans"));
		font.setWeight(weight);
		CHECK(QFontInfo(font).family() == QStringLiteral("Plus Jakarta Sans"));
		const QRawFont raw = QRawFont::fromFont(font);
		REQUIRE(raw.isValid());
		// Yoruba, Igbo, Hausa, French, Portuguese and Spanish, tone marks, and the punctuation we use
		const QString letters = QString::fromUtf8("ẸẹỌọṢṣỊịỤụṄṅÀàÁáÈèÉéÌìÍíÒòÓóÙùÚúÇçÊêÃãÕõÑñ·—–’‘“”©");
		for (const QChar letter : letters) {
			INFO("letter U+" << QString::number(letter.unicode(), 16).toStdString() << " weight " << int(weight));
			CHECK(raw.supportsCharacter(letter));
		}
	}
}

TEST_CASE("the background is transparent unless the style has one", "[render]")
{
	fonts();
	auto r = request(kJohn);
	const QImage clear = render(r);
	REQUIRE(clear.size() == QSize(1280, 720));
	CHECK(clear.format() == QImage::Format_ARGB32_Premultiplied);
	CHECK(qAlpha(clear.pixel(0, 0)) == 0);
	CHECK(qAlpha(clear.pixel(1279, 719)) == 0);
	CHECK_FALSE(ink(clear).isEmpty());

	r.style.background_color = {0x7A, 0x1F, 0x2B};
	r.style.background_opacity = 0.5;
	const QImage half = render(r);
	CHECK(std::abs(half.pixelColor(0, 0).alpha() - 128) <= 1);
	CHECK(std::abs(qRed(*reinterpret_cast<const QRgb *>(half.constScanLine(0))) - 0x7A / 2) <= 1); // premultiplied
	r.style.background_opacity = 1;
	CHECK(render(r).pixelColor(5, 5) == QColor(0x7A, 0x1F, 0x2B));
}

TEST_CASE("the text uses the chosen colour", "[render]")
{
	fonts();
	auto r = request("IIIIIIII");
	r.style.font_size = 200;
	r.style.text_color = {10, 200, 30};
	const QImage image = render(r);
	const QRect area = ink(image);
	bool found = false;
	for (int x = area.left(); x <= area.right() && !found; x++)
		found = image.pixelColor(x, area.center().y()) == QColor(10, 200, 30);
	CHECK(found);
}

TEST_CASE("text lines up left, centre or right, inside the margins", "[render]")
{
	fonts();
	auto r = request("Short line");
	r.style.align = Align::Left;
	const QRect left = ink(render(r));
	r.style.align = Align::Right;
	const QRect right = ink(render(r));
	r.style.align = Align::Center;
	const QRect centre = ink(render(r));
	CHECK(std::abs(left.left() - 50) < 12);
	CHECK(std::abs(right.right() - (1280 - 50)) < 12);
	CHECK(std::abs(centre.center().x() - 640) < 12);
	CHECK(std::abs(centre.center().y() - 360) < 40);
	for (const QRect &area : {left, right, centre})
		CHECK(inside(r).contains(area));
}

TEST_CASE("long text shrinks until all of it fits", "[render]")
{
	fonts();
	std::string psalm;
	for (int i = 0; i < 15; i++)
		psalm += kJohn + " ";
	auto r = request(psalm);
	r.text.heading = "Heading";
	r.text.reference = "Psalm 119 · KJV";
	r.text.notice = "Public domain";
	r.style.font_size = 100;
	const QImage fitted = render(r);
	picture(fitted, "source-long");
	CHECK(inside(r).contains(ink(fitted)));

	// nothing is missing: each part, including the last word, still changes the picture
	auto shorter = r;
	shorter.text.body += "LAST";
	CHECK(render(shorter) != fitted);
	for (std::string SourceText::*part : {&SourceText::heading, &SourceText::reference, &SourceText::notice}) {
		auto without = r;
		without.text.*part = "";
		CHECK(render(without) != fitted);
	}

	// without shrinking, it still never draws outside the margins. Several sizes, because with just one,
	// the last line might happen to end exactly at the margin.
	r.fit = false;
	for (const int size : {40, 57, 73, 90, 100, 113, 140, 200}) {
		INFO(size);
		r.style.font_size = size;
		CHECK(inside(r).contains(ink(render(r))));
	}
}

TEST_CASE("text that is only a little too long shrinks too", "[render]")
{
	fonts();
	int shrunk = 0;
	for (int words = 10; words <= 80; words += 5) {
		INFO(words);
		auto r = request("");
		for (int i = 0; i < words; i++)
			r.text.body += "word ";
		r.style.font_size = 100;
		r.text.reference = "John 3:16 · KJV";
		const QImage image = render(r);
		CHECK(inside(r).contains(ink(image)));
		// the reference comes last, so it would be the first part to be cut off
		auto without = r;
		without.text.reference = "John 3:17 · KJV";
		CHECK(render(without) != image);
		auto full_size = r;
		full_size.fit = false;
		shrunk += render(full_size) != image;
	}
	CHECK(shrunk > 3);
	CHECK(shrunk < 15); // so it covers text that fits too
}

TEST_CASE("the notice stays readable when long text shrinks, because licences can require it", "[render]")
{
	fonts();
	std::string psalm;
	for (int i = 0; i < 15; i++)
		psalm += kJohn + " ";
	/// The height of the lowest line of text.
	const auto last_line = [](const QImage &image) {
		const QRect all = ink(image);
		int top = all.bottom();
		while (top > all.top() && !ink(image.copy(0, top - 1, image.width(), 1)).isEmpty())
			top--;
		return all.bottom() - top + 1;
	};
	for (const int height : {720, 1080}) {
		INFO(height);
		auto r = request(psalm, height * 16 / 9, height);
		r.text.reference = "Psalm 119 · KJV";
		r.text.notice = "Public domain"; // no letters below the line
		r.style.font_size = 100;
		const QImage image = render(r);
		CHECK(last_line(image) >= height / 90);
		CHECK(inside(r).contains(ink(image)));
	}

	// a notice that was small to begin with is not made larger
	auto small = request("Grace");
	small.text.notice = "Public domain";
	small.style.font_size = 20;
	CHECK(last_line(render(small)) <= 6);

	// if even that does not fit, everything shrinks instead of being cut off
	auto crowded = request(psalm, 640, 360);
	for (int i = 0; i < 250; i++)
		crowded.text.notice += "A long copyright notice with many words in it. ";
	const QImage image = render(crowded);
	CHECK(inside(crowded).contains(ink(image)));
	auto longer = crowded;
	longer.text.notice += "LAST";
	CHECK(render(longer) != image);
}

TEST_CASE("text that fits keeps its size, so verses do not change size as they change", "[render]")
{
	fonts();
	auto small = request("Grace");
	small.style.font_size = 40;
	auto large = small;
	large.style.font_size = 120;
	const int small_height = ink(render(small)).height();
	REQUIRE(small_height > 10);
	const int large_height = ink(render(large)).height();
	CHECK(std::abs(large_height - 3 * small_height) <= 4);
	auto roomy = small;
	roomy.height = 1440;
	CHECK(ink(render(roomy)).height() == small_height);
}

TEST_CASE("everything is drawn as plain text", "[render]")
{
	fonts();
	const auto width = [](const char *text) { return ink(render(request(text))).width(); };
	CHECK(width("<b>Grace</b>") > width("Grace") * 3 / 2);
	CHECK(width("&amp;&amp;&amp;") > width("&&&") * 2);
	CHECK(width("<img src='file:///x'>") > width("Grace"));
}

TEST_CASE("line breaks and line spacing are kept", "[render]")
{
	fonts();
	auto one = request("Amazing grace");
	auto two = request("Amazing grace\nhow sweet the sound");
	CHECK(ink(render(two)).height() > ink(render(one)).height() * 3 / 2);
	auto windows = request("Amazing grace\r\nhow sweet the sound");
	CHECK(render(windows) == render(two)); // no box or extra gap from the \r
	auto wide = two;
	wide.style.line_spacing = 2.5;
	CHECK(ink(render(wide)).height() > ink(render(two)).height() + 20);
}

TEST_CASE("the heading, text, reference and notice are in order, and smaller around the text", "[render]")
{
	fonts();
	auto r = request(kJohn);
	r.text.heading = "Amazing Grace · Verse 1";
	r.text.reference = "John 3:16 · KJV";
	r.text.notice = "Public domain";
	const QImage all = render(r);
	picture(all, "source-scripture");
	CHECK(inside(r).contains(ink(all)));

	const auto only = [&](std::string SourceText::*part) {
		auto hidden = r;
		hidden.text.*part = "";
		// the rows that change when this part is taken away
		const QImage without = render(hidden);
		QRect changed;
		for (int y = 0; y < all.height(); y++) {
			if (memcmp(all.constScanLine(y), without.constScanLine(y), size_t(all.bytesPerLine())) != 0)
				changed |= QRect(0, y, 1, 1);
		}
		return changed;
	};
	CHECK_FALSE(only(&SourceText::heading).isEmpty());
	CHECK_FALSE(only(&SourceText::reference).isEmpty());
	CHECK_FALSE(only(&SourceText::notice).isEmpty());

	auto alone = request("x");
	const auto height = [&](SourceText text) {
		alone.text = std::move(text);
		return ink(render(alone)).height();
	};
	const int body = height({"", "H", "", ""});
	const int with_reference = height({"", "H", "H", ""});
	CHECK(with_reference > body); // below the text
	CHECK(with_reference < body * 4);
}

TEST_CASE("unusual text is safe", "[render]")
{
	fonts();
	const std::vector<std::string> cases = {
		std::string(5000, 'W'),                       // one very long word
		"\xFF\xFE broken UTF-8 \xC3",                  // not valid text
		std::string("before\0after", 12),             // a zero byte
		"مرحبا بالعالم שלום",                        // right to left
		"🙏🏿👨‍👩‍👧‍👦 Ọlọ́run dára",                       // emoji and Yoruba tone marks
		"a" + std::string(400, '\n') + "b",            // hundreds of empty lines
		"\xE2\x80\xAE\xE2\x81\xA6 direction marks \xE2\x80\x8B", // U+202E, U+2066 and U+200B, which are invisible
	};
	for (size_t i = 0; i < cases.size(); i++) {
		INFO("case " << i);
		const auto r = request(cases[i]);
		const QImage image = render(r);
		REQUIRE_FALSE(image.isNull());
		CHECK(inside(r).contains(ink(image)));
	}
	auto yoruba = request("Nítorí Ọlọ́run fẹ́ aráyé tó bẹ́ẹ̀ gẹ́ẹ́, tí ó fi Ọmọ bíbí rẹ̀ kan ṣoṣo fún wọn.");
	yoruba.text.reference = "Jòhánù 3:16";
	picture(render(yoruba), "source-yoruba");
}

TEST_CASE("sizes that cannot be drawn give no image", "[render]")
{
	fonts();
	for (const QSize size : {QSize(0, 100), QSize(100, 0), QSize(-5, 100), QSize(kMaxSourceSize + 1, 100), QSize(100, kMaxSourceSize + 1), QSize(1 << 30, 1 << 30)}) {
		INFO(size.width() << "x" << size.height());
		CHECK(render(request("Grace", size.width(), size.height())).isNull());
	}
	CHECK(render(request("")).isNull()); // a cleared screen also has no background
	auto background = request("");
	background.style.background_opacity = 1;
	CHECK(render(background).isNull());

	// tiny sources, or margins that leave no room, draw what they can without failing
	for (const int size : {1, 2, 20, 90}) {
		INFO(size);
		CHECK(render(request(kJohn, size, size)).size() == QSize(size, size));
	}
	auto margins = request("Grace", 300, 200);
	margins.style.margin = 500;
	CHECK(render(margins).size() == QSize(300, 200));
	CHECK_FALSE(ink(render(margins)).isEmpty()); // still readable
}

TEST_CASE("a font that is not installed uses the included one", "[render]")
{
	fonts();
	auto r = request(kJohn);
	const QImage expected = render(r);
	REQUIRE_FALSE(ink(expected).isEmpty());
	r.style.font = "No Such Font 4821";
	CHECK(render(r) == expected);
	r.style.font = "Plus Jakarta Sans";
	CHECK(render(r) == expected);
}

TEST_CASE("drawing on other threads gives exactly the same image", "[render]")
{
	fonts();
	auto r = request(kJohn);
	r.text.reference = "John 3:16 · KJV";
	const QImage expected = render(r);
	REQUIRE_FALSE(ink(expected).isEmpty());
	std::vector<QImage> images(4);
	std::vector<std::thread> threads;
	for (size_t i = 0; i < images.size(); i++) {
		threads.emplace_back([&images, r, i] {
			for (int n = 0; n < 3; n++)
				images[i] = render(r);
		});
	}
	for (auto &t : threads)
		t.join();
	for (const QImage &image : images)
		CHECK(image == expected);
}
