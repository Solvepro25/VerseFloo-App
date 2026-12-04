// SPDX-License-Identifier: GPL-2.0-or-later
#include "api/http.hpp"

#include <algorithm>

#include "curl_setup.hpp"

namespace versefloo {

namespace {
constexpr size_t kMaxBody = 1024 * 1024;

int on_progress(void *stop, curl_off_t, curl_off_t, curl_off_t, curl_off_t)
{
	return static_cast<const std::atomic<bool> *>(stop)->load() ? 1 : 0;
}

size_t on_body(char *data, size_t size, size_t count, void *out)
{
	auto &body = *static_cast<std::string *>(out);
	const size_t n = size * count;
	if (n > kMaxBody - body.size())
		return 0; // makes curl stop with an error
	body.append(data, n);
	return n;
}

struct HeaderList {
	curl_slist *list = nullptr;
	HeaderList() = default;
	HeaderList(const HeaderList &) = delete;
	HeaderList &operator=(const HeaderList &) = delete;
	~HeaderList() { curl_slist_free_all(list); }
	bool add(const std::string &header)
	{
		curl_slist *longer = curl_slist_append(list, header.c_str());
		if (!longer)
			return false;
		list = longer;
		return true;
	}
};

bool curl_ready()
{
	// runs once, and is thread-safe. The operating system frees it when OBS exits.
	static const bool ready = curl_global_init(CURL_GLOBAL_DEFAULT) == CURLE_OK;
	return ready;
}
} // namespace

CurlHandle make_curl(const Endpoint &endpoint, const std::string &url, std::chrono::milliseconds timeout,
		     const std::atomic<bool> &stop)
{
	if (!curl_ready())
		return nullptr;
	CurlHandle handle(curl_easy_init());
	if (!handle)
		return nullptr;
	CURL *h = handle.get();

	bool ok = true;
	const auto set = [&](CURLoption option, auto value) { ok = ok && curl_easy_setopt(h, option, value) == CURLE_OK; };
	set(CURLOPT_URL, url.c_str());
	set(CURLOPT_PROTOCOLS_STR, endpoint.tls ? "https" : "http");
	set(CURLOPT_FOLLOWLOCATION, 0L);
	set(CURLOPT_HTTP_VERSION, long(CURL_HTTP_VERSION_1_1));
	set(CURLOPT_SSL_VERIFYPEER, 1L);
	set(CURLOPT_SSL_VERIFYHOST, 2L);
	set(CURLOPT_SSLVERSION, long(CURL_SSLVERSION_TLSv1_2));
#ifdef _WIN32
	// certificates are still checked; this only allows for a revocation server that cannot be reached
	set(CURLOPT_SSL_OPTIONS, long(CURLSSLOPT_REVOKE_BEST_EFFORT));
#endif
	if (!endpoint.tls)
		set(CURLOPT_NOPROXY, "127.0.0.1,localhost"); // local traffic never goes through a proxy
	set(CURLOPT_NOSIGNAL, 1L);
	set(CURLOPT_CONNECTTIMEOUT_MS, long(std::min<std::chrono::milliseconds>(timeout, std::chrono::seconds(15)).count()));
	set(CURLOPT_TIMEOUT_MS, long(timeout.count()));
	set(CURLOPT_NOPROGRESS, 0L);
	set(CURLOPT_XFERINFOFUNCTION, &on_progress);
	set(CURLOPT_XFERINFODATA, const_cast<void *>(static_cast<const void *>(&stop)));
	return ok ? std::move(handle) : nullptr;
}

bool is_certificate_error(CURLcode code)
{
	return code == CURLE_PEER_FAILED_VERIFICATION || code == CURLE_SSL_ISSUER_ERROR || code == CURLE_SSL_INVALIDCERTSTATUS;
}

HttpResponse http_request(const Endpoint &endpoint, std::string_view method, std::string_view path,
			  std::string_view access_token, const std::optional<std::string> &json,
			  std::chrono::milliseconds timeout, const std::atomic<bool> &stop)
{
	HttpResponse response;
	const auto fail = [&response](const char *error) {
		response.status = 0;
		response.body.clear();
		response.error = error;
		return response;
	};
	if (method != "GET" && method != "POST" && method != "DELETE")
		return fail("unsupported method");
	if (!is_safe_path(path))
		return fail("invalid path");
	if (!access_token.empty() && !is_safe_token(access_token))
		return fail("invalid token");

	const CurlHandle handle = make_curl(endpoint, endpoint.url(path), timeout, stop);
	if (!handle)
		return fail("could not start the request");
	CURL *h = handle.get();

	HeaderList headers;
	bool ok = headers.add("Accept: application/json") && headers.add("Expect:");
	if (json)
		ok = ok && headers.add("Content-Type: application/json");
	if (!access_token.empty())
		ok = ok && headers.add("Authorization: Bearer " + std::string(access_token));

	const std::string method_text(method);
	const auto set = [&](CURLoption option, auto value) { ok = ok && curl_easy_setopt(h, option, value) == CURLE_OK; };
	if (json || method == "POST") {
		static const std::string kNoBody;
		const std::string &data = json ? *json : kNoBody;
		set(CURLOPT_POSTFIELDSIZE_LARGE, curl_off_t(data.size()));
		set(CURLOPT_POSTFIELDS, data.c_str()); // not copied: `data` outlives the request
	}
	set(CURLOPT_CUSTOMREQUEST, method_text.c_str());
	set(CURLOPT_HTTPHEADER, headers.list);
	set(CURLOPT_USERAGENT, "VerseFloo-OBS-Plugin/" VERSEFLOO_PLUGIN_VERSION);
	set(CURLOPT_WRITEFUNCTION, &on_body);
	set(CURLOPT_WRITEDATA, static_cast<void *>(&response.body));
	if (!ok)
		return fail("could not prepare the request");

	const CURLcode code = curl_easy_perform(h);
	if (code != CURLE_OK) {
		response.certificate_error = is_certificate_error(code);
		return fail(curl_easy_strerror(code));
	}
	long status = 0;
	curl_easy_getinfo(h, CURLINFO_RESPONSE_CODE, &status);
	response.status = int(status);
	return response;
}

} // namespace versefloo
