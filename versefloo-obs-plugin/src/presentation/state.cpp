// SPDX-License-Identifier: GPL-2.0-or-later
#include "presentation/state.hpp"

#include <utility>

#include <nlohmann/json.hpp>

namespace versefloo {

using Json = nlohmann::json;

Accept accept_update(const std::optional<Order> &local, const Order &incoming, bool is_snapshot)
{
	const Accept snapshot_only = is_snapshot ? Accept::Apply : Accept::NeedSnapshot;
	if (!local)
		return snapshot_only;
	if (incoming.version < local->version)
		return Accept::Stale;
	if (incoming.version > local->version)
		return snapshot_only;
	if (is_snapshot)
		return incoming.sequence < local->sequence ? Accept::Stale : Accept::Apply;
	if (incoming.sequence <= local->sequence)
		return Accept::Stale;
	return incoming.sequence - local->sequence == 1 ? Accept::Apply : Accept::NeedSnapshot;
}

namespace {

bool read(const Json &o, const char *key, std::string &out)
{
	const auto it = o.find(key);
	if (it == o.end() || !it->is_string())
		return false;
	out = it->get<std::string>();
	return true;
}

/// Missing and null both mean "none". Any other type is invalid.
bool read_optional(const Json &o, const char *key, std::string &out)
{
	const auto it = o.find(key);
	if (it == o.end() || it->is_null())
		return true;
	return read(o, key, out);
}

bool read(const Json &o, const char *key, bool &out)
{
	const auto it = o.find(key);
	if (it == o.end() || !it->is_boolean())
		return false;
	out = it->get<bool>();
	return true;
}

bool read_positive(const Json &o, const char *key, int64_t &out)
{
	const auto it = o.find(key);
	// the parser stores positive whole numbers as unsigned, so this also rejects negatives and fractions
	if (it == o.end() || !it->is_number_unsigned())
		return false;
	const uint64_t v = it->get<uint64_t>();
	if (v == 0 || v > uint64_t(INT64_MAX))
		return false;
	out = int64_t(v);
	return true;
}

bool read_item(const Json &o, Item &item)
{
	std::string type;
	if (!o.is_object() || !read(o, "type", type))
		return false;
	if (type == "waiting")
		return true;
	if (type == "scripture") {
		item.kind = ItemKind::Scripture;
		return read(o, "text", item.text) && read(o, "reference", item.reference) && read(o, "version", item.translation) &&
		       read(o, "versionName", item.translation_name) && read(o, "copyright", item.copyright);
	}
	if (type != "lyrics")
		return false;
	item.kind = ItemKind::Lyrics;
	if (!read(o, "song", item.title) || !read(o, "stanzaLabel", item.stanza_label) || !read_optional(o, "credits", item.credits))
		return false;
	const auto lines = o.find("lines");
	if (lines == o.end() || !lines->is_array())
		return false;
	bool first = true;
	for (const auto &line : *lines) {
		if (!line.is_string())
			return false;
		if (!first)
			item.text += '\n';
		first = false;
		item.text += line.get_ref<const std::string &>();
	}
	return true;
}

} // namespace

std::optional<State> parse_state(std::string_view json)
{
	const Json o = Json::parse(json, nullptr, /* allow_exceptions */ false);
	if (!o.is_object())
		return std::nullopt;

	State s;
	std::string mode;
	const auto item = o.find("item");
	if (!read(o, "sessionId", s.session_id) || s.session_id.empty() || !read_positive(o, "version", s.order.version) ||
	    !read_positive(o, "sequence", s.order.sequence) || item == o.end() || !read_item(*item, s.item) ||
	    !read(o, "bibleCode", s.bible_code) || !read(o, "mode", mode) || !read(o, "listening", s.listening) ||
	    !read(o, "backup", s.backup) || !read_optional(o, "provider", s.provider))
		return std::nullopt;
	if (mode != "auto" && mode != "manual")
		return std::nullopt;
	s.auto_mode = mode == "auto";

	if (const auto a = o.find("appearance"); a != o.end() && !a->is_null()) {
		if (!a->is_object())
			return std::nullopt;
		s.appearance_json = a->dump();
	}
	if (const auto p = o.find("audioPublisher"); p != o.end() && !p->is_null()) {
		AudioPublisher pub;
		if (!p->is_object() || !read(*p, "clientId", pub.client_id) || !read(*p, "kind", pub.kind) ||
		    !read(*p, "label", pub.label))
			return std::nullopt;
		s.publisher = std::move(pub);
	}
	return s;
}

void PresentationView::set_connected(bool connected)
{
	connected_ = connected;
	synced_ = false;
}

Accept PresentationView::apply(const State &incoming, bool is_snapshot)
{
	if (incoming.order.version <= ended_version_)
		return Accept::Stale;
	std::optional<Order> local;
	if (state_)
		local = state_->order;
	Accept result = accept_update(local, incoming.order, is_snapshot);
	// what we had may be out of date, so an update cannot build on it
	if (result == Accept::Apply && !is_snapshot && !synced_)
		result = Accept::NeedSnapshot;

	if (result == Accept::Apply) {
		state_ = incoming;
		synced_ = true;
	} else if (result == Accept::NeedSnapshot) {
		synced_ = false; // we know something was missed: hide the old content
	}
	return result;
}

void PresentationView::end_session()
{
	if (state_)
		ended_version_ = state_->order.version;
	state_.reset();
	synced_ = false;
}

void PresentationView::hide()
{
	synced_ = false;
}

Item PresentationView::visible_item() const
{
	return connected_ && synced_ && state_ ? state_->item : Item{};
}

std::optional<State> PresentationView::current() const
{
	return connected_ && synced_ ? state_ : std::nullopt;
}

} // namespace versefloo
