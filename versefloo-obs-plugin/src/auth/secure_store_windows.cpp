// SPDX-License-Identifier: GPL-2.0-or-later
// Windows Credential Manager. Windows encrypts entries for the current user. They stay on this
// computer and do not roam to others.
#include "auth/secure_store.hpp"

#include <optional>
#include <utility>

#include <windows.h>
// windows.h must come first
#include <wincred.h>

namespace versefloo {

namespace {
std::optional<std::wstring> to_wide(const std::string &s)
{
	if (s.empty())
		return std::wstring();
	const int size = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s.data(), int(s.size()), nullptr, 0);
	if (size <= 0)
		return std::nullopt;
	std::wstring out(size_t(size), L'\0');
	MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s.data(), int(s.size()), out.data(), size);
	return out;
}

class WindowsStore : public SecureStore {
public:
	explicit WindowsStore(std::optional<std::wstring> name) : name_(std::move(name)) {}

	Result load(std::string &secret) override
	{
		if (!name_)
			return Result::Failed;
		PCREDENTIALW found = nullptr;
		if (!CredReadW(name_->c_str(), CRED_TYPE_GENERIC, 0, &found))
			return GetLastError() == ERROR_NOT_FOUND ? Result::Missing : Result::Failed;
		if (found->CredentialBlobSize > 0) {
			secret.assign(reinterpret_cast<const char *>(found->CredentialBlob), found->CredentialBlobSize);
			SecureZeroMemory(found->CredentialBlob, found->CredentialBlobSize);
		} else {
			secret.clear();
		}
		CredFree(found);
		return Result::Ok;
	}

	Result save(const std::string &secret) override
	{
		if (!name_ || secret.size() > CRED_MAX_CREDENTIAL_BLOB_SIZE)
			return Result::Failed;
		std::string copy = secret; // the API needs non-const data
		wchar_t user[] = L"VerseFloo";
		CREDENTIALW entry{};
		entry.Type = CRED_TYPE_GENERIC;
		entry.TargetName = name_->data();
		entry.UserName = user;
		entry.CredentialBlob = reinterpret_cast<LPBYTE>(copy.data());
		entry.CredentialBlobSize = DWORD(copy.size());
		entry.Persist = CRED_PERSIST_LOCAL_MACHINE;
		const bool ok = CredWriteW(&entry, 0) != FALSE;
		SecureZeroMemory(copy.data(), copy.size());
		return ok ? Result::Ok : Result::Failed;
	}

	Result erase() override
	{
		if (!name_)
			return Result::Failed;
		if (CredDeleteW(name_->c_str(), CRED_TYPE_GENERIC, 0) || GetLastError() == ERROR_NOT_FOUND)
			return Result::Ok;
		return Result::Failed;
	}

private:
	std::optional<std::wstring> name_;
};
} // namespace

std::unique_ptr<SecureStore> make_system_store(const std::string &name)
{
	return std::make_unique<WindowsStore>(name.empty() ? std::nullopt : to_wide(name));
}

} // namespace versefloo
