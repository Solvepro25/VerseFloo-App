// SPDX-License-Identifier: GPL-2.0-or-later
// Connects the dock to the sign-in and the session. It needs Qt but not OBS.
#pragma once

#include <functional>
#include <memory>
#include <string>
#include <vector>

#include <QUrl>

#include "api/endpoint.hpp"
#include "auth/sign_in.hpp"
#include "dock/dock.hpp"
#include "session/session_manager.hpp"

namespace versefloo {

/// What the dock needs from OBS and the operating system. Called only on Qt's main thread.
struct DockHost {
	std::function<std::vector<AudioChoice>()> audio_choices;
	std::function<std::string()> selected_audio;
	std::function<void(const std::string &)> select_audio;
	std::function<void(const QUrl &)> open_url;
};

/// Use it only on Qt's main thread, except for refresh(). Nothing here waits for the network, except the destructor, which
/// waits briefly for its workers. Destroy it after its dock, and before the session manager.
class DockController : public DockActions {
public:
	DockController(Endpoint api, std::shared_ptr<SignIn> sign_in, SessionManager &manager, DockHost host);
	~DockController() override;
	DockController(const DockController &) = delete;
	DockController &operator=(const DockController &) = delete;

	/// The caller, or the widget that takes it over, owns the dock and may delete it at any time.
	/// Only one dock at a time.
	Dock *create_dock();
	/// Shows the latest state soon. Call it, from any thread, when something in `host` changes. Everything
	/// else is automatic. Stop calling it before destroying the controller.
	void refresh();

	/* DockActions */
	void connect_account() override;
	void cancel_connect() override;
	void open_sign_in_page() override;
	void open_dashboard() override;
	void open_downloads() override;
	void sign_out() override;
	void reconnect() override;
	bool command(const std::string &type, const std::string &fields) override;
	void search_songs(const std::string &text) override;
	void add_song(const std::string &id) override;
	std::vector<AudioChoice> audio_choices() override;
	std::string selected_audio() override;
	void select_audio(const std::string &id) override;

private:
	struct Impl;
	std::unique_ptr<Impl> impl_;
};

} // namespace versefloo
