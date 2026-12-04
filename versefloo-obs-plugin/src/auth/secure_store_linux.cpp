// SPDX-License-Identifier: GPL-2.0-or-later
// Linux: the Secret Service (GNOME Keyring, KWallet and others) through libsecret. If it is not
// available, an encrypted file is used. NOT VERIFIED: it has not been built or run on Linux yet.
//
// The fallback file uses AES-256-GCM. Its key comes from a random key file, this computer's ID and the
// entry name. Both files are readable only by the user. This protects a copy of the encrypted file on
// its own, such as in a partial backup. It does NOT protect against someone who can read all of this
// user's files on this computer. The Secret Service is better, so it is always tried first when saving.
//
// The file exists only if the latest save could not use the Secret Service. It is therefore always
// newer, and is always read first: using an older refresh token would look like theft to the server.
#include "auth/secure_store.hpp"

#include <array>
#include <cerrno>
#include <cstdint>
#include <cstdlib>
#include <fstream>
#include <optional>
#include <utility>
#include <vector>

#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

#include <libsecret/secret.h>
#include <openssl/evp.h>
#include <openssl/rand.h>

namespace versefloo {

namespace {
using Bytes = std::vector<uint8_t>;
constexpr size_t kKeySize = 32;
constexpr size_t kIvSize = 12;
constexpr size_t kTagSize = 16;
constexpr size_t kMaxFile = 64 * 1024;

const SecretSchema *schema()
{
	static const SecretSchema s = {"com.versefloo.obs", SECRET_SCHEMA_NONE, {{"entry", SECRET_SCHEMA_ATTRIBUTE_STRING}, {nullptr, SecretSchemaAttributeType(0)}}, 0, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr};
	return &s;
}

/* files */

/// This plugin's private folder, or nothing if it cannot be used safely.
std::optional<std::string> folder()
{
	std::string base;
	if (const char *data = std::getenv("XDG_DATA_HOME"); data && data[0] == '/')
		base = data;
	else if (const char *home = std::getenv("HOME"); home && home[0] == '/')
		base = std::string(home) + "/.local/share";
	else
		return std::nullopt;
	const std::string dir = base + "/versefloo-obs";
	if (mkdir(dir.c_str(), 0700) != 0 && errno != EEXIST)
		return std::nullopt;
	struct stat info {};
	// never a link, never someone else's folder, and never open to other users
	if (lstat(dir.c_str(), &info) != 0 || !S_ISDIR(info.st_mode) || info.st_uid != geteuid() || chmod(dir.c_str(), 0700) != 0)
		return std::nullopt;
	return dir;
}

enum class Read { Ok, Missing, Failed };

Read read_file(const std::string &path, Bytes &out)
{
	const int fd = open(path.c_str(), O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
	if (fd < 0)
		return errno == ENOENT ? Read::Missing : Read::Failed;
	out.clear();
	std::array<uint8_t, 4096> buffer{};
	while (true) {
		const ssize_t n = read(fd, buffer.data(), buffer.size());
		if (n < 0 && errno == EINTR)
			continue;
		if (n < 0 || out.size() + size_t(n) > kMaxFile) {
			close(fd);
			return Read::Failed;
		}
		if (n == 0)
			break;
		out.insert(out.end(), buffer.begin(), buffer.begin() + n);
	}
	close(fd);
	return Read::Ok;
}

/// Writes a new file and then renames it, so a crash leaves either the old file or the whole new one.
bool write_file(const std::string &path, const Bytes &data)
{
	std::string temp = path + ".XXXXXX";
	const int fd = mkstemp(temp.data()); // created with mode 0600
	if (fd < 0)
		return false;
	size_t written = 0;
	while (written < data.size()) {
		const ssize_t n = write(fd, data.data() + written, data.size() - written);
		if (n < 0 && errno == EINTR)
			continue;
		if (n <= 0)
			break;
		written += size_t(n);
	}
	const bool synced = written == data.size() && fsync(fd) == 0;
	const bool closed = close(fd) == 0;
	if (synced && closed && rename(temp.c_str(), path.c_str()) == 0)
		return true;
	unlink(temp.c_str());
	return false;
}

bool remove_file(const std::string &path)
{
	return unlink(path.c_str()) == 0 || errno == ENOENT;
}

std::string hex(const std::string &s)
{
	static constexpr char kDigits[] = "0123456789abcdef";
	std::string out;
	for (const char c : s) {
		out += kDigits[uint8_t(c) >> 4];
		out += kDigits[uint8_t(c) & 0xF];
	}
	return out;
}

/* encryption */

std::optional<Bytes> make_key(const std::string &dir, const std::string &name, bool create)
{
	const std::string path = dir + "/key";
	Bytes secret;
	const Read result = read_file(path, secret);
	if (result == Read::Missing && create) {
		secret.resize(kKeySize);
		if (RAND_bytes(secret.data(), int(secret.size())) != 1 || !write_file(path, secret))
			return std::nullopt;
	} else if (result != Read::Ok || secret.size() != kKeySize) {
		return std::nullopt;
	}
	std::string machine;
	std::ifstream("/etc/machine-id") >> machine; // empty if there is none, which still works
	const std::string context = "versefloo-obs-v1\n" + machine + "\n" + name;
	Bytes input = secret;
	input.insert(input.end(), context.begin(), context.end());
	Bytes key(kKeySize);
	unsigned int size = 0;
	if (EVP_Digest(input.data(), input.size(), key.data(), &size, EVP_sha256(), nullptr) != 1 || size != kKeySize)
		return std::nullopt;
	return key;
}

using Cipher = std::unique_ptr<EVP_CIPHER_CTX, decltype(&EVP_CIPHER_CTX_free)>;

/// The result is the IV, then the tag, then the encrypted text.
std::optional<Bytes> encrypt(const Bytes &key, const std::string &text)
{
	Bytes out(kIvSize + kTagSize + text.size());
	const Cipher c(EVP_CIPHER_CTX_new(), &EVP_CIPHER_CTX_free);
	int n = 0, end = 0;
	if (!c || RAND_bytes(out.data(), int(kIvSize)) != 1 ||
	    EVP_EncryptInit_ex(c.get(), EVP_aes_256_gcm(), nullptr, key.data(), out.data()) != 1 ||
	    EVP_EncryptUpdate(c.get(), out.data() + kIvSize + kTagSize, &n, reinterpret_cast<const uint8_t *>(text.data()), int(text.size())) != 1 ||
	    EVP_EncryptFinal_ex(c.get(), out.data() + kIvSize + kTagSize + n, &end) != 1 ||
	    EVP_CIPHER_CTX_ctrl(c.get(), EVP_CTRL_GCM_GET_TAG, int(kTagSize), out.data() + kIvSize) != 1)
		return std::nullopt;
	return out;
}

/// Nothing if the data was changed or belongs to another entry or computer.
std::optional<std::string> decrypt(const Bytes &key, Bytes data)
{
	if (data.size() < kIvSize + kTagSize)
		return std::nullopt;
	const size_t size = data.size() - kIvSize - kTagSize;
	std::string text(size, '\0');
	const Cipher c(EVP_CIPHER_CTX_new(), &EVP_CIPHER_CTX_free);
	int n = 0, end = 0;
	std::array<uint8_t, kTagSize> rest{};
	if (!c || EVP_DecryptInit_ex(c.get(), EVP_aes_256_gcm(), nullptr, key.data(), data.data()) != 1 ||
	    EVP_DecryptUpdate(c.get(), reinterpret_cast<uint8_t *>(text.data()), &n, data.data() + kIvSize + kTagSize, int(size)) != 1 ||
	    EVP_CIPHER_CTX_ctrl(c.get(), EVP_CTRL_GCM_SET_TAG, int(kTagSize), data.data() + kIvSize) != 1 ||
	    EVP_DecryptFinal_ex(c.get(), rest.data(), &end) != 1)
		return std::nullopt;
	return text;
}

class LinuxStore : public SecureStore {
public:
	explicit LinuxStore(std::string name) : name_(std::move(name)) {}

	Result load(std::string &secret) override
	{
		if (const auto dir = folder()) {
			Bytes data;
			const Read result = read_file(file(*dir), data);
			if (result == Read::Failed)
				return Result::Failed;
			if (result == Read::Ok) {
				// do not fall back to the Secret Service: its copy is older
				const auto key = make_key(*dir, name_, false);
				auto text = key ? decrypt(*key, std::move(data)) : std::nullopt;
				if (!text)
					return Result::Failed;
				secret = std::move(*text);
				return Result::Ok;
			}
		}
		GError *error = nullptr;
		gchar *found = secret_password_lookup_sync(schema(), nullptr, &error, "entry", name_.c_str(), nullptr);
		if (error) {
			// a locked or missing service does not prove that nothing is stored
			g_error_free(error);
			return Result::Failed;
		}
		if (!found)
			return Result::Missing;
		secret = found;
		secret_password_free(found); // also wipes it from memory
		return Result::Ok;
	}

	Result save(const std::string &secret) override
	{
		const auto dir = folder();
		GError *error = nullptr;
		const bool saved = secret_password_store_sync(schema(), SECRET_COLLECTION_DEFAULT, "VerseFloo for OBS Studio", secret.c_str(), nullptr,
							      &error, "entry", name_.c_str(), nullptr) != FALSE;
		if (error)
			g_error_free(error);
		// the file is read first, so an older one must not be left behind
		if (saved && (!dir || remove_file(file(*dir))))
			return Result::Ok;
		if (!dir)
			return Result::Failed;
		const auto key = make_key(*dir, name_, true);
		const auto data = key ? encrypt(*key, secret) : std::nullopt;
		return data && write_file(file(*dir), *data) ? Result::Ok : Result::Failed;
	}

	Result erase() override
	{
		const auto dir = folder();
		const bool file_gone = !dir || remove_file(file(*dir));
		GError *error = nullptr;
		secret_password_clear_sync(schema(), nullptr, &error, "entry", name_.c_str(), nullptr); // false only means there was none
		const bool service_ok = error == nullptr;
		if (error)
			g_error_free(error);
		return file_gone && service_ok ? Result::Ok : Result::Failed;
	}

private:
	std::string file(const std::string &dir) const { return dir + "/" + hex(name_) + ".secret"; }

	const std::string name_;
};
} // namespace

std::unique_ptr<SecureStore> make_system_store(const std::string &name)
{
	return std::make_unique<LinuxStore>(name);
}

} // namespace versefloo
