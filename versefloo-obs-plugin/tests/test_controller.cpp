// SPDX-License-Identifier: GPL-2.0-or-later
// The dock with the real controller, sign-in, session manager and Qt event loop, against the mock API
// (tests/mock_server.py). Nothing is saved on this computer, and no browser is opened.
#include <catch2/catch_test_macros.hpp>

#include <atomic>
#include <chrono>
#include <cstdlib>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#include <QAbstractButton>
#include <QCoreApplication>
#include <QEventLoop>
#include <QLabel>
#include <QLineEdit>
#include <QListWidget>
#include <QPointer>

#include <nlohmann/json.hpp>

#include "api/http.hpp"
#include "dock/controller.hpp"

using namespace versefloo;
using namespace std::chrono_literals;
using Json = nlohmann::json;
using Clock = std::chrono::steady_clock;

namespace {
std::string mock_url()
{
	const char *port = std::getenv("VERSEFLOO_MOCK_PORT");
	return "http://127.0.0.1:" + std::string(port ? port : "");
}

Endpoint mock()
{
	const auto e = parse_endpoint(mock_url());
	REQUIRE(e);
	return *e;
}

int server_count(const std::string &key)
{
	static const std::atomic<bool> run{false};
	const auto reply = http_request(mock(), "GET", "/auth-log", "", std::nullopt, 5s, run);
	return Json::parse(reply.body).value(key, 0);
}

struct Disk {
	std::mutex mutex;
	std::string secret;
	bool empty()
	{
		std::lock_guard lock(mutex);
		return secret.empty();
	}
};

struct MemoryStore : SecureStore {
	std::shared_ptr<Disk> disk;
	explicit MemoryStore(std::shared_ptr<Disk> d) : disk(std::move(d)) {}
	Result load(std::string &out) override
	{
		std::lock_guard lock(disk->mutex);
		out = disk->secret;
		return out.empty() ? Result::Missing : Result::Ok;
	}
	Result save(const std::string &s) override
	{
		std::lock_guard lock(disk->mutex);
		disk->secret = s;
		return Result::Ok;
	}
	Result erase() override
	{
		std::lock_guard lock(disk->mutex);
		disk->secret.clear();
		return Result::Ok;
	}
};

/// Put together the way the plugin does it. The name decides how the mock server behaves.
struct App {
	std::shared_ptr<Disk> disk = std::make_shared<Disk>();
	std::shared_ptr<SignIn> sign_in;
	std::unique_ptr<SessionManager> manager;
	std::vector<std::string> opened;
	std::unique_ptr<DockController> controller;
	QPointer<Dock> dock;

	explicit App(const std::string &name, bool signed_in = false)
	{
		if (signed_in)
			disk->secret = Json{{"v", 1}, {"api", mock_url()}, {"connectionId", "c1"}, {"refreshToken", "rt-" + name + "-1"}}.dump();
		ClientInfo info{name, "windows", "11", "x64", "32.0.0", "1.0.0"};
		sign_in = std::make_shared<SignIn>(mock(), std::make_unique<MemoryStore>(disk), info, SignIn::Options{100ms, 5s});
		manager = std::make_unique<SessionManager>(mock(), sign_in, SessionManager::Options{50ms, 200ms, 5s});
		sign_in->on_signed_in([m = manager.get()] { m->reconnect(); });
		DockHost host;
		host.audio_choices = [] { return std::vector<AudioChoice>{{"uuid-1", "Mic/Aux"}}; };
		host.selected_audio = [] { return std::string("uuid-1"); };
		host.select_audio = [](const std::string &) {};
		host.open_url = [this](const QUrl &url) { opened.push_back(url.toString().toStdString()); };
		controller = std::make_unique<DockController>(mock(), sign_in, *manager, std::move(host));
		dock = controller->create_dock();
		dock->setAttribute(Qt::WA_DontShowOnScreen); // opens the dock without a window on the desktop
		dock->show();
		manager->start();
	}
	~App()
	{
		delete dock;
		controller.reset();
		sign_in->cancel();
		sign_in->on_signed_in(nullptr);
		manager->stop();
	}

	template<typename T> T *find(const char *name)
	{
		T *w = dock->findChild<T *>(QString::fromLatin1(name));
		INFO("widget: " << name);
		REQUIRE(w);
		return w;
	}
	void click(const char *name)
	{
		auto *button = find<QAbstractButton>(name);
		INFO("button: " << name);
		REQUIRE(button->isEnabled());
		button->click();
	}
	std::string text(const char *name) { return find<QLabel>(name)->text().toStdString(); }
	bool visible(const char *name) { return find<QWidget>(name)->isVisibleTo(dock); }
	bool until(const std::function<bool()> &ready, std::chrono::milliseconds limit = 5s)
	{
		const auto deadline = Clock::now() + limit;
		while (!ready()) {
			if (Clock::now() >= deadline)
				return false;
			QCoreApplication::processEvents(QEventLoop::AllEvents, 20);
			std::this_thread::sleep_for(5ms);
		}
		return true;
	}
	void run_for(std::chrono::milliseconds time)
	{
		until([] { return false; }, time);
	}
	bool connected()
	{
		return until([this] { return text("link") == "Connected" && text("scriptureReference").starts_with("John 3:"); });
	}
	void search(const char *words)
	{
		find<QLineEdit>("songSearch")->setText(QString::fromUtf8(words));
		click("searchSongs");
	}
};
} // namespace

TEST_CASE("Connect Account shows the code, opens the approval page, and can be cancelled", "[controller]")
{
	App app("never");
	REQUIRE(app.until([&] { return app.visible("connect"); }));
	app.click("connect");
	REQUIRE(app.until([&] { return app.text("userCode") == "BCDF-GHJK"; }));
	app.click("openPage");
	CHECK(app.opened == std::vector<std::string>{"http://localhost:3001/integrations/obs/authorize?code=BCDF-GHJK"});

	const auto start = Clock::now();
	app.click("cancelConnect");
	CHECK(Clock::now() - start < 100ms); // OBS's interface must not wait
	REQUIRE(app.until([&] { return app.visible("connect"); }));
	CHECK(app.text("userCode").empty());
	app.controller->open_sign_in_page(); // there is no page to open now
	CHECK(app.opened.size() == 1);
	app.click("connect");
	CHECK(app.until([&] { return app.text("userCode") == "BCDF-GHJK"; }));
}

TEST_CASE("cancelling never makes OBS wait, even while a request is stuck", "[controller]")
{
	App app("stuck"); // the server takes 3 seconds to answer whether it was approved
	REQUIRE(app.until([&] { return app.visible("connect"); }));
	app.click("connect");
	REQUIRE(app.until([&] { return app.text("userCode") == "BCDF-GHJK" && server_count("stuck:poll") == 1; }));
	const auto start = Clock::now();
	app.click("cancelConnect");
	CHECK(Clock::now() - start < 100ms);
	CHECK(app.until([&] { return app.visible("connect"); }));
}

TEST_CASE("an unsafe approval page is never opened", "[controller]")
{
	App app("evil-url");
	REQUIRE(app.until([&] { return app.visible("connect"); }));
	app.click("connect");
	app.run_for(500ms);
	app.controller->open_sign_in_page();
	for (const std::string &url : app.opened)
		CHECK(url.find("evil.example") == std::string::npos);
}

TEST_CASE("a newer release is offered once OBS starts, and Download opens only the official page", "[controller]")
{
	const std::atomic<bool> run{false};
	const auto serve = [&](const nlohmann::json &release) {
		const nlohmann::json set = {{"status", 200}, {"body", {{"release", release}}}};
		REQUIRE(http_request(mock(), "POST", "/set-release", "", set.dump(), 5s, run).status == 200);
	};
	serve({{"version", "9.0.0"}, {"minObsVersion", "32.0.0"}, {"maxObsVersion", nullptr}, {"notes", ""}, {"knownIssues", ""}, {"publishedAt", nullptr}, {"artifacts", nlohmann::json::array()}});
	{
		App app("updates"); // signed out: the check needs no sign-in
		REQUIRE(app.until([&] { return app.visible("updateAvailable"); }));
		CHECK(app.text("updateAvailable") == "VerseFloo for OBS 9.0.0 is available.");
		app.click("downloadUpdate");
		CHECK(app.opened == std::vector<std::string>{"https://versefloo.com/obs"});
	}
	serve(nullptr);
	App current("noupdate");
	current.run_for(500ms);
	CHECK_FALSE(current.visible("updateAvailable"));
}

TEST_CASE("after approval the dock connects, controls the service, and can sign out", "[controller]")
{
	App app("livenow");
	REQUIRE(app.until([&] { return app.visible("connect"); }));
	app.click("connect");
	REQUIRE(app.connected());
	CHECK(app.text("church") == "Grace Chapel");
	CHECK_FALSE(app.disk->empty());
	const std::string before = app.text("scriptureReference");
	app.click("nextVerse");
	CHECK(app.until([&] { return app.text("scriptureReference") != before; }));
	app.find<QLineEdit>("reference")->setText(QStringLiteral("nonsense"));
	app.click("showReference");
	CHECK(app.until([&] { return app.text("message") == "That reference was not recognised."; }));

	const auto start = Clock::now();
	app.click("signOut");
	app.click("confirmSignOut");
	CHECK(Clock::now() - start < 100ms);
	REQUIRE(app.until([&] { return app.visible("connect"); }));
	CHECK(app.text("church").empty());
	CHECK(app.text("scriptureText").empty());
	CHECK(app.until([&] { return app.disk->empty() && server_count("revoke:rt-livenow-1") == 1; }));
}

TEST_CASE("the dock searches for songs and adds them, and only the newest search is shown", "[controller]")
{
	App app("livesongs", true);
	REQUIRE(app.connected());
	auto *songs = app.find<QListWidget>("songs");
	app.search("grace");
	REQUIRE(app.until([&] { return songs->count() == 1; }));
	CHECK(songs->item(0)->text().startsWith(QStringLiteral("Found: grace")));

	songs->setCurrentRow(0);
	app.click("addSong");
	CHECK(app.until([&] { return app.find<QAbstractButton>("addSong")->text() == QStringLiteral("Already in Current Set"); }));
	CHECK(songs->item(0)->text().startsWith(QStringLiteral("Found: grace"))); // the same search, refreshed

	const auto start = Clock::now();
	app.search("mock:slow");
	app.search("newest");
	CHECK(Clock::now() - start < 100ms);
	CHECK(app.until([&] { return songs->item(0)->text().startsWith(QStringLiteral("Found: newest")); }));
	app.run_for(300ms);
	CHECK(songs->item(0)->text().startsWith(QStringLiteral("Found: newest")));
}

TEST_CASE("a song search from the last account is never shown to the next one", "[controller]")
{
	App app("liveswitch", true);
	REQUIRE(app.connected());
	app.search("mock:slow"); // answers after 1.5 seconds
	app.run_for(100ms);
	app.click("signOut");
	app.click("confirmSignOut");
	REQUIRE(app.until([&] { return app.visible("connect"); }));
	app.click("connect");
	REQUIRE(app.connected());
	CHECK(server_count("songs-done") == 0); // the old search has not been answered yet
	REQUIRE(app.until([&] { return server_count("songs-done") == 1; }));
	app.run_for(300ms);
	CHECK(app.find<QListWidget>("songs")->count() == 0);
	CHECK(app.find<QLineEdit>("songSearch")->text().isEmpty());
	CHECK_FALSE(app.visible("songMessage"));
}

TEST_CASE("the last account's work is cleared even if the dock never saw it sign out", "[controller]")
{
	App app("livequick", true);
	REQUIRE(app.connected());
	app.find<QLineEdit>("songSearch")->setText(QStringLiteral("private search"));
	app.find<QLineEdit>("reference")->setText(QStringLiteral("John 1:1"));

	// no Qt events run here, as when OBS is busy, so the dock cannot show the signed-out state
	const auto wait_for = [](const std::function<bool()> &ready) {
		const auto deadline = Clock::now() + 5s;
		while (!ready() && Clock::now() < deadline)
			std::this_thread::sleep_for(5ms);
		return ready();
	};
	app.sign_in->sign_out();
	app.manager->reconnect();
	REQUIRE(wait_for([&] { return app.manager->snapshot()->link == Link::SignedOut; }));
	app.sign_in->begin();
	REQUIRE(wait_for([&] { return app.manager->snapshot()->link == Link::Connected; }));
	CHECK(app.find<QLineEdit>("songSearch")->text() == QStringLiteral("private search")); // proves the dock missed it

	REQUIRE(app.connected());
	CHECK(app.until([&] { return app.find<QLineEdit>("songSearch")->text().isEmpty(); }));
	CHECK(app.find<QLineEdit>("reference")->text().isEmpty());
}

TEST_CASE("OBS can delete the dock first, even while updates and searches are still arriving", "[controller]")
{
	for (int i = 0; i < 5; i++) {
		App app("livedelete" + std::to_string(i), true); // a saved token works only once, so each run needs its own
		REQUIRE(app.connected());
		app.search("mock:hang"); // takes 10 seconds, so closing must not wait for it
		for (int n = 0; n < 5; n++)
			app.manager->command("presentation.next");
		app.run_for(std::chrono::milliseconds(i * 10));
		delete app.dock;
		CHECK_FALSE(app.dock);
		for (int n = 0; n < 5; n++)
			app.manager->command("presentation.next");
		app.controller->refresh();
		app.controller->reconnect();
		app.run_for(50ms);
		const auto start = Clock::now();
		app.controller.reset(); // also while the search is still waiting
		CHECK(Clock::now() - start < 3s);
		QCoreApplication::processEvents(); // nothing left in the queue may use it
	}
}

TEST_CASE("a sign-out just before OBS closes still happens", "[controller]")
{
	auto disk = std::make_shared<Disk>();
	{
		App app("liveclose", true);
		disk = app.disk;
		REQUIRE(app.connected());
		app.controller->sign_out();
		delete app.dock;
		app.controller.reset();
		CHECK(disk->empty());
	}
	CHECK(disk->empty());
}
