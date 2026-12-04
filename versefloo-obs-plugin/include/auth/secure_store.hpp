// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once

#include <memory>
#include <string>

namespace versefloo {

/// Keeps one secret in the operating system's secure storage, never in OBS's files.
/// Windows: Credential Manager. macOS: Keychain. Linux: Secret Service.
class SecureStore {
public:
	enum class Result {
		Ok,
		Missing, ///< Nothing is stored.
		Failed,  ///< Storage is unavailable or locked. This does not mean that nothing is stored.
	};

	virtual ~SecureStore() = default;
	virtual Result load(std::string &secret) = 0;
	virtual Result save(const std::string &secret) = 0;
	/// Ok if nothing is stored afterwards, even if nothing was stored before.
	virtual Result erase() = 0;
};

/// The operating system's storage for the current user. `name` identifies the entry.
std::unique_ptr<SecureStore> make_system_store(const std::string &name);

} // namespace versefloo
