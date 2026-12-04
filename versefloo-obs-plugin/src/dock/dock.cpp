// SPDX-License-Identifier: GPL-2.0-or-later
#include "dock/dock.hpp"

#include <algorithm>
#include <cmath>
#include <functional>
#include <optional>
#include <utility>

#include <QAbstractItemView>
#include <QButtonGroup>
#include <QColorDialog>
#include <QComboBox>
#include <QDockWidget>
#include <QDoubleSpinBox>
#include <QElapsedTimer>
#include <QEvent>
#include <QFontDatabase>
#include <QFrame>
#include <QGridLayout>
#include <QHBoxLayout>
#include <QLabel>
#include <QLineEdit>
#include <QListWidget>
#include <QPushButton>
#include <QRegularExpression>
#include <QScrollArea>
#include <QShowEvent>
#include <QSignalBlocker>
#include <QSlider>
#include <QSpinBox>
#include <QTimer>
#include <QToolButton>
#include <QVBoxLayout>

#include <nlohmann/json.hpp>

namespace versefloo {

namespace {
using Json = nlohmann::json;

/// Only what the OBS theme cannot supply: the brand, and warnings that set both colours.
constexpr const char *kStyle = R"(
#logo { background: #7A1F2B; color: #FFFFFF; border-radius: 8px; font-weight: bold; font-size: 16px; }
#brand { font-weight: bold; font-size: 15px; }
#userCode { font-weight: bold; font-size: 26px; }
#scriptureReference, #songTitle { font-weight: bold; }
QToolButton[section="true"] {
	font-weight: bold; border: none; padding: 4px 0; text-align: left; background: transparent; color: palette(window-text);
}
QToolButton[section="true"]:focus { border: 1px solid #C9596A; }
QPushButton[primary="true"] { background: #7A1F2B; color: #FFFFFF; border: 1px solid #7A1F2B; border-radius: 4px; padding: 5px 10px; }
QPushButton[primary="true"]:hover { background: #8F2735; }
QPushButton[primary="true"]:focus { border: 1px solid #FFFFFF; }
QPushButton[primary="true"]:disabled { background: #6B6B6B; border-color: #6B6B6B; color: #E6E6E6; }
QPushButton[mode="true"] { border: 1px solid palette(mid); border-radius: 4px; padding: 5px 10px; }
QPushButton[mode="true"]:checked { background: #7A1F2B; color: #FFFFFF; border-color: #7A1F2B; font-weight: bold; }
QPushButton[mode="true"]:checked:disabled { background: #6B6B6B; color: #E6E6E6; border-color: #6B6B6B; }
QPushButton[mode="true"]:focus { border-color: #C9596A; }
QPushButton[mode="true"]:checked:focus { border-color: #FFFFFF; }
QLabel[kind="warning"] { background: #F6E7C6; color: #5C3D06; border-radius: 4px; padding: 6px; }
QLabel[kind="problem"] { background: #F4DADD; color: #7A1F2B; border-radius: 4px; padding: 6px; }
)";

QString qs(const std::string &text)
{
	return QString::fromStdString(text);
}

QString qs(const char *text)
{
	return QString::fromUtf8(text);
}

std::string dump(const Json &json)
{
	return json.dump(-1, ' ', false, Json::error_handler_t::replace);
}

int percent(double confidence)
{
	return int(std::lround(std::clamp(confidence, 0.0, 1.0) * 100));
}

QString hours(int64_t seconds)
{
	return QStringLiteral("%1 h %2 min").arg(seconds / 3600).arg(seconds / 60 % 60);
}

QString subscription_name(const std::string &state)
{
	if (state == "TRIAL")
		return QStringLiteral("Trial");
	if (state == "ACTIVE")
		return QStringLiteral("Active");
	if (state == "GRACE")
		return QStringLiteral("Payment due");
	if (state == "EXPIRED")
		return QStringLiteral("Expired");
	if (state == "PAUSED")
		return QStringLiteral("Paused");
	if (state == "CANCELLED_PENDING_END")
		return QStringLiteral("Cancelled, still active until the period ends");
	return QStringLiteral("Not known yet");
}

QString link_text(const SessionSnapshot &s)
{
	switch (s.link) {
	case Link::SignedOut:
		return QStringLiteral("Authentication required");
	case Link::Disconnected:
		return QStringLiteral("Disconnected");
	case Link::Connecting:
		return QStringLiteral("Connecting");
	case Link::Reconnecting:
		return QStringLiteral("Reconnecting");
	case Link::Connected:
		break;
	}
	if (!s.can_go_live)
		return s.subscription_state == "PAUSED" ? QStringLiteral("Subscription paused") : QStringLiteral("Subscription expired");
	return s.backup_speech ? QStringLiteral("Backup speech provider active") : QStringLiteral("Connected");
}

/// Text from the server is always shown as plain text, so it can never become a link or an image.
QLabel *make_label(const char *name, const QString &text = {}, const char *kind = nullptr)
{
	auto *label = new QLabel(text);
	label->setObjectName(qs(name));
	label->setTextFormat(Qt::PlainText);
	label->setWordWrap(true);
	label->setMinimumWidth(1); // long words must not make the dock wider
	if (kind)
		label->setProperty("kind", qs(kind));
	return label;
}

QPushButton *make_button(const char *name, const char *text, bool primary = false)
{
	auto *button = new QPushButton(qs(text));
	button->setObjectName(qs(name));
	button->setProperty("primary", primary);
	button->setMinimumWidth(1);
	button->setAutoDefault(false);
	return button;
}

/// Ignores the mouse wheel, so scrolling the dock never changes a control under the pointer.
class NoWheel : public QObject {
public:
	using QObject::QObject;

protected:
	bool eventFilter(QObject *, QEvent *event) override
	{
		if (event->type() != QEvent::Wheel)
			return false;
		event->ignore(); // the scroll area gets it instead
		return true;
	}
};

/// One appearance setting. `get` returns null for "Default".
struct Field {
	std::string key;
	std::function<Json()> get;
	std::function<void(const Json &)> set;
	std::function<bool()> valid;
	bool edited = false; ///< Changed here and not saved yet.
};

bool same(const Json &a, const Json &b)
{
	if (a.is_number() && b.is_number())
		return std::abs(a.get<double>() - b.get<double>()) < 0.004;
	if (a.is_string() && b.is_string())
		return QString::compare(qs(a.get<std::string>()), qs(b.get<std::string>()), Qt::CaseInsensitive) == 0;
	return a == b;
}

/// Shows a message, or hides it when there is none.
void set_notice(QLabel *label, const QString &text)
{
	if (label->text() != text)
		label->setText(text);
	label->setVisible(!text.isEmpty());
}
} // namespace

struct Dock::Impl {
	Dock &self;
	DockActions &actions;
	NoWheel *no_wheel;

	SessionSnapshot session;
	SignInState sign_in;
	bool not_saved = false;
	bool built = false; ///< Until it is true, none of the widgets below exist.
	QString problem;
	bool takeover_offered = false;

	/* The service clock. It counts up from the server's latest figure, because the server sends new ones
	   only while listening. */
	std::string clock_session; ///< Empty when no service is running.
	int64_t clock_start = 0;
	QElapsedTimer clock;
	std::vector<SongResult> results;
	std::vector<Field> fields;
	Json appearance = Json::object(); ///< The server's current settings.
	std::string appearance_json;      ///< The text `appearance` was read from, so it is read again only when it changes.

	QWidget *sign_in_page = nullptr;
	QWidget *main_page = nullptr;
	QLabel *brand_link = nullptr;
	QLabel *message = nullptr, *notice = nullptr, *update_advised = nullptr, *not_saved_label = nullptr, *backup_warning = nullptr;
	QWidget *update_box = nullptr;
	QLabel *update_available = nullptr;
	QString update_version; ///< Kept until the dock is built.
	// sign-in
	QLabel *sign_in_state = nullptr, *sign_in_message = nullptr, *user_code = nullptr;
	QWidget *code_box = nullptr;
	QPushButton *connect_button = nullptr;
	// account
	QLabel *church = nullptr, *link = nullptr, *subscription = nullptr, *talk_time = nullptr, *current_bible = nullptr, *latency = nullptr;
	QWidget *confirm_sign_out = nullptr;
	// service
	QLabel *session_state = nullptr, *duration = nullptr, *current_item = nullptr, *audience = nullptr;
	QPushButton *start_session = nullptr, *stop_session = nullptr;
	QWidget *confirm_stop = nullptr;
	// listening
	QLabel *listening = nullptr, *speech = nullptr;
	QComboBox *audio = nullptr;
	QPushButton *start_listening = nullptr, *stop_listening = nullptr, *takeover = nullptr;
	QPushButton *mode_auto = nullptr, *mode_manual = nullptr;
	// scripture
	QLabel *scripture_reference = nullptr, *scripture_text = nullptr;
	QComboBox *translation = nullptr;
	QListWidget *suggestions = nullptr;
	QLineEdit *reference = nullptr;
	QPushButton *accept = nullptr, *dismiss = nullptr, *previous_suggestion = nullptr, *next_suggestion = nullptr, *show_reference = nullptr;
	QPushButton *previous_verse = nullptr, *next_verse = nullptr, *clear_scripture = nullptr;
	// lyrics
	QLabel *song_title = nullptr, *song_credit = nullptr, *song_confidence = nullptr, *current_stanza = nullptr, *next_stanza = nullptr;
	QPushButton *show_song = nullptr, *previous_stanza_button = nullptr, *next_stanza_button = nullptr, *clear_lyrics = nullptr;
	QLineEdit *song_search = nullptr;
	QListWidget *songs = nullptr;
	QLabel *song_message = nullptr, *song_credits = nullptr;
	QPushButton *show_selected_song = nullptr, *add_song = nullptr;
	// appearance
	QPushButton *apply_appearance = nullptr, *reset_appearance = nullptr;

	Impl(Dock &dock, DockActions &a) : self(dock), actions(a), no_wheel(new NoWheel(&dock)) {}

	bool joined() const { return session.link == Link::Connected && session.joined && session.state; }
	bool showing(ItemKind kind) const { return joined() && session.item.kind == kind; }

	/* ───── building ───── */

	template<typename F> void on_click(QAbstractButton *button, F f) { QObject::connect(button, &QAbstractButton::clicked, &self, f); }

	/// For anything the mouse wheel could change.
	template<typename T> T *input(T *w, const char *name, const char *accessible)
	{
		w->setObjectName(qs(name));
		w->setAccessibleName(qs(accessible));
		w->setMinimumWidth(1);
		w->setFocusPolicy(Qt::StrongFocus);
		w->installEventFilter(no_wheel);
		return w;
	}

	QComboBox *combo(const char *name, const char *accessible)
	{
		auto *box = input(new QComboBox, name, accessible);
		box->setSizeAdjustPolicy(QComboBox::AdjustToMinimumContentsLengthWithIcon);
		box->setMinimumContentsLength(6);
		return box;
	}

	QListWidget *list(const char *name, const char *accessible)
	{
		auto *w = new QListWidget;
		w->setObjectName(qs(name));
		w->setAccessibleName(qs(accessible));
		w->setMinimumWidth(1);
		w->setFixedHeight(96);
		w->setHorizontalScrollBarPolicy(Qt::ScrollBarAlwaysOff);
		w->setTextElideMode(Qt::ElideRight);
		return w;
	}

	static QWidget *row(std::initializer_list<QWidget *> widgets)
	{
		auto *w = new QWidget;
		auto *layout = new QHBoxLayout(w);
		layout->setContentsMargins(0, 0, 0, 0);
		for (QWidget *child : widgets)
			layout->addWidget(child, 1);
		return w;
	}

	static void add_row(QGridLayout *grid, const char *name, QWidget *value)
	{
		const int line = grid->rowCount();
		auto *label = make_label("", qs(name));
		label->setMinimumWidth(92);
		grid->addWidget(label, line, 0, Qt::AlignTop);
		grid->addWidget(value, line, 1);
		grid->setColumnStretch(1, 1);
	}

	/// A section that can be folded away.
	static QVBoxLayout *section(QVBoxLayout *parent, const char *title, bool open = true)
	{
		auto *header = new QToolButton;
		header->setText(qs(title));
		header->setProperty("section", true);
		header->setCheckable(true);
		header->setChecked(open);
		header->setArrowType(open ? Qt::DownArrow : Qt::RightArrow);
		header->setToolButtonStyle(Qt::ToolButtonTextBesideIcon);
		header->setSizePolicy(QSizePolicy::Expanding, QSizePolicy::Fixed);
		auto *body = new QWidget;
		if (!open)
			body->hide(); // never show it here: without a parent yet, it would open as a separate window
		QObject::connect(header, &QToolButton::toggled, body, [header, body](bool on) {
			header->setArrowType(on ? Qt::DownArrow : Qt::RightArrow);
			body->setVisible(on);
		});
		auto *line = new QFrame;
		line->setFrameShape(QFrame::HLine);
		parent->addWidget(line);
		parent->addWidget(header);
		parent->addWidget(body);
		auto *layout = new QVBoxLayout(body);
		layout->setContentsMargins(0, 0, 0, 6);
		return layout;
	}

	void build()
	{
		self.setObjectName(QStringLiteral("versefloo"));
		self.setStyleSheet(qs(kStyle));
		auto *outer = new QVBoxLayout(&self);
		outer->setContentsMargins(8, 8, 8, 8);

		// The service clock rarely starts at the same moment as this timer, so once a second could show it
		// almost a second late.
		auto *ticker = new QTimer(&self);
		ticker->setInterval(250);
		QObject::connect(ticker, &QTimer::timeout, &self, [this] {
			if (self.isVisible())
				render_clock();
		});
		ticker->start();

		auto *logo = make_label("logo", QStringLiteral("V"));
		logo->setFixedSize(28, 28);
		logo->setAlignment(Qt::AlignCenter);
		logo->setWordWrap(false);
		auto *header = new QHBoxLayout;
		header->addWidget(logo);
		header->addWidget(make_label("brand", QStringLiteral("VerseFloo")));
		header->addWidget(brand_link = make_label("headerLink"), 1);
		brand_link->setAlignment(Qt::AlignRight | Qt::AlignVCenter);
		outer->addLayout(header);

		outer->addWidget(message = make_label("message", {}, "problem"));
		outer->addWidget(backup_warning = make_label("backupWarning",
							     QStringLiteral("The backup speech provider (Deepgram) is active. Check the results more carefully."), "warning"));
		outer->addWidget(notice = make_label("notice", {}, "warning"));
		outer->addWidget(update_advised = make_label("updateAdvised",
							     QStringLiteral("This version of the plugin will stop being supported. Please update it at versefloo.com/obs."), "warning"));
		outer->addWidget(not_saved_label = make_label("notSaved",
							      QStringLiteral("Your sign-in could not be saved on this computer. You will need to connect again after OBS closes."), "warning"));
		update_box = new QWidget;
		auto *update_row = new QHBoxLayout(update_box);
		update_row->setContentsMargins(0, 0, 0, 0);
		update_row->addWidget(update_available = make_label("updateAvailable", {}, "warning"), 1);
		auto *download = make_button("downloadUpdate", "Download");
		download->setAccessibleName(QStringLiteral("Download the new version"));
		update_row->addWidget(download);
		on_click(download, [this] { actions.open_downloads(); });
		outer->addWidget(update_box);
		for (QWidget *w : std::initializer_list<QWidget *>{message, backup_warning, notice, update_advised, not_saved_label, update_box})
			w->hide();

		// Moving a widget to a new parent makes Qt apply OBS's whole theme again to everything inside it,
		// so each page is put in place while it is empty.
		sign_in_page = new QWidget;
		outer->addWidget(sign_in_page, 1);
		build_sign_in(new QVBoxLayout(sign_in_page));

		main_page = new QWidget;
		outer->addWidget(main_page, 1);
		auto *main_layout = new QVBoxLayout(main_page);
		main_layout->setContentsMargins(0, 0, 0, 0);
		auto *scroll = new QScrollArea;
		scroll->setWidgetResizable(true);
		scroll->setFrameShape(QFrame::NoFrame);
		scroll->setHorizontalScrollBarPolicy(Qt::ScrollBarAlwaysOff);
		auto *content = new QWidget;
		content->setObjectName(QStringLiteral("content"));
		auto *sections = new QVBoxLayout(content);
		sections->setContentsMargins(0, 0, 6, 0);
		sections->setSpacing(4);
		main_layout->addWidget(scroll);
		scroll->setWidget(content);
		build_service(section(sections, "Service"));
		build_listening(section(sections, "Live controls"));
		build_scripture(section(sections, "Scripture"));
		build_lyrics(section(sections, "Lyrics"));
		build_appearance(section(sections, "Appearance", false));
		build_account(section(sections, "Account"));
		sections->addStretch(1);
	}

	void build_sign_in(QVBoxLayout *layout)
	{
		layout->setContentsMargins(0, 12, 0, 0);
		layout->addWidget(sign_in_state = make_label("signInState"));
		layout->addWidget(sign_in_message = make_label("signInMessage"));
		layout->addWidget(connect_button = make_button("connect", "Connect Account", true));
		on_click(connect_button, [this] { actions.connect_account(); });

		code_box = new QWidget;
		auto *box = new QVBoxLayout(code_box);
		box->setContentsMargins(0, 0, 0, 0);
		box->addWidget(make_label("codeHelp",
					  QStringLiteral("Approve this computer in your browser. Only approve it if the page shows this same code:")));
		box->addWidget(user_code = make_label("userCode"));
		user_code->setTextInteractionFlags(Qt::TextSelectableByMouse | Qt::TextSelectableByKeyboard);
		auto *open = make_button("openPage", "Open approval page", true);
		auto *cancel = make_button("cancelConnect", "Cancel");
		box->addWidget(open);
		box->addWidget(cancel);
		on_click(open, [this] { actions.open_sign_in_page(); });
		on_click(cancel, [this] { actions.cancel_connect(); });
		layout->addWidget(code_box);
		layout->addStretch(1);
	}

	void build_account(QVBoxLayout *layout)
	{
		auto *grid = new QGridLayout;
		add_row(grid, "Church", church = make_label("church"));
		add_row(grid, "Connection", link = make_label("link"));
		add_row(grid, "Subscription", subscription = make_label("subscription"));
		add_row(grid, "Talk time", talk_time = make_label("talkTime"));
		add_row(grid, "Bible version", current_bible = make_label("currentBible"));
		add_row(grid, "Server delay", latency = make_label("serverLatency"));
		layout->addLayout(grid);

		auto *dashboard = make_button("dashboard", "Open VerseFloo Dashboard");
		auto *reconnect = make_button("reconnect", "Reconnect");
		auto *sign_out = make_button("signOut", "Sign Out");
		layout->addWidget(dashboard);
		layout->addWidget(row({reconnect, sign_out}));
		on_click(dashboard, [this] { actions.open_dashboard(); });
		on_click(reconnect, [this] { actions.reconnect(); });

		confirm_sign_out = confirmation("Sign this computer out of VerseFloo?", "confirmSignOut", "Sign Out", "cancelSignOut",
						[this] { actions.sign_out(); });
		layout->addWidget(confirm_sign_out);
		on_click(sign_out, [this] { confirm_sign_out->show(); });
	}

	QWidget *confirmation(const char *question, const char *yes_name, const char *yes_text, const char *no_name, std::function<void()> action)
	{
		auto *box = new QWidget;
		auto *layout = new QVBoxLayout(box);
		layout->setContentsMargins(0, 0, 0, 0);
		layout->addWidget(make_label("", qs(question), "warning"));
		auto *yes = make_button(yes_name, yes_text, true);
		auto *no = make_button(no_name, "Cancel");
		layout->addWidget(row({yes, no}));
		box->hide();
		on_click(yes, [box, run = std::move(action)] {
			box->hide();
			run();
		});
		on_click(no, [box] { box->hide(); });
		return box;
	}

	void build_service(QVBoxLayout *layout)
	{
		auto *grid = new QGridLayout;
		add_row(grid, "Status", session_state = make_label("sessionState"));
		add_row(grid, "On screen", current_item = make_label("currentItem"));
		add_row(grid, "Running for", duration = make_label("duration"));
		add_row(grid, "Audience", audience = make_label("audience"));
		layout->addLayout(grid);

		start_session = make_button("startSession", "Start Session", true);
		stop_session = make_button("stopSession", "Stop Session");
		layout->addWidget(row({start_session, stop_session}));
		on_click(start_session, [this] { send("obs.session.start", {{"listen", false}, {"mode", "auto"}}); });

		confirm_stop = confirmation("Stop the service for every screen and device?", "confirmStop", "Stop Session", "cancelStop",
					    [this] { send("obs.session.stop"); });
		layout->addWidget(confirm_stop);
		on_click(stop_session, [this] { confirm_stop->show(); });
	}

	void build_listening(QVBoxLayout *layout)
	{
		auto *grid = new QGridLayout;
		add_row(grid, "Audio source", audio = combo("audioSource", "Audio source"));
		add_row(grid, "Listening", listening = make_label("listening"));
		add_row(grid, "Speech", speech = make_label("speech"));
		layout->addLayout(grid);

		start_listening = make_button("startListening", "Start Listening", true);
		stop_listening = make_button("stopListening", "Stop Listening");
		takeover = make_button("takeover", "Use this computer's audio instead", true);
		layout->addWidget(row({start_listening, stop_listening}));
		layout->addWidget(takeover);
		takeover->hide();
		QObject::connect(audio, &QComboBox::activated, &self, [this](int index) {
			const QString id = audio->itemData(index).toString();
			if (!id.isEmpty())
				actions.select_audio(id.toStdString());
			render();
		});
		on_click(start_listening, [this] {
			if (joined())
				send("obs.audio.start", {{"takeover", false}});
			else
				send("obs.session.start", {{"listen", true}, {"mode", "auto"}});
		});
		on_click(stop_listening, [this] { send("obs.audio.stop"); });
		on_click(takeover, [this] {
			takeover_offered = false;
			send("obs.audio.start", {{"takeover", true}});
			render();
		});

		mode_auto = make_button("modeAuto", "Auto");
		mode_manual = make_button("modeManual", "Manual");
		auto *modes = new QButtonGroup(&self);
		for (auto *button : {mode_auto, mode_manual}) {
			button->setCheckable(true);
			button->setProperty("mode", true);
			modes->addButton(button);
			// a tick as well, because colour alone is not clear to everyone
			QObject::connect(button, &QPushButton::toggled, button, [button, name = button->text()](bool on) {
				button->setText(on ? QStringLiteral("\u2713 ") + name : name);
			});
		}
		mode_auto->setChecked(true);
		mode_auto->setAccessibleName(QStringLiteral("Automatic display"));
		mode_manual->setAccessibleName(QStringLiteral("Manual display"));
		layout->addWidget(make_label("", QStringLiteral("Show detected content")));
		layout->addWidget(row({mode_auto, mode_manual}));
		on_click(mode_auto, [this] { send("presentation.mode", {{"mode", "auto"}}); });
		on_click(mode_manual, [this] { send("presentation.mode", {{"mode", "manual"}}); });
	}

	void build_scripture(QVBoxLayout *layout)
	{
		layout->addWidget(scripture_reference = make_label("scriptureReference"));
		layout->addWidget(scripture_text = make_label("scriptureText"));
		previous_verse = make_button("previousVerse", "Previous Verse");
		next_verse = make_button("nextVerse", "Next Verse");
		clear_scripture = make_button("clearScripture", "Clear");
		layout->addWidget(row({previous_verse, next_verse}));
		layout->addWidget(clear_scripture);
		on_click(previous_verse, [this] { send("presentation.previous"); });
		on_click(next_verse, [this] { send("presentation.next"); });
		on_click(clear_scripture, [this] { send("presentation.clear"); });

		auto *grid = new QGridLayout;
		add_row(grid, "Translation", translation = combo("translation", "Change translation"));
		layout->addLayout(grid);
		QObject::connect(translation, &QComboBox::activated, &self, [this](int index) {
			const QString code = translation->itemData(index).toString();
			if (session.state && !code.isEmpty() && code != qs(session.state->bible_code))
				send("presentation.version.change", {{"bibleCode", code.toStdString()}});
		});

		layout->addWidget(make_label("", QStringLiteral("Detected references")));
		layout->addWidget(suggestions = list("suggestions", "Detected references"));
		previous_suggestion = make_button("previousSuggestion", "Previous");
		next_suggestion = make_button("nextSuggestion", "Next");
		previous_suggestion->setAccessibleName(QStringLiteral("Previous suggestion"));
		next_suggestion->setAccessibleName(QStringLiteral("Next suggestion"));
		accept = make_button("acceptSuggestion", "Accept and Show", true);
		dismiss = make_button("dismissSuggestion", "Dismiss");
		layout->addWidget(row({previous_suggestion, next_suggestion}));
		layout->addWidget(row({accept, dismiss}));
		QObject::connect(suggestions, &QListWidget::itemSelectionChanged, &self, [this] { update_buttons(); });
		on_click(previous_suggestion, [this] { move_suggestion(-1); });
		on_click(next_suggestion, [this] { move_suggestion(1); });
		on_click(accept, [this] { answer_suggestion("suggestion.accept"); });
		on_click(dismiss, [this] { answer_suggestion("suggestion.dismiss"); });

		reference = new QLineEdit;
		reference->setObjectName(QStringLiteral("reference"));
		reference->setAccessibleName(QStringLiteral("Find a scripture"));
		reference->setPlaceholderText(QStringLiteral("Find a scripture, e.g. John 3:16"));
		reference->setMaxLength(60);
		reference->setMinimumWidth(1);
		show_reference = make_button("showReference", "Show", true);
		layout->addWidget(reference);
		layout->addWidget(show_reference);
		const auto show = [this] {
			const QString text = reference->text().trimmed();
			if (joined() && text.size() >= 2)
				send("presentation.show_scripture", {{"reference", text.toStdString()}});
		};
		on_click(show_reference, show);
		QObject::connect(reference, &QLineEdit::returnPressed, &self, show);
	}

	void build_lyrics(QVBoxLayout *layout)
	{
		layout->addWidget(song_title = make_label("songTitle"));
		layout->addWidget(song_credit = make_label("songCredit"));
		layout->addWidget(song_confidence = make_label("songConfidence"));
		auto *grid = new QGridLayout;
		add_row(grid, "This stanza", current_stanza = make_label("currentStanza"));
		add_row(grid, "Next stanza", next_stanza = make_label("nextStanza"));
		layout->addLayout(grid);
		show_song = make_button("showSong", "Show Lyrics", true);
		clear_lyrics = make_button("clearLyrics", "Clear");
		previous_stanza_button = make_button("previousStanza.button", "Previous Stanza");
		next_stanza_button = make_button("nextStanza.button", "Next Stanza");
		layout->addWidget(row({show_song, clear_lyrics}));
		layout->addWidget(row({previous_stanza_button, next_stanza_button}));
		on_click(show_song, [this] {
			if (session.song)
				send("presentation.show_song", {{"songId", session.song->song_id}, {"stanza", std::max(0, session.song->current)}});
		});
		on_click(clear_lyrics, [this] { send("presentation.clear"); });
		on_click(previous_stanza_button, [this] { send("presentation.previous"); });
		on_click(next_stanza_button, [this] { send("presentation.next"); });

		song_search = new QLineEdit;
		song_search->setObjectName(QStringLiteral("songSearch"));
		song_search->setAccessibleName(QStringLiteral("Find a song"));
		song_search->setPlaceholderText(QStringLiteral("Find a song by title, author or words"));
		song_search->setMaxLength(100);
		song_search->setMinimumWidth(1);
		auto *search = make_button("searchSongs", "Search");
		layout->addWidget(song_search);
		layout->addWidget(search);
		layout->addWidget(song_message = make_label("songMessage"));
		song_message->hide();
		layout->addWidget(songs = list("songs", "Songs found"));
		layout->addWidget(song_credits = make_label("songCredits"));
		song_credits->hide();
		show_selected_song = make_button("showSelectedSong", "Show Lyrics", true);
		add_song = make_button("addSong", "Add to Current Set");
		layout->addWidget(show_selected_song);
		layout->addWidget(add_song);
		const auto find = [this] {
			set_notice(song_message, QStringLiteral("Searching…"));
			actions.search_songs(song_search->text().trimmed().toStdString());
		};
		on_click(search, find);
		QObject::connect(song_search, &QLineEdit::returnPressed, &self, find);
		QObject::connect(songs, &QListWidget::itemSelectionChanged, &self, [this] { update_buttons(); });
		on_click(show_selected_song, [this] {
			if (const SongResult *song = selected_song())
				send("presentation.show_song", {{"songId", song->id}, {"stanza", 0}});
		});
		on_click(add_song, [this] {
			if (const SongResult *song = selected_song())
				actions.add_song(song->id);
		});
	}

	/* ───── appearance ───── */

	/// Adds a field and marks it as edited whenever `changed` (a signal of `w`) says it changed.
	template<typename W, typename Signal>
	void add_field(QGridLayout *grid, const char *key, const char *name, W *w, Signal changed, std::function<Json()> get,
		       std::function<void(const Json &)> set, QWidget *shown = nullptr, std::function<bool()> valid = [] { return true; })
	{
		add_row(grid, name, shown ? shown : w);
		const size_t index = fields.size();
		fields.push_back({key, std::move(get), std::move(set), std::move(valid), false});
		QObject::connect(w, changed, &self, [this, index] {
			Field &f = fields[index];
			f.edited = !same(f.get(), appearance.value(f.key, Json()));
			update_buttons();
		});
	}

	QComboBox *choice_field(QGridLayout *grid, const char *key, const char *name, std::initializer_list<std::pair<const char *, QVariant>> choices)
	{
		auto *box = combo(key, name);
		box->addItem(QStringLiteral("Default"));
		for (const auto &[text, value] : choices)
			box->addItem(qs(text), value);
		add_field(
			grid, key, name, box, &QComboBox::currentIndexChanged,
			[box]() -> Json {
				const QVariant value = box->currentData();
				if (!value.isValid())
					return nullptr;
				return value.typeId() == QMetaType::Bool ? Json(value.toBool()) : Json(value.toString().toStdString());
			},
			[box](const Json &value) {
				if (value.is_boolean()) {
					box->setCurrentIndex(std::max(0, box->findData(value.get<bool>())));
				} else if (value.is_string()) {
					const QString text = qs(value.get<std::string>());
					int index = box->findData(text);
					if (index < 0) { // such as a font this computer does not have
						box->addItem(text, text);
						index = box->count() - 1;
					}
					box->setCurrentIndex(index);
				} else {
					box->setCurrentIndex(0);
				}
			});
		return box;
	}

	/// Its lowest value, one below `min`, means "Default".
	void number_field(QGridLayout *grid, const char *key, const char *name, int min, int max, int step, const char *suffix)
	{
		auto *box = input(new QSpinBox, key, name);
		box->setRange(min - 1, max);
		box->setSingleStep(step);
		box->setSuffix(qs(suffix));
		box->setSpecialValueText(QStringLiteral("Default"));
		add_field(
			grid, key, name, box, &QSpinBox::valueChanged,
			[box]() -> Json { return box->value() == box->minimum() ? Json() : Json(box->value()); },
			[box](const Json &value) { box->setValue(value.is_number() ? int(std::lround(value.get<double>())) : box->minimum()); });
	}

	void colour_field(QGridLayout *grid, const char *key, const char *name)
	{
		auto *edit = input(new QLineEdit, key, name);
		edit->setPlaceholderText(QStringLiteral("Default"));
		edit->setMaxLength(7);
		auto *pick = make_button("", "Choose");
		pick->setAccessibleName(QStringLiteral("Choose: ") + qs(name));
		on_click(pick, [this, edit] {
			auto *dialog = new QColorDialog(QColor(edit->text()), &self);
			dialog->setAttribute(Qt::WA_DeleteOnClose);
			QObject::connect(dialog, &QColorDialog::colorSelected, edit, [edit](const QColor &c) { edit->setText(c.name().toUpper()); });
			dialog->open(); // unlike exec(), this does not hold up the caller
		});
		add_field(
			grid, key, name, edit, &QLineEdit::textChanged,
			[edit]() -> Json {
				const QString text = edit->text().trimmed().toUpper();
				return text.isEmpty() ? Json() : Json(text.toStdString());
			},
			[edit](const Json &value) {
				const QString text = value.is_string() ? qs(value.get<std::string>()) : QString();
				if (edit->text() != text)
					edit->setText(text); // setting it every time would move the cursor
			},
			row({edit, pick}),
			[edit] {
				static const QRegularExpression colour(QStringLiteral("^#[0-9A-F]{6}$"));
				const QString text = edit->text().trimmed().toUpper();
				return text.isEmpty() || colour.match(text).hasMatch();
			});
	}

	void build_appearance(QVBoxLayout *layout)
	{
		auto *grid = new QGridLayout;
		const std::initializer_list<std::pair<const char *, QVariant>> themes = {
			{"Classic", QStringLiteral("classic")}, {"Light", QStringLiteral("light")}, {"High contrast", QStringLiteral("high-contrast")}};
		choice_field(grid, "theme", "Scripture theme", themes);
		choice_field(grid, "lyricsTheme", "Lyrics theme", themes);
		auto *fonts = choice_field(grid, "fontFamily", "Font", {});
		{
			// only names the API accepts; the rest could never be saved
			static const QRegularExpression plain(QStringLiteral("^[\\p{L}\\p{N} ._-]{1,80}$"), QRegularExpression::UseUnicodePropertiesOption);
			const QSignalBlocker quiet(fonts);
			for (const QString &family : QFontDatabase::families()) {
				if (plain.match(family).hasMatch() && !QFontDatabase::isPrivateFamily(family))
					fonts->addItem(family, family);
			}
		}
		number_field(grid, "fontSize", "Font size", 12, 300, 2, "");
		choice_field(grid, "align", "Alignment",
			     {{"Left", QStringLiteral("left")}, {"Centre", QStringLiteral("center")}, {"Right", QStringLiteral("right")}});
		colour_field(grid, "textColor", "Text colour");
		colour_field(grid, "backgroundColor", "Background");

		auto *opacity = input(new QSlider(Qt::Horizontal), "backgroundOpacity", "Background opacity");
		auto *opacity_text = make_label("backgroundOpacityText", QStringLiteral("Default"));
		opacity->setRange(-1, 100);
		opacity->setValue(-1);
		QObject::connect(opacity, &QSlider::valueChanged, opacity_text,
				 [opacity_text](int v) { opacity_text->setText(v < 0 ? QStringLiteral("Default") : QStringLiteral("%1%").arg(v)); });
		add_field(
			grid, "backgroundOpacity", "Opacity", opacity, &QSlider::valueChanged,
			[opacity]() -> Json { return opacity->value() < 0 ? Json() : Json(opacity->value() / 100.0); },
			[opacity, opacity_text](const Json &value) {
				const int v = value.is_number() ? percent(value.get<double>()) : -1;
				opacity->setValue(v);
				opacity_text->setText(v < 0 ? QStringLiteral("Default") : QStringLiteral("%1%").arg(v));
			},
			row({opacity, opacity_text}));

		auto *spacing = input(new QDoubleSpinBox, "lineSpacing", "Line spacing");
		spacing->setDecimals(2);
		spacing->setRange(0.75, 3);
		spacing->setSingleStep(0.05);
		spacing->setSpecialValueText(QStringLiteral("Default"));
		add_field(
			grid, "lineSpacing", "Line spacing", spacing, &QDoubleSpinBox::valueChanged,
			[spacing]() -> Json {
				const double v = std::round(spacing->value() * 100) / 100;
				return v < 0.8 ? Json() : Json(v);
			},
			[spacing](const Json &value) { spacing->setValue(value.is_number() ? value.get<double>() : spacing->minimum()); });

		number_field(grid, "margin", "Margins", 0, 500, 5, " px");
		choice_field(grid, "transition", "Transition", {{"None", QStringLiteral("none")}, {"Fade", QStringLiteral("fade")}});
		number_field(grid, "transitionMs", "Fade time", 0, 3000, 50, " ms");
		const std::initializer_list<std::pair<const char *, QVariant>> show = {{"Show", true}, {"Hide", false}};
		choice_field(grid, "showReference", "Reference", show);
		choice_field(grid, "showTranslation", "Bible version", show);
		choice_field(grid, "showAttribution", "Copyright", show);
		choice_field(grid, "showTitle", "Song title", show);
		choice_field(grid, "showCredits", "Song credits", show);
		layout->addLayout(grid);

		apply_appearance = make_button("applyAppearance", "Apply", true);
		reset_appearance = make_button("resetAppearance", "Undo Changes");
		layout->addWidget(row({apply_appearance, reset_appearance}));
		on_click(apply_appearance, [this] {
			// the server replaces all the settings, so start from its current ones
			Json next = appearance;
			for (const Field &f : fields) {
				if (!f.edited)
					continue;
				Json value = f.get();
				if (value.is_null())
					next.erase(f.key);
				else
					next[f.key] = std::move(value);
			}
			send("presentation.settings.update", {{"appearance", std::move(next)}});
		});
		on_click(reset_appearance, [this] {
			for (Field &f : fields)
				f.edited = false;
			render();
		});
	}

	void render_appearance()
	{
		if (session.state && session.state->appearance_json != appearance_json) {
			appearance_json = session.state->appearance_json;
			appearance = Json::parse(session.state->appearance_json, nullptr, false);
			if (!appearance.is_object())
				appearance = Json::object();
		}
		for (Field &f : fields) {
			const Json value = appearance.value(f.key, Json());
			if (f.edited && same(f.get(), value))
				f.edited = false; // saved
			if (!f.edited) {
				QWidget *w = self.findChild<QWidget *>(qs(f.key));
				const QSignalBlocker quiet(w);
				f.set(value);
			}
		}
	}

	/* ───── actions ───── */

	void send(const char *type, const Json &command_fields = Json::object())
	{
		if (actions.command(type, dump(command_fields)))
			return;
		problem = QStringLiteral("That could not be sent. Please try again.");
		render(); // puts the controls back to the real values
	}

	static int selected_row(const QListWidget *list)
	{
		// not currentRow(): keyboard focus can set that without the user choosing anything
		const auto items = list->selectedItems();
		return items.isEmpty() ? -1 : list->row(items.front());
	}

	void move_suggestion(int step)
	{
		if (suggestions->count() > 0)
			suggestions->setCurrentRow(std::clamp(selected_row(suggestions) + step, 0, suggestions->count() - 1));
	}

	void answer_suggestion(const char *type)
	{
		const int index = selected_row(suggestions);
		if (index >= 0)
			send(type, {{"suggestionId", suggestions->item(index)->data(Qt::UserRole).toString().toStdString()}});
	}

	const SongResult *selected_song() const
	{
		const int index = selected_row(songs);
		return index >= 0 && index < int(results.size()) ? &results[size_t(index)] : nullptr;
	}

	/* ───── service clock ───── */

	/// Call it for every new state, even while the dock is closed, so the clock starts at the right moment.
	void set_clock()
	{
		const std::string running = joined() ? session.state->session_id : std::string();
		if (running == clock_session && session.usage.session_seconds == clock_start)
			return;
		clock_session = running;
		clock_start = session.usage.session_seconds;
		clock.start();
	}

	void render_clock()
	{
		if (clock_session.empty()) {
			duration->setText(QStringLiteral("Not running"));
			return;
		}
		const int64_t t = clock_start + clock.elapsed() / 1000;
		const QLatin1Char zero('0');
		duration->setText(QStringLiteral("%1:%2:%3").arg(t / 3600).arg(t / 60 % 60, 2, 10, zero).arg(t % 60, 2, 10, zero));
	}

	/* ───── showing ───── */

	/// Replaces a list's rows ({ID, text}) only when they changed, and keeps the same row selected.
	static void fill_list(QListWidget *list, const std::vector<std::pair<QString, QString>> &rows)
	{
		bool changed = list->count() != int(rows.size());
		for (int i = 0; !changed && i < list->count(); i++)
			changed = list->item(i)->data(Qt::UserRole).toString() != rows[size_t(i)].first || list->item(i)->text() != rows[size_t(i)].second;
		if (!changed)
			return;
		const int old = selected_row(list);
		const QString selected = old < 0 ? QString() : list->item(old)->data(Qt::UserRole).toString();
		const QSignalBlocker quiet(list);
		list->clear();
		for (const auto &[id, text] : rows) {
			auto *item = new QListWidgetItem(text, list);
			item->setData(Qt::UserRole, id);
		}
		list->setCurrentRow(-1);
		for (int i = 0; i < list->count(); i++) {
			if (old >= 0 && list->item(i)->data(Qt::UserRole).toString() == selected)
				list->setCurrentRow(i);
		}
	}

	/// The same for a drop-down. It is left alone while the user has it open.
	static void fill_combo(QComboBox *box, const std::vector<std::pair<QString, QString>> &rows, const QString &selected)
	{
		if (box->view()->isVisible())
			return;
		const QSignalBlocker quiet(box);
		bool changed = box->count() != int(rows.size());
		for (int i = 0; !changed && i < box->count(); i++)
			changed = box->itemData(i).toString() != rows[size_t(i)].first || box->itemText(i) != rows[size_t(i)].second;
		if (changed) {
			box->clear();
			for (const auto &[id, text] : rows)
				box->addItem(text, id);
		}
		box->setCurrentIndex(box->findData(selected));
	}

	/// Nothing from one account may be seen by the next one to sign in.
	void forget_account()
	{
		problem.clear();
		takeover_offered = false;
		if (!built)
			return;
		results.clear();
		songs->clear();
		set_notice(song_message, {});
		song_search->clear();
		reference->clear();
		confirm_stop->hide();
		confirm_sign_out->hide();
		appearance = Json::object();
		appearance_json.clear();
		for (Field &f : fields)
			f.edited = false;
	}

	void render()
	{
		if (!built)
			return;
		const bool signed_out = session.link == Link::SignedOut;
		sign_in_page->setVisible(signed_out);
		main_page->setVisible(!signed_out);
		brand_link->setText(signed_out ? QString() : link_text(session));
		set_notice(message, problem);
		set_notice(notice, qs(session.notice_message));
		update_advised->setVisible(session.update_advised);
		update_available->setText(QStringLiteral("VerseFloo for OBS %1 is available.").arg(update_version));
		update_box->setVisible(!update_version.isEmpty());
		not_saved_label->setVisible(not_saved);
		backup_warning->setVisible(session.backup_speech);
		render_sign_in();
		render_account();
		render_session();
		render_scripture();
		render_lyrics();
		render_appearance();
		update_buttons();
	}

	void render_sign_in()
	{
		using Phase = SignInState::Phase;
		const bool waiting = sign_in.phase == Phase::Waiting;
		const bool starting = sign_in.phase == Phase::Starting;
		sign_in_state->setText(link_text(session));
		QString text = QStringLiteral("Connect your VerseFloo account to show scriptures and lyrics in OBS. You sign in with your browser, so OBS never sees your password.");
		if (sign_in.phase == Phase::Failed && !sign_in.message.empty())
			text = qs(sign_in.message);
		sign_in_message->setText(text);
		sign_in_message->setVisible(!waiting);
		user_code->setText(waiting ? qs(sign_in.user_code) : QString());
		code_box->setVisible(waiting);
		connect_button->setVisible(!waiting);
		connect_button->setEnabled(!starting);
		connect_button->setText(starting ? QStringLiteral("Starting…") : QStringLiteral("Connect Account"));
	}

	void render_account()
	{
		const bool known = !session.church.empty();
		church->setText(qs(session.church));
		link->setText(link_text(session));
		subscription->setText(subscription_name(session.subscription_state));
		const Usage &u = session.usage;
		talk_time->setText(known ? QStringLiteral("%1 left of %2").arg(hours(u.remaining_seconds), hours(u.allowance_seconds)) : QString());
		current_bible->setText(qs(session.state ? session.state->bible_code : session.default_bible_code));
		latency->setText(session.latency_ms ? QStringLiteral("%1 ms").arg(*session.latency_ms) : QStringLiteral("Not measured yet"));
	}

	void render_session()
	{
		const bool on = joined();
		const bool is_listening = on && session.state->listening;
		session_state->setText(session.link != Link::Connected ? QStringLiteral("Not connected")
				       : on                            ? (is_listening ? QStringLiteral("Live and listening") : QStringLiteral("Live"))
				       : session.joined                ? QStringLiteral("Updating")
								       : QStringLiteral("No service is running"));
		render_clock();
		audience->setText(!on                   ? QStringLiteral("Not running")
				  : session.screens == 1 ? QStringLiteral("1 screen open")
							 : QStringLiteral("%1 screens open").arg(session.screens));
		QString showing_now = QStringLiteral("Nothing");
		if (showing(ItemKind::Scripture))
			showing_now = qs(session.item.reference);
		else if (showing(ItemKind::Lyrics))
			showing_now = qs(session.item.title) + (session.item.stanza_label.empty() ? QString() : QStringLiteral(", ") + qs(session.item.stanza_label));
		current_item->setText(showing_now);

		QString source = QStringLiteral("Off");
		if (is_listening) {
			if (session.publishing)
				source = QStringLiteral("Listening to this computer");
			else if (session.state->publisher)
				source = QStringLiteral("Listening to ") + qs(session.state->publisher->label);
			else
				source = QStringLiteral("Waiting for audio");
		}
		listening->setText(source);
		QString provider = is_listening ? qs(session.speech_provider) : QString();
		if (!provider.isEmpty() && session.speech_latency_ms)
			provider += QStringLiteral(", %1 ms").arg(*session.speech_latency_ms);
		speech->setText(provider.isEmpty() ? QStringLiteral("Off") : provider);
		if (!is_listening || session.publishing || !session.state->publisher)
			takeover_offered = false; // there is nothing left to take over
		takeover->setVisible(takeover_offered);
		start_listening->setVisible(!(on && session.publishing));
		stop_listening->setVisible(is_listening);
		if (on)
			(session.state->auto_mode ? mode_auto : mode_manual)->setChecked(true);
		else
			confirm_stop->hide();

		std::vector<std::pair<QString, QString>> choices;
		const QString selected = qs(actions.selected_audio());
		bool found = false;
		for (const AudioChoice &c : actions.audio_choices()) {
			found = found || qs(c.id) == selected;
			choices.emplace_back(qs(c.id), qs(c.name));
		}
		audio_ready = found;
		// never switch to another microphone unless the user chooses it
		if (!found)
			choices.insert(choices.begin(), {QString(), QStringLiteral("Choose an audio source")});
		fill_combo(audio, choices, found ? selected : QString());
	}

	void render_scripture()
	{
		const bool on = showing(ItemKind::Scripture);
		const Item &item = session.item;
		scripture_reference->setText(!on                        ? QStringLiteral("No scripture on screen")
					     : item.translation.empty() ? qs(item.reference)
									: QStringLiteral("%1 (%2)").arg(qs(item.reference), qs(item.translation)));
		scripture_text->setText(on ? qs(item.text) : QString());
		scripture_text->setVisible(on);

		std::vector<std::pair<QString, QString>> versions;
		for (const Translation &t : session.translations)
			versions.emplace_back(qs(t.code), QStringLiteral("%1 (%2)").arg(qs(t.name), qs(t.code)));
		fill_combo(translation, versions, qs(session.state ? session.state->bible_code : session.default_bible_code));

		std::vector<std::pair<QString, QString>> found;
		if (joined()) {
			for (const Suggestion &s : session.suggestions)
				found.emplace_back(qs(s.id), QStringLiteral("%1 (%2%)").arg(qs(s.reference)).arg(percent(s.confidence)));
		}
		fill_list(suggestions, found);
	}

	void render_lyrics()
	{
		const SongFollow *song = joined() && session.song ? &*session.song : nullptr;
		const auto stanza = [song](int index) {
			return song && index >= 0 && index < int(song->stanzas.size()) ? qs(song->stanzas[size_t(index)]) : QString();
		};
		song_title->setText(song ? qs(song->title) : QStringLiteral("No song detected"));
		set_notice(song_credit, song ? qs(song->credit) : QString());
		set_notice(song_confidence, song ? QStringLiteral("%1% match").arg(percent(song->confidence)) : QString());
		current_stanza->setText(stanza(song ? song->current : -1));
		next_stanza->setText(stanza(song ? song->current + 1 : -1));
	}

	void update_buttons()
	{
		const bool connected = session.link == Link::Connected;
		const bool on = joined();
		const bool can_start = connected && !session.joined && session.can_go_live;
		start_session->setEnabled(can_start);
		stop_session->setEnabled(on);
		start_listening->setEnabled(audio_ready && (on ? !session.publishing : can_start));
		stop_listening->setEnabled(on && session.state->listening);
		takeover->setEnabled(on && audio_ready);
		mode_auto->setEnabled(on);
		mode_manual->setEnabled(on);
		translation->setEnabled(on);

		for (auto *button : {previous_verse, next_verse, clear_scripture})
			button->setEnabled(showing(ItemKind::Scripture));
		for (auto *button : {previous_stanza_button, next_stanza_button, clear_lyrics})
			button->setEnabled(showing(ItemKind::Lyrics));
		show_reference->setEnabled(on);
		const bool suggestion = on && selected_row(suggestions) >= 0;
		accept->setEnabled(suggestion);
		dismiss->setEnabled(suggestion);
		previous_suggestion->setEnabled(on && suggestions->count() > 0);
		next_suggestion->setEnabled(on && suggestions->count() > 0);
		show_song->setEnabled(on && session.song);

		const SongResult *song = selected_song();
		show_selected_song->setEnabled(on && song);
		add_song->setEnabled(song && !song->in_set);
		add_song->setText(song && song->in_set ? QStringLiteral("Already in Current Set") : QStringLiteral("Add to Current Set"));
		set_notice(song_credits, song ? qs(song->credits) : QString());

		const bool edited = std::any_of(fields.begin(), fields.end(), [](const Field &f) { return f.edited; });
		const bool valid = std::all_of(fields.begin(), fields.end(), [](const Field &f) { return !f.edited || f.valid(); });
		apply_appearance->setEnabled(on && edited && valid);
		reset_appearance->setEnabled(edited);
	}

	bool audio_ready = false;
};

Dock::Dock(DockActions &actions, QWidget *parent) : QWidget(parent), impl_(std::make_unique<Impl>(*this, actions))
{
	setMinimumSize(280, 240); // narrower, its contents would be cut off
}

QSize Dock::sizeHint() const
{
	return {340, 640}; // also used before the contents exist
}

void Dock::showEvent(QShowEvent *event)
{
	QWidget::showEvent(event);
	if (impl_->built)
		return;
	// by now the dock is already inside OBS, so Qt applies OBS's theme only once
	impl_->build();
	impl_->built = true;
	impl_->render();

	// OBS can save the size of a floating dock before it was ever opened, which is tiny. Any larger size
	// was chosen by the user.
	auto *holder = qobject_cast<QDockWidget *>(parentWidget());
	if (holder && holder->isFloating() && holder->height() < 300)
		holder->resize(holder->sizeHint().expandedTo(sizeHint()));
}

Dock::~Dock()
{
	// the children outlive impl_, and destroying them can send signals that use it
	for (QObject *child : findChildren<QObject *>())
		child->disconnect(this);
}

void Dock::show_state(const SessionSnapshot &session, const SignInState &sign_in, bool not_saved)
{
	if (session.link == Link::SignedOut && impl_->session.link != Link::SignedOut)
		impl_->forget_account();
	impl_->session = session;
	impl_->sign_in = sign_in;
	impl_->not_saved = not_saved;
	impl_->set_clock();
	impl_->render();
}

void Dock::show_result(const CommandResult &result)
{
	if (impl_->session.link == Link::SignedOut)
		return; // it belongs to the previous account
	if (result.ok)
		impl_->problem.clear();
	else
		impl_->problem = result.message.empty() ? QStringLiteral("That did not work. Please try again.") : qs(result.message);
	if (!result.ok && result.code == "publisher_active")
		impl_->takeover_offered = true;
	impl_->render();
}

void Dock::show_songs(const std::vector<SongResult> &songs, const std::string &error)
{
	if (impl_->session.link == Link::SignedOut || !impl_->built)
		return; // nothing can be searched for before the dock is opened
	set_notice(impl_->song_message, !error.empty() ? qs(error) : songs.empty() ? QStringLiteral("No songs found") : QString());
	if (error.empty()) {
		impl_->results = songs;
		std::vector<std::pair<QString, QString>> rows;
		for (const SongResult &s : songs)
			rows.emplace_back(qs(s.id), qs(s.title) + QStringLiteral("\n") + qs(s.author) + (s.in_set ? QStringLiteral(" (in current set)") : QString()));
		impl_->fill_list(impl_->songs, rows);
	}
	impl_->update_buttons();
}

void Dock::forget_account()
{
	impl_->forget_account();
	impl_->render();
}

void Dock::show_message(const std::string &message)
{
	impl_->problem = qs(message);
	impl_->render();
}

void Dock::show_update(const std::string &version)
{
	impl_->update_version = qs(version);
	impl_->render();
}

} // namespace versefloo
