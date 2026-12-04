// SPDX-License-Identifier: GPL-2.0-or-later
// Shared presentation state and the client ordering rules (docs/OBS_ARCHITECTURE.md).
#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

namespace versefloo {

/// Versions are based on milliseconds since 1970, so they need 64 bits.
struct Order {
	int64_t version = 0;
	int64_t sequence = 0;
	bool operator==(const Order &) const = default;
};

enum class Accept { Apply, Stale, NeedSnapshot };

/// What to do with an incoming state. Same rules as the API's acceptUpdate.
Accept accept_update(const std::optional<Order> &local, const Order &incoming, bool is_snapshot);

enum class ItemKind { Cleared, Scripture, Lyrics };

struct Item {
	ItemKind kind = ItemKind::Cleared;
	std::string text; ///< Passage, or the stanza's lines joined with '\n'.
	// scripture
	std::string reference;
	std::string translation;
	std::string translation_name;
	std::string copyright;
	// lyrics
	std::string title;
	std::string stanza_label;
	std::string credits;
	bool operator==(const Item &) const = default;
};

struct AudioPublisher {
	std::string client_id;
	std::string kind;
	std::string label;
	bool operator==(const AudioPublisher &) const = default;
};

struct State {
	std::string session_id;
	Order order;
	Item item;
	std::string bible_code;
	bool auto_mode = true;
	std::string appearance_json; ///< Compact JSON object, or empty.
	bool listening = false;
	std::string provider; ///< Empty when there is none.
	bool backup = false;
	std::optional<AudioPublisher> publisher;
	bool operator==(const State &) const = default;
};

/// Parses one state object. Returns nothing if a required field is missing or any field is invalid.
std::optional<State> parse_state(std::string_view json);

/// What may be shown right now. Used by one thread only; other threads get copies.
class PresentationView {
public:
	/// After either change, nothing is shown until a fresh snapshot arrives.
	void set_connected(bool connected);
	Accept apply(const State &incoming, bool is_snapshot);
	/// The session ended: its late messages can never be shown again.
	void end_session();
	/// Not in a session, or its state is unknown: hide the content. The same session may be joined again.
	void hide();

	/// The current item, or a cleared one unless connected and up to date.
	Item visible_item() const;
	/// The current state, or nothing unless connected and up to date.
	std::optional<State> current() const;

private:
	bool connected_ = false;
	bool synced_ = false;
	std::optional<State> state_;
	int64_t ended_version_ = -1;
};

} // namespace versefloo
