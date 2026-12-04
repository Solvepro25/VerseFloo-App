// SPDX-License-Identifier: GPL-2.0-or-later
// The dock with real Qt widgets and fake actions. Set VERSEFLOO_DOCK_IMAGES to a folder to save
// pictures of each state for review, and VERSEFLOO_DOCK_THEME to a stylesheet file to draw them with it.
#define CATCH_CONFIG_RUNNER
#include <catch2/catch_session.hpp>
#include <catch2/catch_test_macros.hpp>

#include <cstdlib>
#include <string>
#include <utility>
#include <vector>

#include <QAbstractButton>
#include <QAbstractSpinBox>
#include <QAccessible>
#include <QApplication>
#include <QColor>
#include <QComboBox>
#include <QDir>
#include <QDockWidget>
#include <QEvent>
#include <QEventLoop>
#include <QFile>
#include <QImage>
#include <QLabel>
#include <QLineEdit>
#include <QListWidget>
#include <QMainWindow>
#include <QPixmap>
#include <QSlider>
#include <QSpinBox>
#include <QTimer>
#include <QToolButton>
#include <QWheelEvent>

#include <nlohmann/json.hpp>

#include "dock/dock.hpp"

using namespace versefloo;
using Json = nlohmann::json;

namespace {
struct Fake : DockActions {
	std::vector<std::string> calls;
	std::vector<std::pair<std::string, Json>> commands;
	std::vector<AudioChoice> audio{{"uuid-1", "Mic/Aux"}, {"uuid-2", "Desktop Audio"}};
	std::string selected = "uuid-1";
	bool accept = true;

	void connect_account() override { calls.push_back("connect"); }
	void cancel_connect() override { calls.push_back("cancel"); }
	void open_sign_in_page() override { calls.push_back("open"); }
	void open_dashboard() override { calls.push_back("dashboard"); }
	void open_downloads() override { calls.push_back("downloads"); }
	void sign_out() override { calls.push_back("sign out"); }
	void reconnect() override { calls.push_back("reconnect"); }
	bool command(const std::string &type, const std::string &fields) override
	{
		if (accept)
			commands.emplace_back(type, Json::parse(fields)); // throws if the JSON is not valid
		return accept;
	}
	void search_songs(const std::string &text) override { calls.push_back("search:" + text); }
	void add_song(const std::string &id) override { calls.push_back("add:" + id); }
	std::vector<AudioChoice> audio_choices() override { return audio; }
	std::string selected_audio() override { return selected; }
	void select_audio(const std::string &id) override
	{
		selected = id;
		calls.push_back("audio:" + id);
	}
};

Item lyrics()
{
	Item item;
	item.kind = ItemKind::Lyrics;
	item.title = "Amazing Grace";
	item.stanza_label = "Verse 1";
	item.text = "Amazing grace, how sweet the sound";
	return item;
}

SessionSnapshot live()
{
	SessionSnapshot s;
	s.link = Link::Connected;
	s.church = "Grace Chapel";
	s.subscription_state = "ACTIVE";
	s.can_go_live = true;
	s.default_bible_code = "KJV";
	s.translations = {{"KJV", "King James Version"}, {"WEB", "World English Bible"}};
	s.usage = {3600, 36000, 32400, 125};
	s.latency_ms = 42;
	s.joined = true;
	s.screens = 2;
	State state;
	state.session_id = "s1";
	state.order = {5, 3};
	state.bible_code = "KJV";
	state.auto_mode = true;
	state.item.kind = ItemKind::Scripture;
	state.item.reference = "John 3:16";
	state.item.translation = "KJV";
	state.item.text = "For God so loved the world, that he gave his only begotten Son.";
	s.item = state.item;
	s.state = state;
	s.suggestions = {{"PSA.23.1", "Psalm 23:1", 0.82}};
	s.song = SongFollow{"song1", "Amazing Grace", "John Newton", 0.91, {"Amazing grace, how sweet the sound", "'Twas grace that taught my heart to fear"}, 0};
	return s;
}

struct Ui {
	Fake fake;
	Dock dock{fake};
	SignInState signed_in;

	Ui()
	{
		dock.setAttribute(Qt::WA_DontShowOnScreen); // opens the dock without a window on the desktop
		dock.resize(340, 900);
		dock.show();
		QCoreApplication::processEvents();
	}
	void show(const SessionSnapshot &s, SignInState sign = {}, bool not_saved = false) { dock.show_state(s, sign, not_saved); }
	template<typename T> T *find(const char *name)
	{
		T *w = dock.findChild<T *>(QString::fromLatin1(name));
		INFO("widget: " << name);
		REQUIRE(w);
		return w;
	}
	QAbstractButton *button(const char *name) { return find<QAbstractButton>(name); }
	void click(const char *name)
	{
		INFO("button: " << name);
		REQUIRE(button(name)->isEnabled());
		button(name)->click();
	}
	std::string text(const char *name) { return find<QLabel>(name)->text().toStdString(); }
	/// Whether it would be visible if the dock were open.
	bool visible(const char *name) { return find<QWidget>(name)->isVisibleTo(&dock); }
	/// The only command since the last call, or an empty one.
	std::pair<std::string, Json> sent()
	{
		REQUIRE(fake.commands.size() <= 1);
		const auto all = std::exchange(fake.commands, {});
		return all.empty() ? std::pair<std::string, Json>{} : all[0];
	}
	void picture(const char *name)
	{
		const QString folder = qEnvironmentVariable("VERSEFLOO_DOCK_IMAGES");
		if (folder.isEmpty())
			return;
		QDir().mkpath(folder);
		QFile theme(qEnvironmentVariable("VERSEFLOO_DOCK_THEME"));
		if (theme.open(QIODevice::ReadOnly))
			qApp->setStyleSheet(QString::fromUtf8(theme.readAll()));
		QCoreApplication::processEvents();
		CHECK(dock.grab().save(folder + "/" + QString::fromLatin1(name) + ".png"));
		qApp->setStyleSheet({});
	}
};
} // namespace

/// Counts every window that opens anywhere in the program.
struct WindowCounter : QObject {
	int windows = 0;
	WindowCounter() { qApp->installEventFilter(this); }
	bool eventFilter(QObject *object, QEvent *event) override
	{
		if (event->type() == QEvent::Show && object->isWidgetType() && static_cast<QWidget *>(object)->isWindow())
			windows++;
		return false;
	}
};

TEST_CASE("creating the dock never opens a window", "[dock]")
{
	// a part shown before it has a parent becomes a real window: it can flash on screen, and it makes OBS slow to start
	Fake fake;
	QWidget obs;
	obs.setAttribute(Qt::WA_DontShowOnScreen);
	WindowCounter counter;
	auto *dock = new Dock(fake, &obs);
	dock->show_state(live(), {}, false);
	CHECK(counter.windows == 0);
	obs.show();
	QCoreApplication::processEvents();
	REQUIRE(dock->findChild<QLabel *>(QStringLiteral("church"))); // its contents were created too
	CHECK(counter.windows == 1);                                   // only `obs`
}

TEST_CASE("the dock's contents are not created until it is first opened, so a closed dock never slows OBS", "[dock]")
{
	Fake fake;
	QWidget obs;
	obs.setAttribute(Qt::WA_DontShowOnScreen);
	auto *dock = new Dock(fake, &obs);
	dock->setVisible(false); // as OBS does with a new dock
	CHECK(dock->sizeHint().width() >= 300); // so a floating dock opens at a useful size
	CHECK(dock->sizeHint().height() >= 400);

	// everything that can arrive while it is closed
	auto s = live();
	dock->show_state(s, {}, false);
	dock->show_result({"id", false, "x", "That verse was not found."});
	dock->show_songs({{"a", "Amazing Grace", "John Newton", "", 6, true}}, "");
	dock->show_message("Something happened");
	dock->forget_account();
	dock->show_message("The latest problem");
	s.church = "The latest church";
	dock->show_state(s, {}, true);
	obs.show();
	QCoreApplication::processEvents();
	CHECK(dock->findChildren<QWidget *>().isEmpty());
	CHECK(fake.calls.empty());

	// when it opens, it shows the latest state
	dock->setVisible(true);
	QCoreApplication::processEvents();
	const auto label = [&](const char *name) {
		auto *l = dock->findChild<QLabel *>(QString::fromLatin1(name));
		REQUIRE(l);
		return l;
	};
	CHECK(label("church")->text() == QStringLiteral("The latest church"));
	CHECK(label("message")->text() == QStringLiteral("The latest problem"));
	CHECK(label("notSaved")->isVisibleTo(dock));
	CHECK(label("scriptureReference")->isVisible()); // really shown, not only created
	CHECK(dock->findChild<QListWidget *>(QStringLiteral("songs"))->count() == 0);

	// closing and opening it again keeps the same contents, including anything typed
	auto *search = dock->findChild<QLineEdit *>(QStringLiteral("songSearch"));
	REQUIRE(search);
	search->setText(QStringLiteral("grace"));
	dock->setVisible(false);
	dock->setVisible(true);
	CHECK(dock->findChildren<QLineEdit *>(QStringLiteral("songSearch")).size() == 1);
	CHECK(search->text() == QStringLiteral("grace"));
}

/// Adds a dock the way OBS 32 and 33 do (obs_frontend_add_dock_by_id).
struct FakeObs {
	Fake fake;
	QMainWindow main;
	QDockWidget *holder = nullptr;
	Dock *dock = nullptr;

	FakeObs()
	{
		main.setAttribute(Qt::WA_DontShowOnScreen);
		dock = new Dock(fake);
		holder = new QDockWidget(&main);
		holder->setAttribute(Qt::WA_DontShowOnScreen);
		holder->setWidget(dock);
		main.addDockWidget(Qt::RightDockWidgetArea, holder);
		holder->setVisible(false);
		holder->setFloating(true);
		main.show();
		QCoreApplication::processEvents();
	}
	void open()
	{
		holder->setVisible(true);
		QCoreApplication::processEvents();
	}
	bool visible(const char *name)
	{
		auto *w = dock->findChild<QWidget *>(QString::fromLatin1(name));
		INFO("widget: " << name);
		REQUIRE(w);
		return w->isVisible();
	}
};

TEST_CASE("first opened while signed out, the dock shows only the sign-in page", "[dock]")
{
	FakeObs obs;
	SessionSnapshot s;
	s.link = Link::SignedOut;
	obs.dock->show_state(s, {}, false);
	obs.open();
	CHECK(obs.visible("connect"));
	CHECK(obs.visible("signInMessage"));
	for (const char *name : {"church", "startSession", "startListening", "confirmStop", "confirmSignOut", "takeover", "userCode", "cancelConnect", "message",
				 "notice", "backupWarning", "updateAdvised", "notSaved"}) {
		INFO(name);
		CHECK_FALSE(obs.visible(name));
	}
}

TEST_CASE("first opened while connected, the dock hides everything that does not apply", "[dock]")
{
	FakeObs obs;
	auto s = live();
	s.song.reset();
	obs.dock->show_state(s, {}, false);
	obs.open();
	CHECK(obs.visible("church"));
	CHECK(obs.visible("scriptureText"));
	for (const char *name : {"connect", "signInMessage", "userCode", "confirmStop", "confirmSignOut", "takeover", "stopListening", "songCredit", "songConfidence",
				 "songMessage", "songCredits", "message", "notice", "backupWarning", "updateAdvised", "notSaved", "fontSize"}) {
		INFO(name);
		CHECK_FALSE(obs.visible(name));
	}
}

TEST_CASE("the dock opens at a useful size, even if OBS saved a tiny one before it was first opened", "[dock]")
{
	FakeObs obs;
	obs.holder->resize(100, 30);
	obs.open();
	CHECK(obs.dock->width() >= 320);
	CHECK(obs.dock->height() >= 500);

	// but a size the user chose is kept
	FakeObs chosen;
	chosen.holder->resize(500, 450);
	chosen.open();
	CHECK(chosen.holder->width() == 500);
	CHECK(chosen.holder->height() == 450);

	// it can never be so narrow that its contents are cut off, or too tall to fit beside OBS's other docks
	CHECK(obs.dock->minimumSizeHint().width() <= obs.dock->minimumWidth());
	CHECK(obs.dock->findChild<QWidget *>(QStringLiteral("content"))->minimumSizeHint().width() <= obs.dock->minimumWidth());
	CHECK(obs.dock->minimumWidth() <= 300);
	CHECK(obs.dock->minimumHeight() <= 260);
}

TEST_CASE("OBS's theme cannot make the section headings look like buttons that are on", "[dock]")
{
	struct Theme {
		Theme() { qApp->setStyleSheet(QStringLiteral("QWidget { background: #1D1F26; color: white; } QToolButton:checked { background: #284CB8; }")); }
		~Theme() { qApp->setStyleSheet({}); }
	} theme;
	Ui ui;
	ui.show(live());
	int headings = 0;
	for (auto *button : ui.dock.findChildren<QToolButton *>()) {
		if (!button->property("section").toBool() || !button->isVisible())
			continue;
		headings++;
		const QImage image = button->grab().toImage();
		INFO(button->text().toStdString());
		CHECK(image.pixelColor(image.width() - 5, image.height() / 2).alpha() == 0); // the dock shows through
	}
	CHECK(headings == 6);
}

TEST_CASE("signed out, the dock explains itself and offers Connect Account", "[dock]")
{
	Ui ui;
	SessionSnapshot s;
	s.link = Link::SignedOut;
	ui.show(s);
	CHECK(ui.visible("connect"));
	CHECK_FALSE(ui.visible("church"));
	CHECK_FALSE(ui.visible("userCode"));
	ui.picture("1-signed-out");
	ui.click("connect");
	CHECK(ui.fake.calls == std::vector<std::string>{"connect"});

	ui.show(s, {SignInState::Phase::Waiting, "BCDF-GHJK", "https://app.versefloo.com/x", ""});
	CHECK(ui.text("userCode") == "BCDF-GHJK");
	CHECK_FALSE(ui.visible("connect"));
	ui.picture("2-waiting");
	ui.click("openPage");
	ui.click("cancelConnect");
	CHECK(ui.fake.calls == std::vector<std::string>{"connect", "open", "cancel"});

	ui.show(s, {SignInState::Phase::Failed, "", "", "The request was denied in the browser."});
	CHECK(ui.text("signInMessage") == "The request was denied in the browser.");
	CHECK_FALSE(ui.visible("userCode"));
	CHECK(ui.button("connect")->isEnabled());
	ui.picture("3-failed");

	ui.show(s, {SignInState::Phase::Starting, "", "", ""});
	CHECK_FALSE(ui.button("connect")->isEnabled()); // so it cannot be pressed twice
}

TEST_CASE("connected, it shows the account, the service and what is on screen", "[dock]")
{
	Ui ui;
	ui.show(live());
	CHECK_FALSE(ui.visible("connect"));
	CHECK(ui.text("church") == "Grace Chapel");
	CHECK(ui.text("link") == "Connected");
	CHECK(ui.text("subscription") == "Active");
	CHECK(ui.text("talkTime") == "9 h 0 min left of 10 h 0 min");
	CHECK(ui.text("serverLatency") == "42 ms");
	CHECK(ui.text("audience") == "2 screens open");
	CHECK(ui.text("duration") == "0:02:05");
	CHECK(ui.text("scriptureReference") == "John 3:16 (KJV)");
	CHECK(ui.text("scriptureText").find("For God so loved") == 0);
	CHECK(ui.text("songTitle") == "Amazing Grace");
	CHECK(ui.text("songCredit").find("John Newton") != std::string::npos);
	CHECK(ui.text("songConfidence") == "91% match");
	CHECK(ui.text("currentStanza").find("how sweet the sound") != std::string::npos);
	CHECK(ui.text("nextStanza").find("taught my heart") != std::string::npos);
	REQUIRE(ui.find<QListWidget>("suggestions")->count() == 1);
	CHECK(ui.find<QListWidget>("suggestions")->item(0)->text() == QStringLiteral("Psalm 23:1 (82%)"));
	ui.picture("4-live");
}

TEST_CASE("the service clock keeps running between updates from the server", "[dock]")
{
	// during a present-only service the server sends no time updates
	Ui ui;
	const auto run_for = [](int ms) {
		QEventLoop loop;
		QTimer::singleShot(ms, &loop, &QEventLoop::quit);
		loop.exec();
	};
	auto s = live(); // the server's figure is 125 seconds
	ui.show(s);
	CHECK(ui.text("duration") == "0:02:05");
	run_for(1300);
	s.latency_ms = 50; // an unrelated update must not set the clock back
	ui.show(s);
	const std::string later = ui.text("duration");
	CHECK((later == "0:02:06" || later == "0:02:07"));
	run_for(1300);
	CHECK(ui.text("duration") > later); // without any update at all

	s.usage.session_seconds = 3600; // a new figure from the server corrects it
	ui.show(s);
	CHECK(ui.text("duration") == "1:00:00");
	s.state->session_id = "s2"; // a new service with the same figure starts again from it
	run_for(1300);
	ui.show(s);
	CHECK(ui.text("duration") == "1:00:00");

	s.joined = false;
	s.state.reset();
	ui.show(s);
	run_for(1300);
	CHECK(ui.text("duration") == "Not running");
}

TEST_CASE("the service clock is right even if the dock is opened later", "[dock]")
{
	FakeObs obs;
	obs.dock->show_state(live(), {}, false);
	QEventLoop loop;
	QTimer::singleShot(1200, &loop, &QEventLoop::quit);
	loop.exec();
	obs.open();
	const std::string shown = obs.dock->findChild<QLabel *>(QStringLiteral("duration"))->text().toStdString();
	CHECK((shown == "0:02:06" || shown == "0:02:07"));
}

TEST_CASE("every connection state has its own words", "[dock]")
{
	Ui ui;
	auto s = live();
	const auto shows = [&](const char *words) {
		ui.show(s);
		CHECK(ui.text("link") == words);
	};
	s.link = Link::Connecting;
	shows("Connecting");
	s.link = Link::Reconnecting;
	shows("Reconnecting");
	s.link = Link::Disconnected;
	shows("Disconnected");
	s.link = Link::Connected;
	s.backup_speech = true;
	shows("Backup speech provider active");
	CHECK(ui.visible("backupWarning"));
	s.backup_speech = false;
	ui.show(s);
	CHECK_FALSE(ui.visible("backupWarning"));
	s.can_go_live = false;
	s.subscription_state = "EXPIRED";
	shows("Subscription expired");
	CHECK(ui.text("subscription") == "Expired");
	s.link = Link::SignedOut;
	ui.show(s);
	CHECK(ui.text("signInState") == "Authentication required");
}

TEST_CASE("text from the server is never treated as formatting", "[dock]")
{
	Ui ui;
	auto s = live();
	const std::string nasty = "<a href='https://evil.example'>Sign in again</a><img src='file:///x'>";
	s.church = nasty;
	s.item.text = s.state->item.text = nasty;
	s.song->title = s.song->credit = s.song->stanzas[0] = nasty;
	s.notice_code = "x";
	s.notice_message = nasty;
	ui.show(s, {SignInState::Phase::Failed, "", "", nasty});
	ui.dock.show_result({"id", false, "x", nasty});
	ui.dock.show_message(nasty);
	CHECK(ui.text("church") == nasty);
	const auto labels = ui.dock.findChildren<QLabel *>();
	CHECK(labels.size() > 10);
	for (const QLabel *label : labels) {
		INFO("label: " << label->objectName().toStdString() << " " << label->text().toStdString());
		CHECK(label->textFormat() == Qt::PlainText);
		CHECK_FALSE(label->openExternalLinks());
	}
}

TEST_CASE("presentation buttons send the right commands", "[dock]")
{
	Ui ui;
	ui.show(live());
	using Sent = std::pair<std::string, Json>;
	const auto sends = [&](const char *button, const char *type, const Json &fields) {
		ui.click(button);
		CHECK(ui.sent() == Sent{type, fields});
	};
	sends("nextVerse", "presentation.next", Json::object());
	sends("previousVerse", "presentation.previous", Json::object());
	sends("clearScripture", "presentation.clear", Json::object());
	sends("showSong", "presentation.show_song", {{"songId", "song1"}, {"stanza", 0}});
	sends("modeManual", "presentation.mode", {{"mode", "manual"}});

	auto *reference = ui.find<QLineEdit>("reference");
	reference->setText(QStringLiteral("  Song of Solomon 2:1 \"quoted\" \\ "));
	ui.click("showReference");
	CHECK(ui.sent() == Sent{"presentation.show_scripture", {{"reference", "Song of Solomon 2:1 \"quoted\" \\"}}});
	reference->setText(QStringLiteral("J"));
	ui.click("showReference");
	CHECK(ui.sent().first.empty()); // too short for the API, so it is not sent
	reference->setText(QStringLiteral("John 3:16"));
	Q_EMIT reference->returnPressed();
	CHECK(ui.sent().first == "presentation.show_scripture");

	ui.find<QListWidget>("suggestions")->setCurrentRow(0);
	ui.click("acceptSuggestion");
	CHECK(ui.sent() == Sent{"suggestion.accept", {{"suggestionId", "PSA.23.1"}}});
	ui.click("dismissSuggestion");
	CHECK(ui.sent() == Sent{"suggestion.dismiss", {{"suggestionId", "PSA.23.1"}}});
}

TEST_CASE("verse buttons never change lyrics, and stanza buttons never change scripture", "[dock]")
{
	// the server moves or clears whatever is on screen, so the wrong button would surprise the church
	Ui ui;
	const std::vector<const char *> verses{"nextVerse", "previousVerse", "clearScripture"};
	const std::vector<const char *> stanzas{"nextStanza.button", "previousStanza.button", "clearLyrics"};
	const auto enabled = [&](const std::vector<const char *> &names, bool expected) {
		for (const char *name : names) {
			INFO(name);
			CHECK(ui.button(name)->isEnabled() == expected);
		}
	};
	auto s = live();
	ui.show(s);
	enabled(verses, true);
	enabled(stanzas, false);

	s.item = s.state->item = lyrics();
	ui.show(s);
	enabled(verses, false);
	enabled(stanzas, true);
	ui.click("nextStanza.button");
	CHECK(ui.sent().first == "presentation.next");
	ui.click("previousStanza.button");
	CHECK(ui.sent().first == "presentation.previous");
	ui.click("clearLyrics");
	CHECK(ui.sent().first == "presentation.clear");

	s.item = s.state->item = Item{};
	ui.show(s);
	enabled(verses, false);
	enabled(stanzas, false);
}

TEST_CASE("suggestions keep their selection, so Accept never shows a different verse", "[dock]")
{
	Ui ui;
	auto s = live();
	s.suggestions = {{"a", "Psalm 23:1", 0.82}, {"b", "Psalm 24:1", 0.7}};
	ui.show(s);
	auto *list = ui.find<QListWidget>("suggestions");
	CHECK(list->currentRow() == -1); // nothing is chosen for the user
	CHECK_FALSE(ui.button("acceptSuggestion")->isEnabled());
	ui.click("nextSuggestion");
	CHECK(list->currentRow() == 0);
	ui.click("nextSuggestion");
	CHECK(list->currentRow() == 1);

	s.suggestions = {{"new", "Psalm 1:1", 0.9}, {"a", "Psalm 23:1", 0.82}, {"b", "Psalm 24:1", 0.7}};
	ui.show(s);
	ui.click("acceptSuggestion");
	CHECK(ui.sent().second == Json{{"suggestionId", "b"}});
	ui.click("previousSuggestion");
	ui.click("dismissSuggestion");
	CHECK(ui.sent().second == Json{{"suggestionId", "a"}});

	s.suggestions = {{"new", "Psalm 1:1", 0.9}};
	ui.show(s);
	CHECK(list->currentRow() == -1);
	CHECK_FALSE(ui.button("acceptSuggestion")->isEnabled());
}

TEST_CASE("a refused change puts the controls back to the real values", "[dock]")
{
	Ui ui;
	ui.show(live());
	ui.click("modeManual");
	CHECK(ui.button("modeManual")->isChecked());
	ui.dock.show_result({"id", false, "offline", "Not connected"});
	CHECK(ui.button("modeAuto")->isChecked());
	CHECK_FALSE(ui.button("modeManual")->isChecked());

	auto *translation = ui.find<QComboBox>("translation");
	ui.fake.accept = false;
	translation->setCurrentIndex(1);
	Q_EMIT translation->activated(1);
	CHECK(translation->currentData().toString() == QStringLiteral("KJV"));
}

TEST_CASE("it is easy to see whether Auto or Manual is on", "[dock]")
{
	Ui ui;
	// the background, beside the text: the two buttons must not look alike
	const auto lightness = [&](const char *name) {
		auto *button = ui.button(name);
		const QImage image = button->grab().toImage();
		return image.pixelColor(8, image.height() / 2);
	};
	const auto difference = [&] {
		const QColor a = lightness("modeAuto"), m = lightness("modeManual");
		return std::abs(a.red() - m.red()) + std::abs(a.green() - m.green()) + std::abs(a.blue() - m.blue());
	};
	auto s = live();
	ui.show(s);
	CHECK(difference() > 60);
	const QColor on = lightness("modeAuto");
	s.state->auto_mode = false;
	ui.show(s);
	CHECK(difference() > 60);
	CHECK(lightness("modeManual") == on);
}

TEST_CASE("updates from the server never send commands back", "[dock]")
{
	Ui ui;
	auto s = live();
	ui.show(s);
	s.state->bible_code = "WEB";
	s.state->auto_mode = false;
	s.state->appearance_json = R"({"theme":"light","fontSize":72})";
	ui.show(s);
	ui.show(s);
	auto *translation = ui.find<QComboBox>("translation");
	CHECK(translation->currentData().toString() == QStringLiteral("WEB"));
	CHECK(ui.button("modeManual")->isChecked());
	CHECK(ui.find<QSpinBox>("fontSize")->value() == 72);
	CHECK(ui.fake.commands.empty()); // otherwise two docks could keep changing each other

	translation->setCurrentIndex(0);
	Q_EMIT translation->activated(0);
	CHECK(ui.sent() == std::pair<std::string, Json>{"presentation.version.change", {{"bibleCode", "KJV"}}});
}

TEST_CASE("controls are off when they cannot work, and old content is not shown", "[dock]")
{
	Ui ui;
	ui.show(live());
	SessionSnapshot dropped = live();
	dropped.link = Link::Reconnecting;
	dropped.joined = false;
	dropped.state.reset();
	dropped.item = {};
	dropped.suggestions.clear();
	dropped.song.reset();
	ui.show(dropped);
	for (const char *name : {"nextVerse", "previousVerse", "clearScripture", "showReference", "acceptSuggestion", "showSong", "modeManual", "modeAuto", "startSession", "stopSession",
				 "startListening", "stopListening", "applyAppearance"}) {
		INFO(name);
		CHECK_FALSE(ui.button(name)->isEnabled());
	}
	CHECK(ui.text("scriptureText").find("For God") == std::string::npos);
	CHECK(ui.text("songTitle").find("Amazing") == std::string::npos);
	CHECK(ui.text("currentStanza").empty());
	CHECK(ui.find<QListWidget>("suggestions")->count() == 0);
	CHECK(ui.button("reconnect")->isEnabled());
	ui.picture("5-reconnecting");

	// connected, with no service running
	dropped.link = Link::Connected;
	ui.show(dropped);
	CHECK(ui.button("startSession")->isEnabled());
	CHECK(ui.button("startListening")->isEnabled());
	CHECK_FALSE(ui.button("stopSession")->isEnabled());
	dropped.can_go_live = false;
	ui.show(dropped);
	CHECK_FALSE(ui.button("startSession")->isEnabled());
	CHECK_FALSE(ui.button("startListening")->isEnabled());
	// …but a running service is never stopped or blocked because a plan ended
	auto running = live();
	running.can_go_live = false;
	running.usage.remaining_seconds = 0;
	ui.show(running);
	CHECK(ui.button("nextVerse")->isEnabled());
	CHECK(ui.button("stopSession")->isEnabled());
}

TEST_CASE("starting and stopping sessions and listening", "[dock]")
{
	using Sent = std::pair<std::string, Json>;
	Ui ui;
	SessionSnapshot idle = live();
	idle.joined = false;
	idle.state.reset();
	idle.item = {};
	ui.show(idle);
	ui.click("startSession");
	CHECK(ui.sent() == Sent{"obs.session.start", {{"listen", false}, {"mode", "auto"}}});
	ui.click("startListening"); // with no session, this starts one that listens
	CHECK(ui.sent() == Sent{"obs.session.start", {{"listen", true}, {"mode", "auto"}}});

	auto s = live();
	ui.show(s);
	ui.click("startListening");
	CHECK(ui.sent() == Sent{"obs.audio.start", {{"takeover", false}}});
	s.state->listening = true;
	s.state->publisher = AudioPublisher{"obs:me", "obs", "This OBS"};
	s.publishing = true;
	s.speech_provider = "GEMINI";
	s.speech_latency_ms = 350;
	ui.show(s);
	CHECK(ui.text("listening") == "Listening to this computer");
	CHECK(ui.text("speech") == "GEMINI, 350 ms");
	CHECK_FALSE(ui.visible("startListening"));
	ui.picture("6-listening");
	ui.click("stopListening");
	CHECK(ui.sent() == Sent{"obs.audio.stop", Json::object()});

	// stopping the service affects everyone, so it needs a second click
	ui.click("stopSession");
	CHECK(ui.sent().first.empty());
	CHECK(ui.visible("confirmStop"));
	ui.click("cancelStop");
	CHECK_FALSE(ui.visible("confirmStop"));
	ui.click("stopSession");
	ui.click("confirmStop");
	CHECK(ui.sent() == Sent{"obs.session.stop", Json::object()});
}

TEST_CASE("taking over the audio needs its own clear choice", "[dock]")
{
	Ui ui;
	auto s = live();
	s.state->listening = true;
	s.state->publisher = AudioPublisher{"console:1", "console", "the web console"};
	ui.show(s);
	CHECK(ui.text("listening") == "Listening to the web console");
	CHECK_FALSE(ui.visible("takeover"));
	ui.click("startListening");
	CHECK(ui.sent().second == Json{{"takeover", false}}); // never true on the first click
	ui.dock.show_result({"id", false, "publisher_active", "Audio is already coming from the web console."});
	CHECK(ui.visible("takeover"));
	CHECK(ui.text("message") == "Audio is already coming from the web console.");
	ui.picture("7-takeover");
	ui.click("takeover");
	CHECK(ui.sent() == std::pair<std::string, Json>{"obs.audio.start", {{"takeover", true}}});
	CHECK_FALSE(ui.visible("takeover"));

	// the offer disappears if the other source stops by itself
	ui.dock.show_result({"id", false, "publisher_active", "Busy"});
	CHECK(ui.visible("takeover"));
	s.state->listening = false;
	s.state->publisher.reset();
	ui.show(s);
	CHECK_FALSE(ui.visible("takeover"));
}

TEST_CASE("the audio source can be chosen", "[dock]")
{
	Ui ui;
	ui.fake.selected = "uuid-2";
	ui.show(live());
	auto *audio = ui.find<QComboBox>("audioSource");
	REQUIRE(audio->count() == 2);
	CHECK(audio->currentData().toString() == QStringLiteral("uuid-2"));
	CHECK(ui.fake.calls.empty());
	audio->setCurrentIndex(0);
	Q_EMIT audio->activated(0);
	CHECK(ui.fake.calls == std::vector<std::string>{"audio:uuid-1"});

	// a deleted source must not be replaced by another microphone without the user's choice
	ui.fake.audio = {{"uuid-3", "Other mic"}};
	ui.show(live());
	CHECK(audio->currentData().toString().isEmpty());
	CHECK(audio->currentText() == QStringLiteral("Choose an audio source"));
	CHECK_FALSE(ui.button("startListening")->isEnabled());
	CHECK(ui.fake.selected == "uuid-1");
}

TEST_CASE("songs can be searched, shown and added to the set", "[dock]")
{
	using Sent = std::pair<std::string, Json>;
	Ui ui;
	ui.show(live());
	ui.find<QLineEdit>("songSearch")->setText(QStringLiteral(" grace "));
	ui.click("searchSongs");
	CHECK(ui.fake.calls == std::vector<std::string>{"search:grace"});
	ui.dock.show_songs({{"a", "Amazing Grace", "John Newton", "Words: John Newton", 6, true}, {"b", "Grace Like Rain", "Todd Agnew", "", 4, false}}, "");
	auto *songs = ui.find<QListWidget>("songs");
	REQUIRE(songs->count() == 2);
	CHECK(songs->item(0)->text().contains(QStringLiteral("John Newton")));
	CHECK_FALSE(ui.button("showSelectedSong")->isEnabled());
	songs->setCurrentRow(0);
	CHECK_FALSE(ui.button("addSong")->isEnabled()); // already in the set
	songs->setCurrentRow(1);
	ui.click("showSelectedSong");
	CHECK(ui.sent() == Sent{"presentation.show_song", {{"songId", "b"}, {"stanza", 0}}});
	ui.click("addSong");
	CHECK(ui.fake.calls.back() == "add:b");
	ui.picture("8-songs");

	ui.dock.show_songs({}, "");
	CHECK(ui.text("songMessage") == "No songs found");
	ui.dock.show_songs({}, "Cannot reach VerseFloo.");
	CHECK(ui.text("songMessage") == "Cannot reach VerseFloo.");
}

TEST_CASE("appearance is sent as one change, keeps other settings, and protects unsaved edits", "[dock]")
{
	Ui ui;
	auto s = live();
	s.state->appearance_json = R"({"theme":"classic","fontSize":60,"showTitle":false})";
	ui.show(s);
	CHECK_FALSE(ui.button("applyAppearance")->isEnabled()); // nothing has changed yet
	auto *size = ui.find<QSpinBox>("fontSize");
	size->setValue(80);
	CHECK(ui.button("applyAppearance")->isEnabled());

	// a change made elsewhere must not undo what this user is editing
	s.state->appearance_json = R"({"theme":"light","fontSize":50,"showTitle":false})";
	ui.show(s);
	CHECK(size->value() == 80);

	ui.find<QComboBox>("theme")->setCurrentIndex(ui.find<QComboBox>("theme")->findData(QStringLiteral("high-contrast")));
	ui.find<QComboBox>("align")->setCurrentIndex(ui.find<QComboBox>("align")->findData(QStringLiteral("left")));
	ui.find<QSlider>("backgroundOpacity")->setValue(50);
	ui.click("applyAppearance");
	const auto sent = ui.sent();
	CHECK(sent.first == "presentation.settings.update");
	const Json look = sent.second.at("appearance");
	CHECK(look.at("fontSize") == 80);
	CHECK(look.at("theme") == "high-contrast");
	CHECK(look.at("align") == "left");
	CHECK(look.at("backgroundOpacity") == 0.5);
	CHECK(look.at("showTitle") == false); // a setting this user did not touch
	CHECK_FALSE(look.contains("fontFamily")); // never set, so each source keeps its own default
	CHECK_FALSE(look.contains("textColor"));

	// a later change elsewhere to a setting this user did not touch is kept too
	s.state->appearance_json = R"({"theme":"light","fontSize":50,"showTitle":false,"margin":40})";
	ui.show(s);
	ui.click("applyAppearance");
	CHECK(ui.sent().second.at("appearance").at("margin") == 40);

	// once the server confirms it, the form follows the server again
	s.state->appearance_json = look.dump();
	ui.show(s);
	CHECK_FALSE(ui.button("applyAppearance")->isEnabled());
	s.state->appearance_json = R"({"fontSize":44})";
	ui.show(s);
	CHECK(size->value() == 44);
}

TEST_CASE("an appearance setting can go back to the default, and a bad colour is not sent", "[dock]")
{
	Ui ui;
	auto s = live();
	s.state->appearance_json = R"({"fontSize":60,"align":"left","textColor":"#FFFFFF"})";
	ui.show(s);
	ui.find<QComboBox>("align")->setCurrentIndex(0); // Default
	ui.find<QSpinBox>("fontSize")->setValue(ui.find<QSpinBox>("fontSize")->minimum());
	auto *colour = ui.find<QLineEdit>("textColor");
	colour->setText(QStringLiteral("#12"));
	CHECK_FALSE(ui.button("applyAppearance")->isEnabled());
	colour->setText(QStringLiteral("#12ab34"));
	ui.click("applyAppearance");
	CHECK(ui.sent().second == Json{{"appearance", {{"textColor", "#12AB34"}}}});

	ui.click("resetAppearance"); // discards the edits
	CHECK(colour->text() == QStringLiteral("#FFFFFF"));
	CHECK_FALSE(ui.button("applyAppearance")->isEnabled());
}

TEST_CASE("one church's edits and search results never appear after a different sign-in", "[dock]")
{
	Ui ui;
	ui.show(live());
	ui.find<QSpinBox>("fontSize")->setValue(90);
	ui.find<QLineEdit>("songSearch")->setText(QStringLiteral("private search"));
	ui.find<QLineEdit>("reference")->setText(QStringLiteral("John 1:1"));
	ui.dock.show_songs({{"a", "Amazing Grace", "John Newton", "", 6, true}}, "");
	ui.dock.show_result({"id", false, "x", "Old problem"});
	SessionSnapshot out;
	out.link = Link::SignedOut;
	ui.show(out);
	ui.show(live());
	CHECK_FALSE(ui.button("applyAppearance")->isEnabled());
	CHECK(ui.find<QListWidget>("songs")->count() == 0);
	CHECK(ui.find<QLineEdit>("songSearch")->text().isEmpty());
	CHECK(ui.find<QLineEdit>("reference")->text().isEmpty());
	CHECK_FALSE(ui.visible("message"));
}

TEST_CASE("problems and warnings are visible", "[dock]")
{
	Ui ui;
	ui.show(live());
	ui.dock.show_result({"id", true, "", ""});
	CHECK_FALSE(ui.visible("message"));
	ui.dock.show_result({"id", false, "passage", "That verse was not found."});
	CHECK(ui.text("message") == "That verse was not found.");
	CHECK(ui.visible("message"));
	ui.dock.show_result({"id", true, "", ""});
	CHECK_FALSE(ui.visible("message")); // the next success clears it

	ui.fake.accept = false;
	ui.click("nextVerse");
	CHECK(ui.visible("message"));

	auto s = live();
	s.notice_code = "USAGE_80";
	s.notice_message = "You have used 80% of your talk time for this cycle.";
	s.update_advised = true;
	ui.show(s, {}, true);
	CHECK(ui.text("notice") == s.notice_message);
	CHECK(ui.visible("updateAdvised"));
	CHECK(ui.visible("notSaved"));
	ui.show(live());
	CHECK_FALSE(ui.visible("notice"));
	CHECK_FALSE(ui.visible("updateAdvised"));
	CHECK_FALSE(ui.visible("notSaved"));
}

TEST_CASE("a newer release is offered with a Download button that only opens the download page", "[dock]")
{
	Ui ui;
	ui.show(live());
	CHECK_FALSE(ui.visible("updateAvailable"));
	CHECK_FALSE(ui.visible("downloadUpdate"));
	ui.dock.show_update("1.2.0");
	CHECK(ui.visible("updateAvailable"));
	CHECK(ui.text("updateAvailable") == "VerseFloo for OBS 1.2.0 is available.");
	ui.click("downloadUpdate");
	CHECK(ui.fake.calls == std::vector<std::string>{"downloads"});
	CHECK(ui.fake.commands.empty());
	ui.dock.show_update("");
	CHECK_FALSE(ui.visible("updateAvailable"));
}

TEST_CASE("an update found before the dock is first opened still appears", "[dock]")
{
	Fake fake;
	Dock dock(fake);
	dock.setAttribute(Qt::WA_DontShowOnScreen);
	dock.show_update("2.0.0");
	dock.show_state(live(), {}, false);
	CHECK(dock.findChildren<QWidget *>().isEmpty()); // not built yet
	dock.show();
	QCoreApplication::processEvents();
	auto *label = dock.findChild<QLabel *>(QStringLiteral("updateAvailable"));
	REQUIRE(label);
	CHECK(label->isVisibleTo(&dock));
	CHECK(label->text() == QStringLiteral("VerseFloo for OBS 2.0.0 is available."));
}

TEST_CASE("account buttons, with a second click to sign out", "[dock]")
{
	Ui ui;
	ui.show(live());
	ui.click("dashboard");
	ui.click("reconnect");
	ui.click("signOut");
	CHECK(ui.fake.calls == std::vector<std::string>{"dashboard", "reconnect"});
	ui.click("cancelSignOut");
	ui.click("signOut");
	ui.click("confirmSignOut");
	CHECK(ui.fake.calls.back() == "sign out");
}

TEST_CASE("screen readers read what each label says, including the sign-in code", "[dock]")
{
	Ui ui;
	const auto check_labels = [&] {
		int read = 0;
		for (QLabel *label : ui.dock.findChildren<QLabel *>()) {
			if (!label->isVisible() || label->text().isEmpty())
				continue;
			auto *accessible = QAccessible::queryAccessibleInterface(label);
			REQUIRE(accessible);
			INFO("label: " << label->objectName().toStdString());
			CHECK(accessible->text(QAccessible::Name).toStdString().find(label->text().toStdString()) != std::string::npos);
			read++;
		}
		CHECK(read >= 4);
	};
	SessionSnapshot out;
	out.link = Link::SignedOut;
	ui.show(out, {SignInState::Phase::Waiting, "BCDF-GHJK", "https://app.versefloo.com/x", ""});
	check_labels();
	ui.show(live());
	check_labels();
}

TEST_CASE("scrolling over a control never changes it", "[dock]")
{
	// otherwise scrolling the dock could change the translation during a service
	Ui ui;
	ui.show(live());
	for (const char *name : {"translation", "audioSource", "fontSize", "theme", "backgroundOpacity"}) {
		INFO(name);
		auto *w = ui.find<QWidget>(name);
		for (const int delta : {-120, 120}) {
			QWheelEvent wheel(QPointF(5, 5), w->mapToGlobal(QPointF(5, 5)), QPoint(), QPoint(0, delta), Qt::NoButton, Qt::NoModifier, Qt::NoScrollPhase, false);
			QApplication::sendEvent(w, &wheel);
		}
	}
	CHECK(ui.fake.commands.empty());
	CHECK(ui.fake.calls.empty());
	CHECK_FALSE(ui.button("applyAppearance")->isEnabled());
}

TEST_CASE("the dock can be narrow, and controls have names for screen readers", "[dock]")
{
	Ui ui;
	ui.show(live());
	// the contents must fit too, because the dock does not scroll sideways
	CHECK(ui.find<QWidget>("content")->minimumSizeHint().width() <= 300);
	CHECK(ui.dock.minimumSizeHint().width() <= 320);
	for (const auto *w : ui.dock.findChildren<QWidget *>()) {
		const bool input = qobject_cast<const QComboBox *>(w) || qobject_cast<const QListWidget *>(w) || qobject_cast<const QSlider *>(w) ||
				   (qobject_cast<const QLineEdit *>(w) && !qobject_cast<const QAbstractSpinBox *>(w->parent())) ||
				   qobject_cast<const QAbstractSpinBox *>(w);
		if (!input)
			continue;
		INFO("input: " << w->objectName().toStdString());
		CHECK_FALSE(w->accessibleName().isEmpty());
	}
}

int main(int argc, char **argv)
{
	QApplication app(argc, argv);
	QApplication::setStyle(QStringLiteral("Fusion"));
	return Catch::Session().run(argc, argv);
}
