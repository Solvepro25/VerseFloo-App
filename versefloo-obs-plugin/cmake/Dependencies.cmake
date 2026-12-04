# SPDX-License-Identifier: GPL-2.0-or-later
# Third-party code, pinned to exact releases. All of it is GPL-compatible.
include(FetchContent)
set(FETCHCONTENT_QUIET ON)

# JSON (MIT). Header-only.
set(JSON_BuildTests OFF CACHE INTERNAL "")
set(JSON_Install OFF CACHE INTERNAL "")
FetchContent_Declare(
  nlohmann_json
  GIT_REPOSITORY https://github.com/nlohmann/json.git
  GIT_TAG v3.12.0
  GIT_SHALLOW TRUE
  SYSTEM
)
FetchContent_MakeAvailable(nlohmann_json)

# HTTPS and TLS (curl licence, MIT-style). Windows has no system libcurl, and OBS's copy can change
# between versions, so on Windows it is built into the plugin. It uses Windows' own TLS (Schannel) and
# trusted certificates. macOS and Linux use the system's libcurl.
if(WIN32)
  set(
    _curl_off
    BUILD_CURL_EXE
    BUILD_SHARED_LIBS
    BUILD_TESTING
    BUILD_LIBCURL_DOCS
    BUILD_MISC_DOCS
    ENABLE_CURL_MANUAL
    CURL_USE_LIBPSL
    CURL_USE_LIBSSH2
    CURL_ZLIB
    CURL_BROTLI
    CURL_ZSTD
    USE_LIBIDN2
    USE_NGHTTP2
  )
  foreach(_option IN LISTS _curl_off)
    set(${_option} OFF CACHE BOOL "" FORCE)
  endforeach()
  foreach(_option IN ITEMS BUILD_STATIC_LIBS CURL_USE_SCHANNEL HTTP_ONLY CURL_DISABLE_INSTALL CURL_DISABLE_WEBSOCKETS)
    set(${_option} ON CACHE BOOL "" FORCE)
  endforeach()
  FetchContent_Declare(
    curl
    URL https://github.com/curl/curl/releases/download/curl-8_21_0/curl-8.21.0.tar.xz
    URL_HASH SHA256=aa1b66a70eace83dc624508745646c08ae561de512ab403adffb93ac87fc72e6
    # shared by every build folder; the checksum is still checked each time
    DOWNLOAD_DIR "${CMAKE_CURRENT_SOURCE_DIR}/.deps/downloads"
    DOWNLOAD_EXTRACT_TIMESTAMP FALSE
    SYSTEM
    EXCLUDE_FROM_ALL
  )
  # our warning rules are for our own code
  set(_warnings_as_errors ${CMAKE_COMPILE_WARNING_AS_ERROR})
  set(CMAKE_COMPILE_WARNING_AS_ERROR OFF)
  FetchContent_MakeAvailable(curl)
  set(CMAKE_COMPILE_WARNING_AS_ERROR ${_warnings_as_errors})
else()
  find_package(CURL 7.86 REQUIRED)
endif()

# Unit tests (BSL-1.0). Not part of the plugin.
if(VERSEFLOO_BUILD_TESTS)
  FetchContent_Declare(
    Catch2
    GIT_REPOSITORY https://github.com/catchorg/Catch2.git
    GIT_TAG v3.16.1
    GIT_SHALLOW TRUE
    SYSTEM
  )
  FetchContent_MakeAvailable(Catch2)
  list(APPEND CMAKE_MODULE_PATH "${catch2_SOURCE_DIR}/extras")
endif()
