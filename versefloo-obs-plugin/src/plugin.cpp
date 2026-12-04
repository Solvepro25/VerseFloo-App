// SPDX-License-Identifier: GPL-2.0-or-later
// Plugin entry points and everything that touches OBS's dock, events and saved settings. OBS calls all
// of it on its main thread, except the source signals.
#include <obs-frontend-api.h>
#include <obs-module.h>

#include <QApplication>
#include <QByteArray>
#include <QDesktopServices>
#include <QMetaObject>
#include <QObject>
#include <QPointer>
#include <QString>
#include <QSysInfo>
#include <QtGlobal>

#include <exception>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "audio/obs_audio.hpp"
#include "auth/sign_in.hpp"
#include "dock/controller.hpp"
#include "session/session_manager.hpp"
#include "sources/obs_source.hpp"

OBS_DECLARE_MODULE()
OBS_MODULE_AUTHOR("VerseFloo")

namespace {
using namespace versefloo;

constexpr const char *kApi = "https://api.versefloo.com";
/// The entry's name in the operating system's secure storage. Changing it would sign every user out.
constexpr const char *kStoreName = "VerseFloo for OBS Studio";
/// OBS saves the dock's position under this name, so it must never change.
constexpr const char *kDockId = "versefloo-control-dock";
/// Our settings in the scene collection. They must never include tokens, account details or content.
constexpr const char *kSettings = "versefloo";
constexpr const char *kAudioSource = "audio_source";
/// Each one can change the list of audio sources. OBS can send them from any thread.
constexpr const char *kSourceSignals[] = {"source_create", "source_remove", "source_destroy", "source_rename"};

const char *link_name(Link link)
{
	switch (link) {
	case Link::Disconnected:
		return "disconnected";
	case Link::Connecting:
		return "connecting";
	case Link::Connected:
		return "connected";
	case Link::Reconnecting:
		return "reconnecting";
	case Link::SignedOut:
		return "signed out";
	}
	return "unknown";
}

/// The API's address. Developers can use VERSEFLOO_API_URL instead: it must be https://, or http:// on
/// this computer. A saved sign-in is never sent to a different address from the one it came from.
std::optional<Endpoint> api_endpoint()
{
	const QByteArray custom = qgetenv("VERSEFLOO_API_URL");
	if (custom.isEmpty())
		return parse_endpoint(kApi);
	blog(LOG_WARNING, "[versefloo] Using the API address in VERSEFLOO_API_URL");
	return parse_endpoint(custom.toStdString());
}

/// What the approval page shows about this computer.
ClientInfo client_info()
{
	ClientInfo info;
	// the API refuses control and invisible formatting characters, and names over 60 characters
	QString name;
	for (const QChar c : QSysInfo::machineHostName()) {
		if (c.isPrint() && !c.isSurrogate() && name.size() < 60)
			name += c;
	}
	name = name.trimmed();
	info.name = name.isEmpty() ? std::string("OBS Studio") : name.toStdString();
#if defined(_WIN32)
	info.os = "windows";
#elif defined(__APPLE__)
	info.os = "macos";
#else
	info.os = "linux";
#endif
	info.os_version = QSysInfo::productVersion().left(40).toStdString();
	info.arch = QSysInfo::buildCpuArchitecture() == QLatin1String("arm64") ? "arm64" : "x64";
	// the text version can contain distribution details that the API does not accept
	const uint32_t v = obs_get_version();
	info.obs_version = std::to_string((v >> 24) & 0xFF) + "." + std::to_string((v >> 16) & 0xFF) + "." + std::to_string(v & 0xFFFF);
	info.plugin_version = VERSEFLOO_PLUGIN_VERSION;
	return info;
}

/// Every OBS input that can produce sound. It only copies names and IDs, because OBS holds a lock while
/// it lists them.
std::vector<AudioChoice> audio_choices()
{
	std::vector<AudioChoice> choices;
	obs_enum_sources(
		[](void *data, obs_source_t *source) {
			const char *id = obs_source_get_uuid(source);
			const char *name = obs_source_get_name(source);
			if (obs_source_get_type(source) == OBS_SOURCE_TYPE_INPUT && (obs_source_get_output_flags(source) & OBS_SOURCE_AUDIO) &&
			    !obs_source_removed(source) && id && name)
				static_cast<std::vector<AudioChoice> *>(data)->push_back({id, name});
			return true;
		},
		&choices);
	return choices;
}

/// True when OBS's interface is running. Another program can load OBS plugins without it, and then Qt
/// cannot be used for the dock or for drawing text.
bool has_interface()
{
	return qobject_cast<QApplication *>(QCoreApplication::instance()) != nullptr;
}

/// Everything the plugin owns. Members are destroyed in reverse order: the subscription, the dock's
/// controller and its workers, the drawing thread, the manager and its worker, then the sign-in they use.
struct Runtime {
	std::shared_ptr<SignIn> sign_in;
	std::unique_ptr<SessionManager> manager;
	RenderQueue drawing;
	std::string audio_source; ///< The chosen source's UUID, or empty. Main thread only.
	std::unique_ptr<DockController> controller;
	QPointer<Dock> dock; ///< OBS owns it once it is added.
	bool signals_connected = false;
	std::optional<Link> logged; ///< Used only on the manager's worker.
	Subscription link_log;
	/// Audio capture lives on the main thread; the context drops queued updates once it is deleted.
	std::unique_ptr<ObsAudioCapture> capture;
	std::unique_ptr<QObject> main_thread = std::make_unique<QObject>();
	std::optional<bool> wants_audio; ///< Used only on the manager's worker.
	bool audio_signal_connected = false;
	Subscription audio_watch;

	explicit Runtime(const Endpoint &api)
		: sign_in(std::make_shared<SignIn>(api, make_system_store(kStoreName), client_info(), SignIn::Options{})),
		  manager(std::make_unique<SessionManager>(api, sign_in, SessionManager::Options{}))
	{
		// logs only the connection state: never content, account details or tokens
		link_log = manager->on_change([this](const SnapshotPtr &s) {
			if (logged == s->link)
				return;
			logged = s->link;
			blog(LOG_INFO, "[versefloo] Connection: %s", link_name(s->link));
		});
		sign_in->on_signed_in([m = manager.get()] { m->reconnect(); });

		capture = std::make_unique<ObsAudioCapture>(*manager);
		audio_watch = manager->on_change([this](const SnapshotPtr &s) {
			const bool wanted = s->publishing && s->link == Link::Connected;
			if (std::exchange(wants_audio, wanted) != wanted)
				queue_audio_update();
		});

		DockHost host;
		host.audio_choices = audio_choices;
		host.selected_audio = [this] { return audio_source; };
		host.select_audio = [this](const std::string &id) {
			audio_source = id;
			update_audio();
		};
		host.open_url = [](const QUrl &url) { QDesktopServices::openUrl(url); };
		controller = std::make_unique<DockController>(api, sign_in, *manager, std::move(host));
		manager->start();
	}

	void add_sources()
	{
		const char *data = obs_get_module_data_path(obs_current_module());
		if (!data || !load_fonts(QString::fromUtf8(data) + QStringLiteral("/fonts")))
			blog(LOG_WARNING, "[versefloo] The included fonts could not be loaded, so another font will be used");
		register_sources(*manager, drawing);
		blog(LOG_INFO, "[versefloo] Sources registered");
	}

	/// Call it after everything that can fail, because OBS keeps the dock if this works.
	void add_dock()
	{
		dock = controller->create_dock();
		if (!obs_frontend_add_dock_by_id(kDockId, "VerseFloo", dock.data())) {
			delete dock; // OBS takes it over only when it works
			blog(LOG_ERROR, "[versefloo] The dock could not be added");
			return;
		}
		for (const char *signal : kSourceSignals)
			signal_handler_connect(obs_get_signal_handler(), signal, sources_changed, controller.get());
		signals_connected = true;
		signal_handler_connect(obs_get_signal_handler(), "source_remove", source_removed, this);
		audio_signal_connected = true;
		blog(LOG_INFO, "[versefloo] Dock added");
	}

	/// OBS's interface is closing. It turns its frontend API off straight after this, so this is the last
	/// time the dock can be removed. Removing it deletes it.
	void remove_dock()
	{
		disconnect_signals();
		if (!dock)
			return;
		obs_frontend_remove_dock(kDockId);
		blog(LOG_INFO, dock ? "[versefloo] The dock could not be removed" : "[versefloo] Dock removed");
	}

	static void sources_changed(void *data, calldata_t *) { static_cast<DockController *>(data)->refresh(); }

	/// Runs update_audio() soon on the main thread. Any thread.
	void queue_audio_update()
	{
		QMetaObject::invokeMethod(main_thread.get(), [this] { update_audio(); }, Qt::QueuedConnection);
	}

	/// Main thread. Captures the chosen source while this OBS is the connected audio source.
	void update_audio()
	{
		if (!capture)
			return; // OBS is closing
		const SnapshotPtr s = manager->snapshot();
		capture->update(s->publishing && s->link == Link::Connected, audio_source);
	}

	/// OBS can send it from any thread. If the source being captured was deleted, stop listening rather
	/// than leave the session expecting audio that will never come.
	static void source_removed(void *data, calldata_t *call)
	{
		auto *self = static_cast<Runtime *>(data);
		obs_source_t *source = static_cast<obs_source_t *>(calldata_ptr(call, "source"));
		const char *id = source ? obs_source_get_uuid(source) : nullptr;
		if (!id)
			return;
		QMetaObject::invokeMethod(
			self->main_thread.get(),
			[self, removed = std::string(id)] {
				if (!self->capture || removed != self->capture->capturing())
					return;
				self->update_audio();
				self->manager->command("obs.audio.stop");
				blog(LOG_WARNING, "[versefloo] The audio source being listened to was deleted, so listening stopped");
			},
			Qt::QueuedConnection);
	}

	/// Stops audio capture and everything that can start it again.
	void stop_audio()
	{
		audio_watch.reset();
		if (std::exchange(audio_signal_connected, false))
			signal_handler_disconnect(obs_get_signal_handler(), "source_remove", source_removed, this);
		main_thread.reset(); // drops updates still queued
		capture.reset();
	}

	/// Waits for any signal still running on another thread, so the controller can then be destroyed.
	void disconnect_signals()
	{
		if (!std::exchange(signals_connected, false))
			return;
		for (const char *signal : kSourceSignals)
			signal_handler_disconnect(obs_get_signal_handler(), signal, sources_changed, controller.get());
	}

	/// OBS is saving or loading a scene collection.
	void save_or_load(obs_data_t *data, bool saving)
	{
		if (saving) {
			obs_data_t *settings = obs_data_create();
			obs_data_set_string(settings, kAudioSource, audio_source.c_str());
			obs_data_set_obj(data, kSettings, settings);
			obs_data_release(settings);
			return;
		}
		obs_data_t *settings = data ? obs_data_get_obj(data, kSettings) : nullptr;
		const char *saved = settings ? obs_data_get_string(settings, kAudioSource) : "";
		audio_source = saved ? saved : "";
		obs_data_release(settings);
		update_audio();
		controller->refresh();
	}

	void on_event(enum obs_frontend_event event)
	{
		if (event == OBS_FRONTEND_EVENT_SCENE_COLLECTION_CLEANUP) {
			audio_source.clear(); // source IDs belong to one scene collection
			update_audio(); // lets go of the source before OBS deletes it
		} else if (event == OBS_FRONTEND_EVENT_EXIT) {
			stop_audio();
			remove_dock();
		}
		if (event == OBS_FRONTEND_EVENT_FINISHED_LOADING || event == OBS_FRONTEND_EVENT_SCENE_COLLECTION_CHANGED ||
		    event == OBS_FRONTEND_EVENT_SCENE_COLLECTION_CLEANUP)
			controller->refresh();
	}

	~Runtime()
	{
		stop_audio(); // first, so OBS's audio threads call nothing of ours
		release_sources();
		disconnect_signals();
		delete dock; // only if OBS never removed it: its buttons use the controller
		controller.reset(); // finishes a sign-out the user has just chosen
		// browser sign-in calls the manager, so it must stop first
		sign_in->cancel();
		sign_in->on_signed_in(nullptr);
		manager->stop();
	}

	Runtime(const Runtime &) = delete;
	Runtime &operator=(const Runtime &) = delete;
};

std::unique_ptr<Runtime> runtime;

/* OBS's callbacks. An exception must never reach OBS. They do nothing once the plugin has stopped. */

void frontend_event(enum obs_frontend_event event, void *)
{
	try {
		if (runtime)
			runtime->on_event(event);
	} catch (const std::exception &e) {
		blog(LOG_ERROR, "[versefloo] Event failed: %s", e.what());
	}
}

void frontend_save(obs_data_t *data, bool saving, void *)
{
	try {
		if (runtime)
			runtime->save_or_load(data, saving);
	} catch (const std::exception &e) {
		blog(LOG_ERROR, "[versefloo] Settings failed: %s", e.what());
	}
}
} // namespace

MODULE_EXPORT const char *obs_module_name(void)
{
	return "VerseFloo";
}

MODULE_EXPORT const char *obs_module_description(void)
{
	return "VerseFloo scriptures and lyrics for OBS Studio";
}

bool obs_module_load(void)
{
	const auto api = api_endpoint();
	if (!api) {
		blog(LOG_ERROR, "[versefloo] The API address is not valid");
		return false;
	}
	try {
		runtime = std::make_unique<Runtime>(*api);
		if (has_interface()) {
			runtime->add_sources();
			runtime->add_dock();
		}
		obs_frontend_add_event_callback(frontend_event, nullptr);
		obs_frontend_add_save_callback(frontend_save, nullptr);
	} catch (const std::exception &e) {
		// an exception must never reach OBS
		blog(LOG_ERROR, "[versefloo] Could not start: %s", e.what());
		runtime.reset();
		return false;
	}
	blog(LOG_INFO, "[versefloo] Version %s loaded (built for OBS %d.%d, running in OBS %s with Qt %s)",
	     VERSEFLOO_PLUGIN_VERSION, LIBOBS_API_MAJOR_VER, LIBOBS_API_MINOR_VER, obs_get_version_string(), qVersion());
	return true;
}

void obs_module_unload(void)
{
	runtime.reset(); // waits for every thread, so no plugin code is running when OBS unloads the file
	blog(LOG_INFO, "[versefloo] Unloaded");
}
