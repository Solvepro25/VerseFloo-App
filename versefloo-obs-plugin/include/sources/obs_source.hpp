// SPDX-License-Identifier: GPL-2.0-or-later
// The three OBS sources: Scripture, Lyrics and Presentation. The rest of their code needs no OBS.
#pragma once

#include "session/session_manager.hpp"
#include "sources/source_view.hpp"

namespace versefloo {

/// Registers the sources. Call it once, on OBS's main thread, after load_fonts(). `manager` and `queue`
/// must last until release_sources(). OBS deletes every source before it unloads plugins, unless another
/// plugin keeps one.
void register_sources(SessionManager &manager, RenderQueue &queue);

/// Call it when the plugin unloads, before `manager` and `queue` are destroyed. No new sources can be
/// created after it.
void release_sources();

} // namespace versefloo
