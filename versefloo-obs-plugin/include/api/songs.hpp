// SPDX-License-Identifier: GPL-2.0-or-later
// The song library, for the dock. The server only returns approved songs, and never their lyrics.
#pragma once

#include <atomic>
#include <chrono>
#include <string>
#include <string_view>
#include <vector>

#include "api/endpoint.hpp"

namespace versefloo {

struct SongResult {
	std::string id;
	std::string title;
	std::string author;
	std::string credits;
	int stanzas = 0;
	bool in_set = false;
};

struct SongSearch {
	std::vector<SongResult> songs;
	std::string error; ///< Empty when the search worked. Safe to show.
};

/// These wait for the reply, so call them only on a worker. Setting `stop` ends them within about a second.
SongSearch search_songs(const Endpoint &api, std::string_view access_token, std::string_view text, std::chrono::milliseconds timeout,
			const std::atomic<bool> &stop);
/// Returns an error message, or nothing when it worked. Adding a song twice is safe.
std::string add_song_to_set(const Endpoint &api, std::string_view access_token, std::string_view id, std::chrono::milliseconds timeout,
			    const std::atomic<bool> &stop);

} // namespace versefloo
