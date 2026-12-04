// SPDX-License-Identifier: GPL-2.0-or-later
#include "dock/controller.hpp"

#include <atomic>
#include <chrono>
#include <cstdint>
#include <exception>
#include <thread>
#include <utility>

#include <QMetaObject>
#include <QObject>
#include <QPointer>

#include "api/releases.hpp"
#include "session/message_queue.hpp"

namespace versefloo {

using namespace std::chrono_literals;

namespace {
constexpr const char *kDashboard = "https://app.versefloo.com/";
/// The official download page. Updates are only ever offered there, never installed by the plugin.
constexpr const char *kDownloads = "https://versefloo.com/obs";
constexpr auto kRequestTimeout = 10s;
constexpr const char *kBusy = "VerseFloo is still busy. Please try again in a moment.";

/// Runs jobs one at a time, in order, on its own thread.
class Worker {
public:
	Worker() : thread_([this] { run(); }) {}
	~Worker() { finish(); }
	Worker(const Worker &) = delete;
	Worker &operator=(const Worker &) = delete;

	/// False when too many jobs are waiting.
	bool post(std::function<void()> job) { return jobs_.try_push(std::move(job)); }
	/// Runs the jobs already waiting, then ends the thread.
	void finish()
	{
		jobs_.close();
		if (thread_.joinable())
			thread_.join();
	}

private:
	void run()
	{
		while (auto job = jobs_.pop()) {
			try {
				(*job)();
			} catch (const std::exception &) {
				// an exception must not end OBS
			}
		}
	}

	MessageQueue<std::function<void()>> jobs_{16};
	std::thread thread_; // last, because it uses the queue as soon as it starts
};
} // namespace

struct DockController::Impl {
	const Endpoint api;
	const std::shared_ptr<SignIn> sign_in;
	SessionManager &manager;
	const DockHost host;

	/* main thread only */
	QPointer<Dock> dock;
	uint64_t shown_account = 0;
	std::string last_search;

	/* any thread */
	std::atomic<bool> stopping{false};
	std::atomic<bool> refresh_waiting{false};
	std::atomic<uint64_t> newest_search{0};

	/// Runs queued calls on the main thread. Destroying it drops any that are still waiting, so it must be
	/// destroyed after everything below, which can add more.
	QObject context;
	Worker account_jobs; ///< Sign-in and sign-out can wait for about a second.
	Worker song_jobs;    ///< Separate, so a slow search cannot delay signing out.
	Subscription on_snapshot, on_result, on_sign_in; // last, so they end first

	Impl(Endpoint a, std::shared_ptr<SignIn> s, SessionManager &m, DockHost h)
		: api(std::move(a)),
		  sign_in(std::move(s)),
		  manager(m),
		  host(std::move(h))
	{
		on_snapshot = manager.on_change([this](const SnapshotPtr &) { refresh(); });
		on_sign_in = sign_in->on_change([this](const SignInState &) { refresh(); });
		on_result = manager.on_result([this](const CommandResult &result) {
			on_main([this, result] {
				if (dock)
					dock->show_result(result);
			});
		});
	}

	~Impl()
	{
		on_snapshot.reset();
		on_result.reset();
		on_sign_in.reset();
		stopping = true; // ends a request that is still waiting
		song_jobs.finish();
		account_jobs.finish();
	}

	template<typename F> void on_main(F f) { QMetaObject::invokeMethod(&context, std::move(f), Qt::QueuedConnection); }

	/// Many changes close together cause only one refresh, which shows the latest state.
	void refresh()
	{
		if (refresh_waiting.exchange(true))
			return;
		on_main([this] {
			refresh_waiting = false; // first, so a change from now on queues another refresh
			show();
		});
	}

	void show()
	{
		if (!dock)
			return;
		if (const uint64_t account = sign_in->account(); account != shown_account) {
			shown_account = account;
			last_search.clear();
			newest_search++; // replies for the old account are no longer wanted
			dock->forget_account();
		}
		dock->show_state(*manager.snapshot(), sign_in->state(), sign_in->not_saved());
	}

	void say(const char *text)
	{
		if (dock)
			dock->show_message(text);
	}

	/// The token to use for `account`, or nothing if it has none or is no longer the current account.
	std::optional<std::string> token_for(uint64_t account) const
	{
		auto token = sign_in->current_token();
		if (!token || token->account != account)
			return std::nullopt;
		return std::move(token->value);
	}

	void search(const std::string &text)
	{
		last_search = text;
		const uint64_t number = ++newest_search;
		const uint64_t account = sign_in->account();
		const bool queued = song_jobs.post([this, text, number, account] {
			if (stopping || number != newest_search)
				return;
			SongSearch found{{}, "VerseFloo is checking your sign-in. Try again in a moment."};
			if (const auto token = token_for(account))
				found = versefloo::search_songs(api, *token, text, kRequestTimeout, stopping);
			on_main([this, found = std::move(found), number, account] {
				if (dock && number == newest_search && account == sign_in->account())
					dock->show_songs(found.songs, found.error);
			});
		});
		if (!queued && dock)
			dock->show_songs({}, kBusy);
	}

	void add(const std::string &id)
	{
		const uint64_t account = sign_in->account();
		const bool queued = song_jobs.post([this, id, account] {
			if (stopping)
				return;
			std::string error = "VerseFloo is checking your sign-in. Try again in a moment.";
			if (const auto token = token_for(account))
				error = add_song_to_set(api, *token, id, kRequestTimeout, stopping);
			on_main([this, error = std::move(error), account] {
				if (!dock || account != sign_in->account())
					return;
				if (error.empty())
					search(last_search); // shows that it is now in the set
				else
					dock->show_songs({}, error); // the list stays as it is
			});
		});
		if (!queued && dock)
			dock->show_songs({}, kBusy);
	}
};

DockController::DockController(Endpoint api, std::shared_ptr<SignIn> sign_in, SessionManager &manager, DockHost host)
	: impl_(std::make_unique<Impl>(std::move(api), std::move(sign_in), manager, std::move(host)))
{
}

DockController::~DockController() = default;

Dock *DockController::create_dock()
{
	impl_->dock = new Dock(*this);
	impl_->shown_account = impl_->sign_in->account();
	impl_->show();
	// once per OBS start; a failed check is not shown and is tried again next time
	impl_->song_jobs.post([m = impl_.get()] {
		const UpdateCheck update = check_for_update(m->api, m->sign_in->client_info(), kRequestTimeout, m->stopping);
		if (!update.version.empty())
			m->on_main([m, version = update.version] {
				if (m->dock)
					m->dock->show_update(version);
			});
	});
	return impl_->dock;
}

void DockController::refresh()
{
	impl_->refresh();
}

void DockController::connect_account()
{
	const bool queued = impl_->account_jobs.post([m = impl_.get()] {
		if (!m->stopping)
			m->sign_in->begin();
	});
	if (!queued)
		impl_->say(kBusy);
}

void DockController::cancel_connect()
{
	if (!impl_->account_jobs.post([m = impl_.get()] { m->sign_in->cancel(); }))
		impl_->say(kBusy);
}

void DockController::open_sign_in_page()
{
	const SignInState state = impl_->sign_in->state();
	// SignIn already checked the address; this is the last point before the operating system opens it
	if (state.phase == SignInState::Phase::Waiting && is_sign_in_page(state.url, impl_->api))
		impl_->host.open_url(QUrl(QString::fromStdString(state.url), QUrl::StrictMode));
}

void DockController::open_dashboard()
{
	impl_->host.open_url(QUrl(QString::fromLatin1(kDashboard)));
}

void DockController::open_downloads()
{
	impl_->host.open_url(QUrl(QString::fromLatin1(kDownloads)));
}

void DockController::sign_out()
{
	const bool queued = impl_->account_jobs.post([m = impl_.get()] {
		m->sign_in->sign_out();
		m->manager.reconnect(); // closes the connection and clears the screen, even with no internet
	});
	if (!queued)
		impl_->say(kBusy);
}

void DockController::reconnect()
{
	impl_->manager.reconnect();
}

bool DockController::command(const std::string &type, const std::string &fields)
{
	return impl_->manager.command(type, fields);
}

void DockController::search_songs(const std::string &text)
{
	impl_->search(text);
}

void DockController::add_song(const std::string &id)
{
	impl_->add(id);
}

std::vector<AudioChoice> DockController::audio_choices()
{
	return impl_->host.audio_choices();
}

std::string DockController::selected_audio()
{
	return impl_->host.selected_audio();
}

void DockController::select_audio(const std::string &id)
{
	impl_->host.select_audio(id);
}

} // namespace versefloo
