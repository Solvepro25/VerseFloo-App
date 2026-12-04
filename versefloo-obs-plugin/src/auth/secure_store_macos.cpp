// SPDX-License-Identifier: GPL-2.0-or-later
// macOS Keychain (the user's login keychain). NOT VERIFIED: it has not been built or run on a Mac yet.
#include "auth/secure_store.hpp"

#include <utility>

#include <CoreFoundation/CoreFoundation.h>
#include <Security/Security.h>

namespace versefloo {

namespace {
/// Releases a Core Foundation object that this code owns.
template<typename T> class Owned {
public:
	explicit Owned(T ref = nullptr) : ref_(ref) {}
	~Owned()
	{
		if (ref_)
			CFRelease(ref_);
	}
	Owned(const Owned &) = delete;
	Owned &operator=(const Owned &) = delete;
	T get() const { return ref_; }

private:
	T ref_;
};

class MacStore : public SecureStore {
public:
	explicit MacStore(std::string name) : name_(std::move(name)) {}

	Result load(std::string &secret) override
	{
		const Owned<CFMutableDictionaryRef> q(query());
		if (!q.get())
			return Result::Failed;
		CFDictionarySetValue(q.get(), kSecReturnData, kCFBooleanTrue);
		CFDictionarySetValue(q.get(), kSecMatchLimit, kSecMatchLimitOne);
		CFTypeRef found = nullptr;
		const OSStatus status = SecItemCopyMatching(q.get(), &found);
		const Owned<CFTypeRef> owned(found);
		if (status == errSecItemNotFound)
			return Result::Missing;
		if (status != errSecSuccess || !found || CFGetTypeID(found) != CFDataGetTypeID())
			return Result::Failed;
		const auto data = static_cast<CFDataRef>(found);
		secret.assign(reinterpret_cast<const char *>(CFDataGetBytePtr(data)), size_t(CFDataGetLength(data)));
		return Result::Ok;
	}

	Result save(const std::string &secret) override
	{
		const Owned<CFMutableDictionaryRef> q(query());
		const Owned<CFDataRef> data(CFDataCreate(kCFAllocatorDefault, reinterpret_cast<const UInt8 *>(secret.data()), CFIndex(secret.size())));
		const Owned<CFMutableDictionaryRef> change(
			CFDictionaryCreateMutable(kCFAllocatorDefault, 0, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks));
		if (!q.get() || !data.get() || !change.get())
			return Result::Failed;
		CFDictionarySetValue(change.get(), kSecValueData, data.get());
		OSStatus status = SecItemUpdate(q.get(), change.get());
		if (status == errSecItemNotFound) {
			CFDictionarySetValue(q.get(), kSecValueData, data.get());
			status = SecItemAdd(q.get(), nullptr);
		}
		return status == errSecSuccess ? Result::Ok : Result::Failed;
	}

	Result erase() override
	{
		const Owned<CFMutableDictionaryRef> q(query());
		if (!q.get())
			return Result::Failed;
		const OSStatus status = SecItemDelete(q.get());
		return status == errSecSuccess || status == errSecItemNotFound ? Result::Ok : Result::Failed;
	}

private:
	/// Identifies this entry. The caller owns the result, which is null if it could not be created.
	CFMutableDictionaryRef query() const
	{
		const Owned<CFStringRef> service(
			CFStringCreateWithBytes(kCFAllocatorDefault, reinterpret_cast<const UInt8 *>(name_.data()), CFIndex(name_.size()),
						kCFStringEncodingUTF8, false));
		if (!service.get())
			return nullptr;
		CFMutableDictionaryRef q =
			CFDictionaryCreateMutable(kCFAllocatorDefault, 0, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
		if (!q)
			return nullptr;
		CFDictionarySetValue(q, kSecClass, kSecClassGenericPassword);
		CFDictionarySetValue(q, kSecAttrService, service.get()); // the dictionary keeps its own reference
		CFDictionarySetValue(q, kSecAttrAccount, CFSTR("VerseFloo"));
		return q;
	}

	const std::string name_;
};
} // namespace

std::unique_ptr<SecureStore> make_system_store(const std::string &name)
{
	return std::make_unique<MacStore>(name);
}

} // namespace versefloo
