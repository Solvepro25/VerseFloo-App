// SPDX-License-Identifier: GPL-2.0-or-later
// The parts of the sources that do not need OBS: fades, colour conversion, and what each source shows.
#include <catch2/catch_test_macros.hpp>

#include <atomic>
#include <chrono>
#include <cmath>
#include <memory>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include <QImage>

#include "sources/cross_fade.hpp"
#include "sources/source_view.hpp"

using namespace versefloo;
using namespace std::chrono_literals;

namespace {
void fonts()
{
	static const bool loaded = load_fonts(QStringLiteral(VERSEFLOO_FONT_FOLDER));
	REQUIRE(loaded);
}

SnapshotPtr snapshot(const std::string &text, ItemKind kind = ItemKind::Scripture, Link link = Link::Connected, const std::string &appearance = "")
{
	auto s = std::make_shared<SessionSnapshot>();
	s->link = link;
	if (link != Link::Connected)
		return s; // the session never has content while it is not connected
	s->joined = true;
	State state;
	state.session_id = "s1";
	state.appearance_json = appearance;
	state.item.kind = kind;
	state.item.text = text;
	s->item = state.item;
	s->state = state;
	return s;
}

std::optional<Frame> wait_for_frame(SourceView &view, std::chrono::milliseconds limit = 5s)
{
	const auto deadline = std::chrono::steady_clock::now() + limit;
	while (std::chrono::steady_clock::now() < deadline) {
		if (auto frame = view.take_frame())
			return frame;
		std::this_thread::sleep_for(2ms);
	}
	return std::nullopt;
}

/// The picture a source ends up showing after quick changes: the last one before `quiet` passes with
/// no new picture. Make `quiet` longer than one picture takes to draw.
Frame settled(SourceView &view, std::chrono::milliseconds quiet = 300ms)
{
	std::optional<Frame> last = wait_for_frame(view);
	REQUIRE(last);
	while (auto next = wait_for_frame(view, quiet))
		last = std::move(next);
	return *last;
}

QImage drawn(const std::string &text, int width = 640, int height = 360)
{
	RenderRequest r;
	r.text.body = text;
	r.width = width;
	r.height = height;
	return to_obs_pixels(render(r));
}

SourceOptions small()
{
	SourceOptions o;
	o.width = 640;
	o.height = 360;
	return o;
}

struct Pictures {
	std::vector<int> destroyed;
	CrossFade<int> fade{[this](int id) { destroyed.push_back(id); }};
};
} // namespace

TEST_CASE("a fade moves smoothly from one picture to the next", "[sources]")
{
	Pictures p;
	CHECK_FALSE(p.fade.visible());
	p.fade.replace(1, 1000);
	CHECK(p.fade.visible());
	CHECK(p.fade.previous() == 0); // fades in from nothing
	CHECK(p.fade.current() == 1);
	CHECK(p.fade.amount() == 0);
	p.fade.tick(0.25f);
	CHECK(std::abs(p.fade.amount() - 0.25f) < 0.001f);
	p.fade.tick(5); // a slow frame never goes past the end
	CHECK(p.fade.amount() == 1);

	p.fade.replace(2, 1000);
	CHECK(p.fade.previous() == 1);
	CHECK(p.destroyed.empty());
	p.fade.tick(-1); // time never runs backwards
	CHECK(p.fade.amount() == 0);
	p.fade.tick(1);
	CHECK(p.destroyed == std::vector<int>{1});
	CHECK(p.fade.previous() == 0);

	p.fade.replace(0, 500); // fades out
	CHECK(p.fade.visible());
	p.fade.tick(0.5f);
	CHECK_FALSE(p.fade.visible());
	CHECK(p.destroyed == std::vector<int>{1, 2});
}

TEST_CASE("with no fade the change is instant, and interrupted fades destroy each picture once", "[sources]")
{
	Pictures p;
	p.fade.replace(1, 0);
	CHECK(p.fade.amount() == 1);
	p.fade.replace(2, 0);
	CHECK(p.destroyed == std::vector<int>{1});

	p.fade.replace(3, 1000);
	p.fade.tick(0.2f);
	p.fade.replace(4, 1000); // 2 is still easier to see than 3
	CHECK(p.fade.previous() == 2);
	CHECK(p.destroyed == std::vector<int>{1, 3});
	p.fade.tick(0.8f);
	p.fade.replace(5, 1000); // now 4 is easier to see
	CHECK(p.fade.previous() == 4);
	CHECK(p.destroyed == std::vector<int>{1, 3, 2});

	p.fade.replace(0, 0); // a lost connection hides everything at once, even during a fade
	CHECK_FALSE(p.fade.visible());
	CHECK(p.destroyed == std::vector<int>{1, 3, 2, 5, 4});

	p.fade.replace(6, 1000);
	p.fade.clear();
	CHECK_FALSE(p.fade.visible());
	p.fade.replace(7, 0);
	{
		std::vector<int> destroyed;
		{
			CrossFade<int> fade([&destroyed](int id) { destroyed.push_back(id); });
			fade.replace(8, 0);
			fade.replace(9, 1000);
		}
		CHECK(destroyed == std::vector<int>{8, 9}); // nothing leaks when a source is deleted
	}
}

TEST_CASE("colours are multiplied by alpha in linear light, the way OBS blends them", "[sources]")
{
	const auto convert = [](QColor c) {
		QImage image(1, 1, QImage::Format_ARGB32_Premultiplied);
		image.setPixelColor(0, 0, c);
		const QImage out = to_obs_pixels(image);
		if (out.size() != image.size())
			return std::vector<int>{};
		const uchar *p = out.constScanLine(0);
		return std::vector<int>{p[0], p[1], p[2], p[3]}; // blue, green, red, alpha
	};
	CHECK(convert(QColor(0x2B, 0x1F, 0x7A)) == std::vector<int>{0x7A, 0x1F, 0x2B, 255}); // solid colours do not change
	CHECK(convert(QColor(255, 255, 255, 0)) == std::vector<int>{0, 0, 0, 0});
	// half-transparent white is 0.5 in linear light, which is stored as 188. Qt's own format gives 128.
	const auto half = convert(QColor(255, 255, 255, 128));
	REQUIRE(half.size() == 4);
	CHECK(half[3] == 128);
	for (int i = 0; i < 3; i++)
		CHECK(std::abs(half[size_t(i)] - 188) <= 1);

	const QImage text = render([] {
		RenderRequest r;
		r.text.body = "Grace";
		r.width = 301; // a row length that is not a round number
		r.height = 77;
		r.style.margin = 5;
		return r;
	}());
	const QImage out = to_obs_pixels(text);
	REQUIRE(out.size() == text.size());
	for (int y = 0; y < out.height(); y++) {
		for (int x = 0; x < out.width(); x++) {
			const uchar *p = out.constScanLine(y) + x * 4;
			if (p[3] != qAlpha(text.pixel(x, y)) || p[0] < qRed(text.pixel(x, y)) - 1)
				FAIL("wrong pixel at " << x << "," << y);
		}
	}
	CHECK(to_obs_pixels(QImage()).isNull());
}

TEST_CASE("a source draws the current item, and only when something it shows changes", "[sources]")
{
	fonts();
	RenderQueue queue;
	SourceView view(SourceKind::Scripture, queue);
	view.set_options(small());
	view.set_snapshot(snapshot("For God so loved the world"));
	const Frame first = settled(view);
	CHECK(first.image == drawn("For God so loved the world"));
	CHECK(first.fade_ms == Style{}.transition_ms);

	// the delay to the server, the number of screens and so on do not affect the picture
	auto other = std::make_shared<SessionSnapshot>(*snapshot("For God so loved the world"));
	other->latency_ms = 77;
	other->screens = 5;
	view.set_snapshot(other);
	view.set_options(small());
	CHECK_FALSE(wait_for_frame(view, 300ms));

	view.refresh();
	const auto again = wait_for_frame(view);
	REQUIRE(again);
	CHECK(again->image == first.image);

	view.set_snapshot(snapshot("In the beginning"));
	CHECK(settled(view).image == drawn("In the beginning"));
	auto options = small();
	options.height = 400;
	view.set_options(options);
	CHECK(settled(view).image == drawn("In the beginning", 640, 400));
}

TEST_CASE("the shared appearance changes a source straight away, and its own settings win", "[sources]")
{
	fonts();
	RenderQueue queue;
	SourceView view(SourceKind::Scripture, queue);
	view.set_options(small());
	view.set_snapshot(snapshot("Grace", ItemKind::Scripture, Link::Connected, R"({"backgroundOpacity":1,"transitionMs":700})"));
	const Frame shared = settled(view);
	CHECK(shared.fade_ms == 700);
	CHECK(shared.image.pixelColor(0, 0) == QColor(0x7A, 0x1F, 0x2B));

	auto options = small();
	options.style.background_opacity = 0.0;
	options.style.fade = false;
	view.set_options(options);
	const Frame own = settled(view);
	CHECK(own.fade_ms == 0);
	CHECK(own.image.pixelColor(0, 0).alpha() == 0);

	view.set_snapshot(snapshot("Grace", ItemKind::Scripture, Link::Connected, R"({"fontSize":30})"));
	CHECK(settled(view).image != own.image);
}

TEST_CASE("each source hides items it does not show, and fades out when cleared", "[sources]")
{
	fonts();
	RenderQueue queue;
	SourceView scripture(SourceKind::Scripture, queue);
	SourceView lyrics(SourceKind::Lyrics, queue);
	SourceView both(SourceKind::Presentation, queue);
	for (SourceView *view : {&scripture, &lyrics, &both}) {
		view->set_options(small());
		view->set_snapshot(snapshot("Amazing grace", ItemKind::Lyrics));
	}
	CHECK_FALSE(settled(lyrics).image.isNull());
	CHECK_FALSE(settled(both).image.isNull());
	if (const auto frame = wait_for_frame(scripture, 300ms))
		CHECK(frame->image.isNull());

	both.set_snapshot(snapshot("For God so loved the world"));
	CHECK(settled(both).image == drawn("For God so loved the world"));
	lyrics.set_snapshot(snapshot("For God so loved the world"));
	const Frame hidden = settled(lyrics);
	CHECK(hidden.image.isNull());
	CHECK(hidden.fade_ms > 0);
	both.set_snapshot(snapshot("", ItemKind::Cleared));
	const Frame cleared = settled(both);
	CHECK(cleared.image.isNull());
	CHECK(cleared.fade_ms > 0);
}

TEST_CASE("when the connection is lost, old content disappears at once", "[sources]")
{
	fonts();
	RenderQueue queue;
	SourceView view(SourceKind::Presentation, queue);
	auto options = small();
	options.style.transition_ms = 3000;
	view.set_options(options);
	view.set_snapshot(snapshot("Secret verse"));
	REQUIRE_FALSE(settled(view).image.isNull());

	for (const Link link : {Link::Reconnecting, Link::Disconnected, Link::SignedOut}) {
		INFO(int(link));
		view.set_snapshot(snapshot("", ItemKind::Cleared, link));
		const Frame gone = settled(view);
		CHECK(gone.image.isNull());
		CHECK(gone.fade_ms == 0); // a 3-second fade would keep old content on screen
		view.set_snapshot(snapshot("Secret verse"));
		CHECK_FALSE(settled(view).image.isNull());
	}

	// or the source can show a message, which also replaces the old content at once
	options.offline_message = "We will be right back";
	view.set_options(options);
	view.set_snapshot(snapshot("", ItemKind::Cleared, Link::Reconnecting));
	const Frame message = settled(view);
	CHECK(message.image == drawn("We will be right back"));
	CHECK(message.fade_ms == 0);
	view.set_snapshot(snapshot("", ItemKind::Cleared)); // connected, with nothing on screen
	CHECK(settled(view).image.isNull());
}

TEST_CASE("if the connection is lost while old content is fading out, it disappears at once", "[sources]")
{
	fonts();
	RenderQueue queue;
	SourceView view(SourceKind::Presentation, queue);
	auto options = small();
	options.style.transition_ms = 3000;
	view.set_options(options);
	view.set_snapshot(snapshot("Secret verse"));
	REQUIRE_FALSE(settled(view).image.isNull());
	view.set_snapshot(snapshot("", ItemKind::Cleared));
	REQUIRE(settled(view).fade_ms == 3000);

	view.set_snapshot(snapshot("", ItemKind::Cleared, Link::Reconnecting));
	const auto cut = wait_for_frame(view);
	REQUIRE(cut);
	CHECK(cut->image.isNull());
	CHECK(cut->fade_ms == 0);
	view.set_snapshot(snapshot("", ItemKind::Cleared, Link::Disconnected));
	CHECK_FALSE(wait_for_frame(view, 300ms)); // once is enough
}

TEST_CASE("a paused source shows nothing until it is turned on again", "[sources]")
{
	fonts();
	RenderQueue queue;
	SourceView view(SourceKind::Presentation, queue);
	view.set_options(small());
	view.set_snapshot(snapshot("Grace"));
	REQUIRE_FALSE(settled(view).image.isNull());
	auto options = small();
	options.follow = false;
	options.offline_message = "Offline";
	view.set_options(options);
	CHECK(settled(view).image.isNull());
	view.set_snapshot(snapshot("Other"));
	view.set_snapshot(snapshot("", ItemKind::Cleared, Link::Reconnecting));
	CHECK_FALSE(wait_for_frame(view, 300ms));
	options.follow = true;
	view.set_options(options);
	CHECK(settled(view).image == drawn("Offline"));
}

TEST_CASE("after quick changes only the newest item is shown, even if an older one finishes later", "[sources]")
{
	fonts();
	RenderQueue queue;
	SourceView view(SourceKind::Scripture, queue);
	auto options = small();
	options.width = 3840; // slow to draw, so changes arrive while it is drawing
	options.height = 2160;
	view.set_options(options);
	for (int i = 0; i < 30; i++)
		view.set_snapshot(snapshot("Verse number " + std::to_string(i)));
	// a 4K picture can take over 300 ms to draw with AddressSanitizer
	CHECK(settled(view, 3s).image == drawn("Verse number 29", 3840, 2160));

	// clearing never waits behind drawing that has already started
	view.set_snapshot(snapshot("Slow verse"));
	std::this_thread::sleep_for(5ms);
	view.set_snapshot(snapshot("", ItemKind::Cleared, Link::Reconnecting));
	const auto start = std::chrono::steady_clock::now();
	const auto next = wait_for_frame(view);
	CHECK(std::chrono::steady_clock::now() - start < 50ms);
	REQUIRE(next);
	CHECK(next->image.isNull());
	CHECK_FALSE(wait_for_frame(view, 500ms)); // the verse it was drawing never appears
}

TEST_CASE("sources can be created, changed and deleted while updates and drawing continue", "[sources]")
{
	fonts();
	Publisher<SnapshotPtr> updates;
	std::atomic<bool> stop{false};
	std::optional<RenderQueue> queue(std::in_place);
	std::thread network([&] {
		for (int i = 0; !stop; i++)
			updates.publish(snapshot("Verse " + std::to_string(i), i % 3 ? ItemKind::Scripture : ItemKind::Lyrics, i % 7 ? Link::Connected : Link::Reconnecting));
	});
	std::vector<std::thread> users;
	for (int n = 0; n < 3; n++) {
		users.emplace_back([&, n] {
			for (int i = 0; i < 60; i++) {
				SourceView view(SourceKind(i % 3), *queue);
				const Subscription subscription = updates.subscribe([&view](const SnapshotPtr &s) { view.set_snapshot(s); });
				auto options = small();
				options.width = 100 + i + n;
				view.set_options(options);
				view.refresh();
				for (int frame = 0; frame < 5; frame++) {
					view.take_frame();
					std::this_thread::sleep_for(200us);
				}
			}
		});
	}
	for (auto &user : users)
		user.join();
	stop = true;
	network.join();

	// a source may outlive the drawing thread while OBS is closing
	SourceView view(SourceKind::Scripture, *queue);
	view.set_options(small());
	view.set_snapshot(snapshot("Grace"));
	queue.reset();
	view.set_snapshot(snapshot("After"));
	view.refresh();
	view.take_frame();
}
