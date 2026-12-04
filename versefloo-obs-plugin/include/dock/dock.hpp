// SPDX-License-Identifier: GPL-2.0-or-later
// The VerseFloo control dock. It only shows what it is given and reports what the user does: it has no
// network, threads or OBS code. Use it only on Qt's main thread.
#pragma once

#include <memory>
#include <string>
#include <vector>

#include <QSize>
#include <QWidget>

#include "api/songs.hpp"
#include "auth/sign_in.hpp"
#include "session/session_client.hpp"

namespace versefloo {

struct AudioChoice {
	std::string id; ///< The OBS source's UUID.
	std::string name;
};

/// What the dock can ask for. Nothing here may wait for the network.
class DockActions {
public:
	virtual ~DockActions() = default;
	virtual void connect_account() = 0;
	virtual void cancel_connect() = 0;
	/// Opens the approval page, after checking its address.
	virtual void open_sign_in_page() = 0;
	virtual void open_dashboard() = 0;
	/// Opens the official download page. The plugin never downloads or replaces files itself.
	virtual void open_downloads() = 0;
	virtual void sign_out() = 0;
	virtual void reconnect() = 0;
	/// False if the command could not be queued. `fields` is a JSON object.
	virtual bool command(const std::string &type, const std::string &fields) = 0;
	virtual void search_songs(const std::string &text) = 0;
	virtual void add_song(const std::string &id) = 0;
	virtual std::vector<AudioChoice> audio_choices() = 0;
	virtual std::string selected_audio() = 0;
	virtual void select_audio(const std::string &id) = 0;
};

/// Its contents are created the first time it is opened, so a closed dock does not slow OBS down. It
/// can be given everything below before then.
class Dock : public QWidget {
	Q_OBJECT

public:
	/// `actions` must outlive the dock.
	explicit Dock(DockActions &actions, QWidget *parent = nullptr);
	~Dock() override;

	void show_state(const SessionSnapshot &session, const SignInState &sign_in, bool not_saved);
	void show_result(const CommandResult &result);
	/// `error` is empty when the search worked.
	void show_songs(const std::vector<SongResult> &songs, const std::string &error);
	/// Clears everything typed, edited or found by the last account.
	void forget_account();
	/// A short message about something other than a command.
	void show_message(const std::string &message);
	/// A newer release for this computer, or empty for none.
	void show_update(const std::string &version);

	QSize sizeHint() const override;

protected:
	void showEvent(QShowEvent *event) override;

private:
	struct Impl;
	std::unique_ptr<Impl> impl_;
};

} // namespace versefloo
