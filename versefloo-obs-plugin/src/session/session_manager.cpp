// SPDX-License-Identifier: GPL-2.0-or-later
#include "session/session_manager.hpp"

#include <algorithm>
#include <condition_variable>
#include <deque>
#include <exception>
#include <mutex>
#include <optional>
#include <random>
#include <thread>
#include <utility>

#include "websocket/connection.hpp"

namespace versefloo {

using namespace std::chrono_literals;
using Clock = std::chrono::steady_clock;
using std::chrono::milliseconds;

namespace {
constexpr const char *kPath = "/v1/live/ws";
constexpr size_t kMaxMessage = 1024 * 1024;
constexpr size_t kMaxCommands = 50;
constexpr size_t kMaxAudioFrames = 20; ///< 2 seconds.
constexpr milliseconds kLongestWait{250};
constexpr auto kTick = 1s;
constexpr auto kRefreshRetry = 10s;
} // namespace

struct SessionManager::Impl {
	struct Command {
		std::string type;
		std::string fields;
	};

	Impl(Endpoint e, std::shared_ptr<TokenSource> t, Options o)
		: endpoint(std::move(e)),
		  tokens(std::move(t)),
		  options(o),
		  connection(kMaxMessage),
		  backoff(o.first_retry, o.longest_retry, std::random_device{}())
	{
	}

	const Endpoint endpoint;
	const std::shared_ptr<TokenSource> tokens;
	const Options options;

	/* shared between threads */
	std::atomic<bool> stopping{false};
	mutable std::mutex mutex; ///< Held only for moments, and never during network work or callbacks.
	std::condition_variable changed;
	bool running = false;
	bool reconnect_now = false;
	std::deque<Command> commands;
	std::deque<std::vector<uint8_t>> audio;
	SnapshotPtr latest = std::make_shared<const SessionSnapshot>();
	Publisher<SnapshotPtr> snapshots;
	Publisher<CommandResult> results;

	std::mutex lifetime; ///< Makes start() and stop() take turns.
	bool started = false;
	std::thread thread;

	/* used only by the worker, except for connection.wake() */
	ws::Connection connection;
	SessionClient client;
	Backoff backoff;
	std::deque<std::string> unsent;
	bool need_refresh = false;
	bool tried_refresh = false; ///< Since the last successful connection, so a refused token is not refreshed in a loop.
	std::optional<Clock::time_point> refresh_again_at;

	SnapshotPtr current() const
	{
		std::lock_guard lock(mutex);
		return latest;
	}

	/// Publishes the snapshot if it changed. The optional arguments replace what the client reports.
	void publish(std::optional<Link> link = std::nullopt, const char *notice_code = nullptr, const char *notice = nullptr)
	{
		SessionSnapshot next = client.snapshot();
		if (link)
			next.link = *link;
		if (notice_code) {
			next.notice_code = notice_code;
			next.notice_message = notice;
		}
		SnapshotPtr updated;
		{
			std::lock_guard lock(mutex);
			if (!next.publishing)
				audio.clear(); // never send old audio later
			if (*latest == next)
				return;
			updated = latest = std::make_shared<const SessionSnapshot>(std::move(next));
		}
		snapshots.publish(updated);
	}

	void publish_results()
	{
		for (const auto &result : client.take_results())
			results.publish(result);
	}

	void refuse(const std::deque<Command> &refused)
	{
		for (size_t i = 0; i < refused.size(); i++)
			results.publish({"", false, "not_connected", "VerseFloo is not connected. Try again when it is connected."});
	}

	bool reconnect_requested() const
	{
		std::lock_guard lock(mutex);
		return reconnect_now;
	}

	/// Waits for the time given, or until stop() or reconnect(). With no time, it waits for one of those.
	void wait(std::optional<milliseconds> time)
	{
		const auto deadline = Clock::now() + time.value_or(0ms);
		std::unique_lock lock(mutex);
		const auto woken = [this] { return stopping.load() || reconnect_now || !commands.empty(); };
		while (!stopping && !reconnect_now) {
			if (!time)
				changed.wait(lock, woken);
			else if (!changed.wait_until(lock, deadline, woken))
				return;
			const auto offline = std::exchange(commands, {});
			lock.unlock();
			refuse(offline);
			lock.lock();
		}
	}

	void run()
	{
		while (!stopping) {
			try {
				attempt();
			} catch (const std::exception &) {
				// an exception here would end OBS, for example when memory runs out
				connection.close(1011);
				ended(1006);
				publish();
				wait(backoff.next());
			}
		}
		connection.close(1001);
		client.on_close(1006);
		publish_results();
		std::deque<Command> left;
		{
			std::lock_guard lock(mutex);
			running = false;
			left = std::exchange(commands, {});
		}
		refuse(left);
		publish(Link::Disconnected);
	}

	CloseAction ended(uint16_t code)
	{
		unsent.clear();
		refresh_again_at.reset();
		const CloseAction action = client.on_close(code);
		publish_results();
		return action;
	}

	/// One try: get a token, connect, and stay connected for as long as possible.
	void attempt()
	{
		{
			std::lock_guard lock(mutex);
			reconnect_now = false; // we are about to connect anyway
		}
		std::string token;
		const bool refresh = std::exchange(need_refresh, false);
		const auto status = tokens->get(token, refresh, stopping);
		if (stopping)
			return;
		if (status == TokenSource::Status::SignedOut) {
			ended(4001); // also forgets the last account's details
			publish();
			wait(std::nullopt);
			return;
		}
		if (status == TokenSource::Status::UpdateRequired) {
			need_refresh = refresh;
			ended(1006);
			update_required();
			return;
		}
		if (status == TokenSource::Status::Unavailable) {
			need_refresh = refresh;
			ended(1006);
			publish();
			wait(backoff.next());
			return;
		}

		publish(client.snapshot().link == Link::Reconnecting ? Link::Reconnecting : Link::Connecting);
		const ws::Opened opened = connection.open(endpoint, kPath, token, options.connect_timeout, stopping);
		token.clear();
		if (stopping)
			return;
		if (opened.result != ws::OpenResult::Ok) {
			not_opened(opened);
			return;
		}
		stay_connected();
	}

	/// Retrying cannot help until the user updates the plugin.
	void update_required()
	{
		publish(Link::Disconnected, "plugin_version_unsupported",
			"This version of the VerseFloo plugin is no longer supported. Download the latest version from versefloo.com.");
		wait(std::nullopt);
	}

	void not_opened(const ws::Opened &opened)
	{
		ended(1006);
		if (opened.status == 409) {
			update_required();
			return;
		}
		if (opened.certificate_error)
			publish(std::nullopt, "certificate_error",
				"The connection is not secure, so it was stopped. Check this computer's date and time, and your network.");
		else
			publish();
		if (opened.status == 401) {
			need_refresh = true;
			if (!std::exchange(tried_refresh, true))
				return; // the first time, refresh straight away
		}
		wait(backoff.next());
	}

	void stay_connected()
	{
		client.on_open(Clock::now());
		bool signed_out = false;
		auto next_tick = Clock::now() + kTick;
		while (connection.is_open() && !stopping && !signed_out && !reconnect_requested()) {
			run_commands();
			signed_out = !refresh_if_needed();
			publish_results();
			send_waiting();
			publish();
			if (client.snapshot().link == Link::Connected) {
				backoff.reset();
				tried_refresh = false;
			}
			if (const auto message = connection.receive(kLongestWait); message && message->opcode == ws::Opcode::Text) {
				const auto *text = reinterpret_cast<const char *>(message->payload.data());
				client.on_message({text, message->payload.size()}, Clock::now());
			}
			const auto now = Clock::now();
			if (now >= next_tick) {
				next_tick = now + kTick;
				client.tick(now);
				if (client.is_lost(now))
					connection.close(1001);
			}
		}

		const bool asked = reconnect_requested();
		const bool dropped = !connection.is_open();
		uint16_t code = dropped ? connection.close_code() : uint16_t(1006);
		if (signed_out)
			code = 4001;
		connection.close(1000);
		const CloseAction action = ended(code);
		if (stopping)
			return;
		publish();
		switch (action) {
		case CloseAction::SignOut:
			if (!signed_out) // otherwise the token source already knows
				tokens->forget();
			wait(std::nullopt);
			break;
		case CloseAction::Stop:
			wait(std::nullopt);
			break;
		case CloseAction::RefreshThenReconnect:
			need_refresh = true;
			if (std::exchange(tried_refresh, true))
				wait(backoff.next());
			break;
		case CloseAction::Reconnect:
			if (!asked)
				wait(backoff.next());
			break;
		}
	}

	void run_commands()
	{
		std::deque<Command> waiting;
		{
			std::lock_guard lock(mutex);
			waiting.swap(commands);
		}
		std::deque<Command> refused;
		for (auto &c : waiting) {
			if (!client.command(c.type, c.fields, Clock::now()))
				refused.push_back(std::move(c));
		}
		refuse(refused);
	}

	/// Renews the token while staying connected. False if the sign-in is no longer valid.
	bool refresh_if_needed()
	{
		if (client.take_refresh_needed())
			refresh_again_at = Clock::now();
		if (!refresh_again_at || Clock::now() < *refresh_again_at)
			return true;
		std::string unused;
		const auto status = tokens->get(unused, true, stopping);
		refresh_again_at.reset();
		if (status == TokenSource::Status::Unavailable || status == TokenSource::Status::UpdateRequired)
			refresh_again_at = Clock::now() + kRefreshRetry; // stay connected for as long as the server allows
		return status != TokenSource::Status::SignedOut;
	}

	void send_waiting()
	{
		for (auto &text : client.take_outgoing())
			unsent.push_back(std::move(text));
		while (!unsent.empty()) {
			const std::string &text = unsent.front();
			if (!connection.send(ws::Opcode::Text, reinterpret_cast<const uint8_t *>(text.data()), text.size()))
				return; // full or closed: keep it and its order for the next try
			unsent.pop_front();
		}
		std::deque<std::vector<uint8_t>> frames;
		{
			std::lock_guard lock(mutex);
			frames.swap(audio);
		}
		if (!client.snapshot().publishing)
			return;
		for (const auto &frame : frames)
			connection.send(ws::Opcode::Binary, frame.data(), frame.size()); // when it is full, live audio is dropped
	}
};

SessionManager::SessionManager(Endpoint endpoint, std::shared_ptr<TokenSource> tokens, Options options)
	: impl_(std::make_unique<Impl>(std::move(endpoint), std::move(tokens), options))
{
}

SessionManager::~SessionManager()
{
	stop();
}

void SessionManager::start()
{
	Impl &m = *impl_;
	std::lock_guard turn(m.lifetime);
	if (m.started || m.stopping)
		return;
	m.started = true;
	{
		std::lock_guard lock(m.mutex);
		m.running = true;
	}
	m.thread = std::thread([&m] { m.run(); });
}

void SessionManager::stop()
{
	Impl &m = *impl_;
	std::lock_guard turn(m.lifetime);
	{
		// set under the lock, so a thread that is about to wait cannot miss it
		std::lock_guard lock(m.mutex);
		m.stopping = true;
	}
	m.changed.notify_all();
	m.connection.wake();
	if (m.thread.joinable())
		m.thread.join();
}

void SessionManager::reconnect()
{
	Impl &m = *impl_;
	{
		std::lock_guard lock(m.mutex);
		m.reconnect_now = true;
	}
	m.changed.notify_all();
	m.connection.wake();
}

SnapshotPtr SessionManager::snapshot() const
{
	return impl_->current();
}

Subscription SessionManager::on_change(Publisher<SnapshotPtr>::Callback callback)
{
	return impl_->snapshots.subscribe(std::move(callback));
}

Subscription SessionManager::on_result(Publisher<CommandResult>::Callback callback)
{
	return impl_->results.subscribe(std::move(callback));
}

bool SessionManager::command(std::string type, std::string fields)
{
	Impl &m = *impl_;
	{
		std::lock_guard lock(m.mutex);
		if (!m.running || m.stopping || m.commands.size() >= kMaxCommands)
			return false;
		m.commands.push_back({std::move(type), std::move(fields)});
	}
	m.changed.notify_all();
	m.connection.wake();
	return true;
}

bool SessionManager::send_audio(std::vector<uint8_t> frame)
{
	Impl &m = *impl_;
	{
		std::lock_guard lock(m.mutex);
		if (!m.running || m.stopping || !m.latest->publishing || m.audio.size() >= kMaxAudioFrames)
			return false;
		m.audio.push_back(std::move(frame));
	}
	m.connection.wake();
	return true;
}

} // namespace versefloo
