// SPDX-License-Identifier: GPL-2.0-or-later
#include "sources/renderer.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <memory>
#include <vector>

#include <QFont>
#include <QFontDatabase>
#include <QPainter>
#include <QTextLayout>
#include <QTextOption>

namespace versefloo {

namespace {
constexpr const char *kFamily = "Plus Jakarta Sans";
constexpr int64_t kMaxPixels = int64_t(kMaxSourceSize) * 4320;
/// Accents and slanted strokes may go this far past a line's edges before they are cut off.
constexpr int kOverhang = 3;

/* Sizes compared with the main text, close to those on the audience screen. */
constexpr double kHeadingSize = 0.4;
constexpr double kReferenceSize = 0.58;
constexpr double kNoticeSize = 0.3;
constexpr double kGap = 0.45;
constexpr double kSmallPrintSpacing = 1.25;
/// When long text shrinks, the parts around it stay at least this much of the source's height, so a
/// copyright notice can still be read.
constexpr double kSmallestPart = 1.0 / 60;

struct Block {
	QString text;
	double size;
	QFont::Weight weight;
	double spacing;
};

/// Text ready to draw. Line breaks are kept, and characters that could change how the rest is drawn are
/// removed. Joining characters stay, because some emoji and scripts need them.
QString clean(const std::string &utf8)
{
	const QString text = QString::fromUtf8(utf8.data(), qsizetype(utf8.size()));
	QString out;
	out.reserve(text.size());
	for (const QChar c : text) {
		const char16_t u = c.unicode();
		if (u == u'\n')
			out += QChar(QChar::LineSeparator); // QTextLayout's line break
		else if (u == u'\t')
			out += QLatin1Char(' ');
		else if (c.category() != QChar::Other_Control && !(u >= 0x202A && u <= 0x202E) && !(u >= 0x2066 && u <= 0x2069))
			out += c;
	}
	return out;
}

QColor to_qt(const Color &c, double opacity = 1)
{
	return QColor(c.r, c.g, c.b, int(std::lround(std::clamp(opacity, 0.0, 1.0) * 255)));
}

/// All of the text, laid out from the top at one scale. Parts other than the main text never shrink
/// below `smallest` pixels.
struct Layout {
	struct Placed {
		std::unique_ptr<QTextLayout> text;
		double y = 0;
	};
	std::vector<Placed> blocks;
	double height = 0;
};

Layout lay_out(const std::vector<Block> &blocks, const Style &style, double width, double scale, double smallest)
{
	QTextOption option;
	option.setWrapMode(QTextOption::WrapAtWordBoundaryOrAnywhere);
	// "absolute", so Left means left for right-to-left text too
	const Qt::Alignment side = style.align == Align::Left ? Qt::AlignLeft : style.align == Align::Right ? Qt::AlignRight : Qt::AlignHCenter;
	option.setAlignment(side | Qt::AlignAbsolute);

	QStringList families{QString::fromLatin1(kFamily)};
	if (!style.font.empty())
		families.prepend(QString::fromStdString(style.font));

	Layout out;
	for (const Block &block : blocks) {
		QFont font;
		font.setFamilies(families);
		font.setWeight(block.weight);
		const double full_size = style.font_size * block.size;
		const double least = block.size < 1 ? std::min(full_size, smallest) : 1;
		font.setPixelSize(std::max(1, int(std::lround(std::max(full_size * scale, least)))));
		// coloured smoothing would leave coloured edges on a transparent background, and hinting differs
		// between systems
		font.setStyleStrategy(QFont::StyleStrategy(QFont::PreferAntialias | QFont::NoSubpixelAntialias));
		font.setHintingPreference(QFont::PreferNoHinting);

		if (!out.blocks.empty())
			out.height += style.font_size * kGap * scale;
		auto text = std::make_unique<QTextLayout>(block.text, font);
		text->setTextOption(option);
		text->setCacheEnabled(true);
		text->beginLayout();
		double y = 0;
		double bottom = 0;
		for (QTextLine line = text->createLine(); line.isValid(); line = text->createLine()) {
			line.setLineWidth(width);
			line.setPosition(QPointF(0, y));
			bottom = y + line.height();
			y += font.pixelSize() * block.spacing;
		}
		text->endLayout();
		out.blocks.push_back({std::move(text), out.height});
		out.height += bottom;
	}
	return out;
}
} // namespace

bool load_fonts(const QString &folder)
{
	bool loaded = true;
	for (const char *file : {"PlusJakartaSans-Regular.ttf", "PlusJakartaSans-SemiBold.ttf"})
		loaded = QFontDatabase::addApplicationFont(folder + QLatin1Char('/') + QLatin1String(file)) >= 0 && loaded;
	return loaded;
}

QImage render(const RenderRequest &r)
{
	if (r.text.empty() || r.width < 1 || r.height < 1 || r.width > kMaxSourceSize || r.height > kMaxSourceSize ||
	    int64_t(r.width) * r.height > kMaxPixels)
		return {};
	QImage image(r.width, r.height, QImage::Format_ARGB32_Premultiplied);
	if (image.isNull())
		return {}; // out of memory
	const Style &style = r.style;
	image.fill(to_qt(style.background_color, style.background_opacity));

	std::vector<Block> blocks;
	const auto add = [&blocks](const std::string &text, double size, QFont::Weight weight, double spacing) {
		if (!text.empty())
			blocks.push_back({clean(text), size, weight, spacing});
	};
	add(r.text.heading, kHeadingSize, QFont::DemiBold, kSmallPrintSpacing);
	add(r.text.body, 1, QFont::Normal, style.line_spacing);
	add(r.text.reference, kReferenceSize, QFont::DemiBold, kSmallPrintSpacing);
	add(r.text.notice, kNoticeSize, QFont::Normal, kSmallPrintSpacing);

	// always leave at least half of the source for the text
	const int x_margin = std::clamp(style.margin, 0, r.width / 4);
	const int y_margin = std::clamp(style.margin, 0, r.height / 4);
	const QRect area = image.rect().adjusted(x_margin, y_margin, -x_margin, -y_margin);

	const auto at = [&](double scale, double smallest) { return lay_out(blocks, style, area.width(), scale, smallest); };
	Layout layout = at(1, 0);
	if (r.fit && layout.height > area.height()) {
		double smallest = r.height * kSmallestPart;
		if (at(0, smallest).height > area.height())
			smallest = 0; // not enough room: shrink everything, so that nothing is cut off
		layout = at(0, smallest);
		double fits = 0;
		double too_big = 1;
		for (int i = 0; i < 12; i++) {
			const double scale = (fits + too_big) / 2;
			Layout next = at(scale, smallest);
			if (next.height <= area.height()) {
				fits = scale;
				layout = std::move(next);
			} else {
				too_big = scale;
			}
		}
	}

	QPainter painter(&image);
	painter.setRenderHints(QPainter::Antialiasing | QPainter::TextAntialiasing);
	painter.setClipRect(area.adjusted(-kOverhang, -kOverhang, kOverhang, kOverhang));
	painter.setPen(to_qt(style.text_color));
	// text that is too tall starts at the top, so its beginning can be read
	const double top = area.top() + std::max(0.0, (area.height() - layout.height) / 2);
	for (const auto &block : layout.blocks)
		block.text->draw(&painter, QPointF(area.left(), top + block.y));
	return image;
}

} // namespace versefloo
