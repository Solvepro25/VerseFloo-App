// SPDX-License-Identifier: GPL-2.0-or-later
// Settings shared by the HTTP and WebSocket clients. Private to src/.
#pragma once

#include <atomic>
#include <chrono>
#include <memory>
#include <string>

#include <curl/curl.h>

#include "api/endpoint.hpp"

namespace versefloo {

struct CurlDeleter {
	void operator()(CURL *handle) const { curl_easy_cleanup(handle); }
};
using CurlHandle = std::unique_ptr<CURL, CurlDeleter>;

/// A new handle with every security setting applied, or null. Certificates and host names are always
/// checked: there is deliberately no option to turn that off. `stop` must outlive the handle.
CurlHandle make_curl(const Endpoint &endpoint, const std::string &url, std::chrono::milliseconds timeout,
		     const std::atomic<bool> &stop);

bool is_certificate_error(CURLcode code);

} // namespace versefloo
