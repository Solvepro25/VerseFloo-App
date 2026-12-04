// SPDX-License-Identifier: GPL-2.0-or-later
// The update check, against the mock API (tests/mock_server.py).
#include <catch2/catch_test_macros.hpp>

#include <atomic>
#include <chrono>
#include <cstdlib>
#include <string>

#include <nlohmann/json.hpp>

#include "api/http.hpp"
#include "api/releases.hpp"

using namespace versefloo;
using namespace std::chrono_literals;
using Json = nlohmann::json;

namespace {
const std::atomic<bool> kRun{false};

Endpoint mock()
{
	const char *port = std::getenv("VERSEFLOO_MOCK_PORT");
	const auto e = parse_endpoint("http://127.0.0.1:" + std::string(port ? port : ""));
	REQUIRE(e);
	return *e;
}

/// What the mock replies to the next checks: a status and a JSON value, or text that is not JSON.
void serve(int status, const Json &body)
{
	const Json set = {{"status", status}, {"body", body}};
	REQUIRE(http_request(mock(), "POST", "/set-release", "", set.dump(), 5s, kRun).status == 200);
}

std::string last_query()
{
	const auto r = http_request(mock(), "GET", "/release-query", "", std::nullopt, 5s, kRun);
	return Json::parse(r.body)["query"].get<std::string>();
}

ClientInfo client(const std::string &plugin = "1.0.0")
{
	ClientInfo c;
	c.name = "Studio PC";
	c.os = "windows";
	c.os_version = "11";
	c.arch = "x64";
	c.obs_version = "32.2.2";
	c.plugin_version = plugin;
	return c;
}

Json release(const std::string &version)
{
	return {{"release", {{"version", version}, {"minObsVersion", "32.0.0"}, {"maxObsVersion", nullptr}, {"notes", ""}, {"knownIssues", ""}, {"publishedAt", nullptr}, {"artifacts", Json::array()}}}};
}
} // namespace

TEST_CASE("versions compare by number, not as text, and a release beats its pre-releases", "[releases]")
{
	CHECK(compare_versions("1.0.0", "1.0.0") == 0);
	CHECK(compare_versions("1.0", "1.0.0") == 0);
	CHECK(compare_versions("1.0.10", "1.0.9") > 0); // as text, "1.0.10" < "1.0.9"
	CHECK(compare_versions("1.2.0", "1.10.0") < 0);
	CHECK(compare_versions("2.0.0", "1.99.99") > 0);
	CHECK(compare_versions("1.2.0-beta.1", "1.2.0") < 0);
	CHECK(compare_versions("1.2.0", "1.2.0-rc.1") > 0);
	CHECK(compare_versions("1.2.0-beta.2", "1.2.0-beta.1") > 0);
	CHECK(compare_versions("1.2.0-beta.1", "1.1.9") > 0);
}

TEST_CASE("only plain version numbers can be shown", "[releases]")
{
	for (const char *ok : {"1.0.0", "10.20.30", "1.2.0-beta.1", "2"})
		CHECK(is_version(ok));
	for (const char *bad : {"", "v1.0.0", "1.0.0 ", "1.0.0\nDownload from evil.example", "1.0.0-<b>", "1..0-", "x", "1.0.0-beta 2",
				"1.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0", "1.0.0-"}) {
		INFO(bad);
		CHECK_FALSE(is_version(bad));
	}
}

TEST_CASE("a newer release for this computer is found, and nothing else is", "[releases]")
{
	serve(200, release("1.2.0"));
	auto found = check_for_update(mock(), client(), 5s, kRun);
	CHECK(found.version == "1.2.0");
	CHECK_FALSE(found.failed);
	// it asks only about this computer, and sends no sign-in
	CHECK(last_query() == "os=windows&arch=x64&obsVersion=32.2.2");

	CHECK(check_for_update(mock(), client("1.2.0"), 5s, kRun).version.empty()); // the same version
	CHECK(check_for_update(mock(), client("1.3.0"), 5s, kRun).version.empty()); // a development build is newer

	serve(200, {{"release", nullptr}}); // nothing for this OBS version
	found = check_for_update(mock(), client(), 5s, kRun);
	CHECK(found.version.empty());
	CHECK_FALSE(found.failed);
}

TEST_CASE("odd computer details are left out of the question instead of being sent", "[releases]")
{
	serve(200, {{"release", nullptr}});
	ClientInfo odd = client();
	odd.os = "windows&admin=1";
	odd.arch = "x64 ";
	odd.obs_version = "32.2.2-modified&x=1";
	check_for_update(mock(), odd, 5s, kRun);
	CHECK(last_query().empty());
}

TEST_CASE("a failed or strange reply never shows an update", "[releases]")
{
	for (const auto &[status, body] : std::initializer_list<std::pair<int, Json>>{
		     {503, {{"error", {{"code", "x"}}}}},
		     {200, Json::object()},
		     {200, {{"release", "1.2.0"}}},
		     {200, {{"release", {{"version", 120}}}}},
		     {200, release("1.2.0\nInstall from evil.example")},
		     {200, release("v9.9.9")},
		     {404, release("9.9.9")},
	     }) {
		INFO(status << " " << body.dump());
		serve(status, body);
		const auto found = check_for_update(mock(), client(), 5s, kRun);
		CHECK(found.version.empty());
		CHECK(found.failed);
	}
	serve(200, "{not json");
	CHECK(check_for_update(mock(), client(), 5s, kRun).failed);
	serve(200, {{"release", nullptr}}); // leave the mock as other tests expect it
}
