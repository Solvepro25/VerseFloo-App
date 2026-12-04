// SPDX-License-Identifier: GPL-2.0-or-later
#include "session/session_client.hpp"

#include <algorithm>
#include <utility>

#include <nlohmann/json.hpp>

#include "websocket/handshake.hpp"

namespace versefloo {

using Json = nlohmann::json;
using namespace std::chrono_literals;

namespace {
constexpr auto kHeartbeat = 15s;
constexpr auto kSilence = 45s;
/// How long to wait for a join, resume or snapshot reply before asking again.
constexpr auto kReplyWait = 10s;
/// After this, a command's result is unknown and it is not sent again.
constexpr auto kCommandLife = 30s;
constexpr size_t kMaxPending = 50;
constexpr const char *kStart = "obs.session.start";

bool get(const Json &o, const char *key, std::string &out)
{
	const auto it = o.find(key);
	if (it == o.end() || !it->is_string())
		return false;
	out = it->get<std::string>();
	return true;
}

bool get(const Json &o, const char *key, bool &out)
{
	const auto it = o.find(key);
	if (it == o.end() || !it->is_boolean())
		return false;
	out = it->get<bool>();
	return true;
}

bool get(const Json &o, const char *key, double &out)
{
	const auto it = o.find(key);
	if (it == o.end() || !it->is_number())
		return false;
	out = it->get<double>();
	return true;
}

/// A whole number from 0 to 10^15: enough for every count, time and version the server sends.
bool get(const Json &o, const char *key, int64_t &out)
{
	const auto it = o.find(key);
	if (it == o.end() || !it->is_number_unsigned())
		return false;
	const uint64_t v = it->get<uint64_t>();
	if (v > 1'000'000'000'000'000ULL)
		return false;
	out = int64_t(v);
	return true;
}

std::optional<int> small_int(const Json &o, const char *key)
{
	int64_t v = 0;
	if (!get(o, key, v) || v > 1'000'000'000)
		return std::nullopt;
	return int(v);
}

const Json *object(const Json &o, const char *key)
{
	const auto it = o.find(key);
	return it != o.end() && it->is_object() ? &*it : nullptr;
}

std::optional<Usage> parse_usage(const Json &o)
{
	Usage u;
	if (!get(o, "usedSeconds", u.used_seconds) || !get(o, "allowanceSeconds", u.allowance_seconds) ||
	    !get(o, "remainingSeconds", u.remaining_seconds))
		return std::nullopt;
	get(o, "sessionSeconds", u.session_seconds); // only sent during a session
	return u;
}

std::optional<std::vector<Translation>> parse_translations(const Json &list)
{
	if (!list.is_array())
		return std::nullopt;
	std::vector<Translation> out;
	for (const auto &entry : list) {
		Translation t;
		if (!entry.is_object() || !get(entry, "code", t.code) || !get(entry, "name", t.name))
			return std::nullopt;
		out.push_back(std::move(t));
	}
	return out;
}

std::optional<std::vector<Suggestion>> parse_suggestions(const Json &list)
{
	if (!list.is_array())
		return std::nullopt;
	std::vector<Suggestion> out;
	for (const auto &entry : list) {
		Suggestion s;
		if (!entry.is_object() || !get(entry, "id", s.id) || !get(entry, "reference", s.reference) ||
		    !get(entry, "confidence", s.confidence))
			return std::nullopt;
		out.push_back(std::move(s));
	}
	return out;
}

/// False when the value is invalid. A null value is valid, and means there is no song.
bool parse_song(const Json &value, std::optional<SongFollow> &out)
{
	if (value.is_null()) {
		out.reset();
		return true;
	}
	SongFollow song;
	if (!value.is_object() || !get(value, "songId", song.song_id) || !get(value, "title", song.title) ||
	    !get(value, "credit", song.credit) || !get(value, "confidence", song.confidence))
		return false;
	const auto current = small_int(value, "current");
	const auto stanzas = value.find("stanzas");
	if (!current || stanzas == value.end() || !stanzas->is_array())
		return false;
	for (const auto &stanza : *stanzas) {
		if (!stanza.is_string())
			return false;
		song.stanzas.push_back(stanza.get<std::string>());
	}
	song.current = *current;
	out = std::move(song);
	return true;
}

bool is_state_change(std::string_view type)
{
	return type == "presentation.state" || type == "presentation.scripture" || type == "presentation.song" ||
	       type == "presentation.cleared" || type == "presentation.settings";
}
} // namespace

struct SessionClient::Impl {
	enum class Waiting { Nothing, Join, Resume, Snapshot };

	struct Pending {
		std::string id;
		std::string type;
		std::string text;
		std::string session_id; ///< The session it was meant for.
		Time created;
		bool send_again = false;
	};

	SessionSnapshot snap;
	PresentationView view;
	std::string client_id;
	std::string session_id;
	std::string resume_token; ///< Works once, so it is cleared as it is sent.
	int64_t last_version = 0;

	bool greeted = false;
	bool signed_out = false; ///< force_logout arrived: ignore everything until the next connection.
	Waiting waiting = Waiting::Nothing;
	Time waiting_since{};
	std::optional<Time> join_again_at;
	Time last_received{};
	Time last_heartbeat{};
	int64_t heartbeat_sent = -1;
	bool refresh_needed = false;

	std::vector<std::string> outgoing;
	std::vector<CommandResult> results;
	std::vector<Pending> pending;
	/// Random for each run: the server remembers this connection's recent IDs, even after OBS restarts.
	const std::string id_prefix = ws::make_key();
	uint64_t next_id = 1;

	void send(const Json &message) { outgoing.push_back(message.dump()); }

	void wait_for(Waiting what, Time now)
	{
		waiting = what;
		waiting_since = now;
	}

	void join(Time now)
	{
		join_again_at.reset();
		send({{"type", "obs.session.join"}});
		wait_for(Waiting::Join, now);
	}

	void resume(Time now)
	{
		send({{"type", "obs.session.resume"}, {"resumeToken", std::exchange(resume_token, {})}});
		wait_for(Waiting::Resume, now);
	}

	void ask_for_snapshot(Time now)
	{
		if (waiting != Waiting::Nothing)
			return; // one request at a time
		send({{"type", "obs.session.resume"}});
		wait_for(Waiting::Snapshot, now);
	}

	/// Copies what may be shown now from the view.
	void update_content()
	{
		snap.item = view.visible_item();
		snap.state = view.current();
		snap.publishing = snap.state && snap.state->listening && snap.state->publisher &&
				  snap.state->publisher->client_id == client_id;
	}

	/// Removes everything that belongs to a live session.
	void clear_session()
	{
		snap.joined = false;
		snap.suggestions.clear();
		snap.song.reset();
		snap.screens = 0;
		snap.speech_provider.clear();
		snap.backup_speech = false;
		snap.speech_latency_ms.reset();
		snap.usage.session_seconds = 0;
		update_content();
	}

	void finish(const Pending &p, std::string code, std::string message)
	{
		results.push_back({p.id, false, std::move(code), std::move(message)});
	}

	template<typename Predicate> void fail_pending(Predicate matches, const char *code, const char *message)
	{
		for (const auto &p : pending)
			if (matches(p))
				finish(p, code, message);
		std::erase_if(pending, matches);
	}

	void fail_expired(Time now)
	{
		fail_pending([&](const Pending &p) { return now - p.created > kCommandLife; }, "timeout",
			     "VerseFloo did not answer. Check the screen before trying again.");
	}

	bool is_starting() const
	{
		return std::any_of(pending.begin(), pending.end(), [](const Pending &p) { return p.type == kStart; });
	}

	void send_unanswered(Time now)
	{
		fail_expired(now);
		fail_pending([&](const Pending &p) { return p.send_again && p.session_id != session_id; }, "session_changed",
			     "The live session changed, so this was not sent again.");
		for (auto &p : pending) {
			if (std::exchange(p.send_again, false))
				outgoing.push_back(p.text);
		}
	}

	/* messages */

	void on_hello(const Json &m, Time now)
	{
		std::string church, id, state;
		bool live = false, can_go_live = false;
		const Json *subscription = object(m, "subscription");
		if (greeted || !get(m, "church", church) || !get(m, "clientId", id) || !get(m, "live", live) || !subscription ||
		    !get(*subscription, "state", state) || !get(*subscription, "canGoLive", can_go_live))
			return;
		greeted = true;
		client_id = std::move(id);
		snap.link = Link::Connected;
		snap.church = std::move(church);
		snap.subscription_state = std::move(state);
		snap.can_go_live = can_go_live;
		std::string support;
		snap.update_advised = get(m, "support", support) && support == "deprecated";
		get(m, "defaultBibleCode", snap.default_bible_code);
		if (const Json *usage = object(m, "usage")) {
			if (const auto u = parse_usage(*usage))
				snap.usage = *u;
		}
		if (const auto list = m.find("translations"); list != m.end()) {
			if (auto t = parse_translations(*list))
				snap.translations = std::move(*t);
		}
		if (!resume_token.empty())
			resume(now);
		else if (live)
			join(now);
	}

	void on_session_state(const Json &m, Time now)
	{
		const auto value = m.find("state");
		if (value == m.end())
			return;
		if (value->is_null()) {
			const Waiting asked = std::exchange(waiting, Waiting::Nothing);
			view.hide();
			clear_session();
			if (asked == Waiting::Resume || asked == Waiting::Snapshot) {
				join(now);
				return;
			}
			std::string reason;
			if (get(m, "reason", reason))
				join_again_at = now + kReplyWait; // it is live, but could not be reached
			fail_pending([](const Pending &p) { return p.send_again; }, "session_changed",
				     "The live session changed, so this was not sent again.");
			return;
		}
		const auto state = parse_state(value->dump());
		if (!state || view.apply(*state, true) != Accept::Apply)
			return; // too old: tick() asks again if a reply is still needed
		waiting = Waiting::Nothing;
		join_again_at.reset();
		session_id = state->session_id;
		last_version = state->order.version;
		snap.joined = true;
		get(m, "resumeToken", resume_token);
		if (const auto list = m.find("suggestions"); list != m.end()) {
			if (auto s = parse_suggestions(*list))
				snap.suggestions = std::move(*s);
		}
		if (const auto song = m.find("song"); song != m.end())
			parse_song(*song, snap.song);
		if (const Json *usage = object(m, "usage")) {
			if (const auto u = parse_usage(*usage))
				snap.usage = *u;
		}
		snap.screens = small_int(m, "screens").value_or(snap.screens);
		snap.speech_provider = state->provider;
		snap.backup_speech = state->backup;
		update_content();
		send_unanswered(now);
	}

	void on_state_change(const Json &m, Time now)
	{
		const Json *value = object(m, "state");
		const auto state = value ? parse_state(value->dump()) : std::nullopt;
		if (!snap.joined || !state)
			return;
		const Accept result = view.apply(*state, false);
		if (result == Accept::Apply) {
			last_version = state->order.version;
			snap.speech_provider = state->provider;
			snap.backup_speech = state->backup;
		}
		update_content();
		if (result == Accept::NeedSnapshot)
			ask_for_snapshot(now);
	}

	void on_started(const Json &m, Time now)
	{
		int64_t version = 0;
		if (!greeted || !get(m, "version", version) || version <= last_version)
			return;
		if (snap.joined) {
			// the old session's stop message was missed
			view.hide();
			clear_session();
		} else if (is_starting()) {
			return; // this is our own start: its snapshot is on the way
		}
		resume_token.clear();
		join(now);
	}

	void on_stopped(const Json &m)
	{
		const Json *value = object(m, "state");
		const auto state = value ? parse_state(value->dump()) : std::nullopt;
		if (!state || state->order.version < last_version)
			return; // late news about an older session
		view.end_session();
		resume_token.clear();
		session_id.clear();
		waiting = Waiting::Nothing;
		clear_session();
	}

	void on_ack(const Json &m, Time now)
	{
		CommandResult r;
		if (!get(m, "id", r.id) || !get(m, "ok", r.ok))
			return;
		const auto it = std::find_if(pending.begin(), pending.end(), [&](const Pending &p) { return p.id == r.id; });
		if (it == pending.end())
			return; // a repeat, or a command that has already timed out
		get(m, "code", r.code);
		get(m, "message", r.message);
		const bool lost_race = it->type == kStart && !r.ok && r.code == "session_active";
		pending.erase(it);
		results.push_back(std::move(r));
		if (lost_race && !snap.joined && waiting == Waiting::Nothing)
			join(now);
	}

	void on_error(const Json &m, Time now)
	{
		std::string code, message;
		if (!get(m, "code", code) || !get(m, "message", message))
			return;
		if (code == "not_joined" && waiting == Waiting::Snapshot) {
			// the server no longer has us in the session
			view.hide();
			clear_session();
			join(now);
			return;
		}
		// the request was refused, so asking again would get the same answer
		if (code == "subscription_inactive")
			waiting = Waiting::Nothing;
		snap.notice_code = std::move(code);
		snap.notice_message = std::move(message);
	}
};

SessionClient::SessionClient() : impl_(std::make_unique<Impl>()) {}
SessionClient::~SessionClient() = default;

void SessionClient::on_open(Time now)
{
	Impl &c = *impl_;
	c.greeted = false;
	c.signed_out = false;
	c.waiting = Impl::Waiting::Nothing;
	c.join_again_at.reset();
	c.last_received = c.last_heartbeat = now;
	c.heartbeat_sent = -1;
	c.outgoing.clear();
	c.view.set_connected(true);
	c.snap.link = Link::Connecting;
	c.clear_session();
	c.send({{"type", "obs.connect"}});
}

void SessionClient::on_message(std::string_view text, Time now)
{
	Impl &c = *impl_;
	const Json m = Json::parse(text, nullptr, /* allow_exceptions */ false);
	std::string type;
	if (c.signed_out || !m.is_object() || !get(m, "type", type))
		return;
	c.last_received = now;

	if (type == "obs.connected") {
		c.on_hello(m, now);
	} else if (type == "obs.session.state") {
		c.on_session_state(m, now);
	} else if (is_state_change(type)) {
		c.on_state_change(m, now);
	} else if (type == "session.started") {
		c.on_started(m, now);
	} else if (type == "session.stopped") {
		c.on_stopped(m);
	} else if (type == "command.ack") {
		c.on_ack(m, now);
	} else if (type == "error") {
		c.on_error(m, now);
	} else if (type == "obs.heartbeat") {
		int64_t sent = -1;
		if (get(m, "t", sent) && sent == c.heartbeat_sent) {
			const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(now.time_since_epoch()).count() - sent;
			c.snap.latency_ms = int(std::clamp<int64_t>(ms, 0, 60'000));
			c.heartbeat_sent = -1;
		}
	} else if (type == "usage.tick") {
		if (const auto u = parse_usage(m))
			c.snap.usage = *u;
	} else if (type == "subscription.changed") {
		const Json *subscription = object(m, "subscription");
		std::string state;
		bool can_go_live = false;
		if (subscription && get(*subscription, "state", state) && get(*subscription, "canGoLive", can_go_live)) {
			c.snap.subscription_state = std::move(state);
			c.snap.can_go_live = can_go_live;
		}
	} else if (type == "auth.expired") {
		c.refresh_needed = true;
	} else if (type == "force_logout") {
		c.signed_out = true;
		c.view.hide();
		c.clear_session();
	} else if (type == "BACKUP_SPEECH" || type == "warning") {
		std::string code, message;
		if (get(m, "code", code) && get(m, "message", message)) {
			c.snap.notice_code = std::move(code);
			c.snap.notice_message = std::move(message);
		}
	} else if (c.snap.joined && type == "presentation.suggestion") {
		const auto list = m.find("scripture");
		const auto song = m.find("song");
		auto suggestions = list != m.end() ? parse_suggestions(*list) : std::nullopt;
		std::optional<SongFollow> follow;
		// both parts must be valid, so a half-read message changes nothing
		if (suggestions && song != m.end() && parse_song(*song, follow)) {
			c.snap.suggestions = std::move(*suggestions);
			c.snap.song = std::move(follow);
		}
	} else if (c.snap.joined && type == "provider.status") {
		bool backup = false;
		if (get(m, "backup", backup)) {
			c.snap.backup_speech = backup;
			c.snap.speech_provider.clear(); // null means there is none
			get(m, "provider", c.snap.speech_provider);
			c.snap.speech_latency_ms = small_int(m, "latencyMs");
		}
	} else if (c.snap.joined && type == "audience.presence") {
		c.snap.screens = small_int(m, "screens").value_or(c.snap.screens);
	}
	// other types come from newer servers and are ignored
}

CloseAction SessionClient::on_close(uint16_t code)
{
	Impl &c = *impl_;
	const CloseAction action = after_close(code);
	const auto all = [](const Impl::Pending &) { return true; };
	c.greeted = false;
	c.waiting = Impl::Waiting::Nothing;
	c.join_again_at.reset();
	c.outgoing.clear();
	c.refresh_needed = false;
	c.view.set_connected(false);
	c.clear_session();
	c.snap.latency_ms.reset();

	switch (action) {
	case CloseAction::SignOut:
		c.fail_pending(all, "signed_out", "This OBS was signed out of VerseFloo.");
		c.view = PresentationView{};
		c.client_id.clear();
		c.session_id.clear();
		c.resume_token.clear();
		c.last_version = 0;
		c.snap = SessionSnapshot{};
		c.snap.link = Link::SignedOut;
		break;
	case CloseAction::Stop:
		c.fail_pending(all, "disconnected", "Another OBS window is using this VerseFloo connection.");
		c.snap.link = Link::Disconnected;
		break;
	default:
		// the server does not remember start commands, so sending one again could start a second session
		c.fail_pending([](const Impl::Pending &p) { return p.type == kStart; }, "disconnected",
			       "The connection dropped. Check whether the session started.");
		for (auto &p : c.pending)
			p.send_again = true;
		c.snap.link = Link::Reconnecting;
	}
	return action;
}

void SessionClient::tick(Time now)
{
	Impl &c = *impl_;
	c.fail_expired(now);
	if (!c.greeted || c.signed_out)
		return;

	if (c.waiting != Impl::Waiting::Nothing && now - c.waiting_since > kReplyWait) {
		// a resume token works only once, so a lost resume becomes a join
		const bool snapshot = c.waiting == Impl::Waiting::Snapshot;
		c.waiting = Impl::Waiting::Nothing;
		if (snapshot)
			c.ask_for_snapshot(now);
		else
			c.join(now);
	}
	if (c.join_again_at && now >= *c.join_again_at && !c.snap.joined && c.waiting == Impl::Waiting::Nothing)
		c.join(now);

	if (now - c.last_heartbeat >= kHeartbeat) {
		c.last_heartbeat = now;
		c.heartbeat_sent = std::chrono::duration_cast<std::chrono::milliseconds>(now.time_since_epoch()).count();
		Json m = {{"type", "obs.heartbeat"}, {"t", c.heartbeat_sent}};
		if (c.snap.latency_ms)
			m["latencyMs"] = *c.snap.latency_ms;
		c.send(m);
	}
}

bool SessionClient::is_lost(Time now) const
{
	return now - impl_->last_received > kSilence;
}

std::optional<std::string> SessionClient::command(std::string_view type, std::string_view fields, Time now)
{
	Impl &c = *impl_;
	const bool start = type == kStart;
	if (!c.greeted || c.signed_out || (!start && !c.snap.joined) || c.pending.size() >= kMaxPending)
		return std::nullopt;
	Json m = Json::parse(fields, nullptr, /* allow_exceptions */ false);
	if (!m.is_object() || m.contains("type") || m.contains("id"))
		return std::nullopt;

	Impl::Pending p;
	p.id = c.id_prefix + "-" + std::to_string(c.next_id++);
	p.type = std::string(type);
	p.session_id = start ? std::string() : c.session_id;
	p.created = now;
	m["type"] = p.type;
	m["id"] = p.id;
	p.text = m.dump();
	c.outgoing.push_back(p.text);
	c.pending.push_back(std::move(p));
	return c.pending.back().id;
}

std::vector<std::string> SessionClient::take_outgoing()
{
	return std::exchange(impl_->outgoing, {});
}

std::vector<CommandResult> SessionClient::take_results()
{
	return std::exchange(impl_->results, {});
}

bool SessionClient::take_refresh_needed()
{
	return std::exchange(impl_->refresh_needed, false);
}

const SessionSnapshot &SessionClient::snapshot() const
{
	return impl_->snap;
}

} // namespace versefloo
