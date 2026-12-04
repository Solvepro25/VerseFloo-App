# SPDX-License-Identifier: GPL-2.0-or-later
#
# Two builds share this file:
#   default                        the core library and its tests; no OBS or Qt needed
#   -DVERSEFLOO_BUILD_PLUGIN=ON    also the OBS plugin, using the official obs-plugintemplate modules in
#                                  cmake/{common,windows,macos,linux} and the versions in buildspec.json
cmake_minimum_required(VERSION 3.28...3.30)

option(VERSEFLOO_BUILD_PLUGIN "Build the OBS plugin" OFF)
option(VERSEFLOO_BUILD_TESTS "Build the unit tests" ON)
option(VERSEFLOO_BUILD_UI "Build the dock without OBS, to test it (needs Qt 6)" OFF)
set(
  VERSEFLOO_SANITIZER
  ""
  CACHE STRING
  "Sanitizer for the core and tests: address, thread, undefined, or a list such as address,undefined (MSVC: address only)"
)

if(VERSEFLOO_BUILD_PLUGIN)
  if(VERSEFLOO_SANITIZER)
    message(FATAL_ERROR "VERSEFLOO_SANITIZER is for the core and tests, not for the plugin that OBS loads")
  endif()
  include("${CMAKE_CURRENT_SOURCE_DIR}/cmake/common/bootstrap.cmake" NO_POLICY_SCOPE)
  project(${_name} VERSION ${_version} LANGUAGES C CXX)
  include(compilerconfig)
  include(defaults)
  include(helpers)
else()
  file(READ "${CMAKE_CURRENT_SOURCE_DIR}/buildspec.json" _buildspec)
  string(JSON _version GET "${_buildspec}" version)
  project(versefloo-obs VERSION ${_version} LANGUAGES C CXX)
endif()

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

if(VERSEFLOO_SANITIZER)
  if(MSVC)
    if(NOT VERSEFLOO_SANITIZER STREQUAL "address")
      message(FATAL_ERROR "MSVC supports only VERSEFLOO_SANITIZER=address")
    endif()
    add_compile_options(/fsanitize=address /Zi)
    add_link_options(/INCREMENTAL:NO)
    # every linked library must use the same container annotations
    add_compile_definitions(_DISABLE_VECTOR_ANNOTATION _DISABLE_STRING_ANNOTATION)
  else()
    add_compile_options(-fsanitize=${VERSEFLOO_SANITIZER} -fno-omit-frame-pointer -fno-sanitize-recover=all)
    add_link_options(-fsanitize=${VERSEFLOO_SANITIZER})
  endif()
endif()

list(APPEND CMAKE_MODULE_PATH "${CMAKE_CURRENT_SOURCE_DIR}/cmake")
include(Dependencies)
find_package(Threads REQUIRED)

function(versefloo_warnings target)
  if(MSVC)
    target_compile_options(${target} PRIVATE /W4 /WX /permissive- /utf-8)
  else()
    target_compile_options(${target} PRIVATE -Wall -Wextra -Wpedantic -Werror)
  endif()
endfunction()

# Core rules: no OBS, Qt or network, so they can be tested and sanitized on their own.
add_library(
  versefloo-core
  STATIC
  src/presentation/state.cpp
  src/presentation/style.cpp
  src/session/audio_capture.cpp
  src/session/audio_framer.cpp
  src/session/session_client.cpp
  src/websocket/backoff.cpp
  src/websocket/frame.cpp
  src/websocket/handshake.cpp
)
target_include_directories(versefloo-core PUBLIC include)
target_link_libraries(versefloo-core PRIVATE nlohmann_json::nlohmann_json PUBLIC Threads::Threads)
# OBS's template turns char8_t off in C++20 builds. The JSON library needs it only to convert file paths,
# which we never do. Set in every build, so the tests and the plugin use the same JSON code.
target_compile_definitions(versefloo-core PRIVATE JSON_HAS_FILESYSTEM=0 JSON_HAS_EXPERIMENTAL_FILESYSTEM=0)
versefloo_warnings(versefloo-core)

# HTTPS and WebSocket client. No OBS or Qt.
add_library(
  versefloo-network
  STATIC
  src/api/endpoint.cpp
  src/api/http.cpp
  src/api/releases.cpp
  src/api/songs.cpp
  src/auth/sign_in.cpp
  src/session/session_manager.cpp
  src/websocket/connection.cpp
)
if(WIN32)
  target_sources(versefloo-network PRIVATE src/auth/secure_store_windows.cpp)
  target_link_libraries(versefloo-network PRIVATE advapi32)
elseif(APPLE)
  target_sources(versefloo-network PRIVATE src/auth/secure_store_macos.cpp)
  target_link_libraries(versefloo-network PRIVATE "-framework CoreFoundation" "-framework Security")
else()
  find_package(PkgConfig REQUIRED)
  pkg_check_modules(LIBSECRET REQUIRED IMPORTED_TARGET libsecret-1)
  find_package(OpenSSL 3 REQUIRED COMPONENTS Crypto)
  target_sources(versefloo-network PRIVATE src/auth/secure_store_linux.cpp)
  target_link_libraries(versefloo-network PRIVATE PkgConfig::LIBSECRET OpenSSL::Crypto)
endif()
target_compile_definitions(versefloo-network PRIVATE JSON_HAS_FILESYSTEM=0 JSON_HAS_EXPERIMENTAL_FILESYSTEM=0)
target_compile_definitions(versefloo-network PRIVATE VERSEFLOO_PLUGIN_VERSION="${PROJECT_VERSION}")
if(WIN32)
  # curl includes the Windows headers, whose min and max macros break std::min and std::max
  target_compile_definitions(versefloo-network PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN)
endif()
target_link_libraries(versefloo-network PUBLIC versefloo-core PRIVATE CURL::libcurl nlohmann_json::nlohmann_json)
versefloo_warnings(versefloo-network)

# The dock and text drawing. They use Qt but not OBS, so they can be tested on their own.
if(VERSEFLOO_BUILD_UI OR VERSEFLOO_BUILD_PLUGIN)
  find_package(Qt6 REQUIRED COMPONENTS Core Gui Widgets)
  add_library(
    versefloo-ui
    STATIC
    include/dock/dock.hpp
    src/dock/controller.cpp
    src/dock/dock.cpp
    src/sources/renderer.cpp
    src/sources/source_view.cpp
  )
  target_link_libraries(
    versefloo-ui
    PUBLIC versefloo-network Qt6::Core Qt6::Gui Qt6::Widgets
    PRIVATE nlohmann_json::nlohmann_json
  )
  # without QT_NO_KEYWORDS, Qt turns the words "slots", "signals" and "emit" into macros (use Q_SLOTS, Q_SIGNALS, Q_EMIT)
  target_compile_definitions(
    versefloo-ui
    PUBLIC QT_NO_KEYWORDS
    PRIVATE JSON_HAS_FILESYSTEM=0 JSON_HAS_EXPERIMENTAL_FILESYSTEM=0
  )
  set_target_properties(versefloo-ui PROPERTIES AUTOMOC ON)
  versefloo_warnings(versefloo-ui)
endif()

if(VERSEFLOO_BUILD_TESTS)
  enable_testing()
  include(Catch)
  add_executable(
    versefloo-tests
    tests/test_audio.cpp
    tests/test_core.cpp
    tests/test_session.cpp
    tests/test_style.cpp
    tests/test_websocket.cpp
  )
  target_link_libraries(versefloo-tests PRIVATE versefloo-core nlohmann_json::nlohmann_json Catch2::Catch2WithMain)
  target_compile_definitions(versefloo-tests PRIVATE JSON_HAS_FILESYSTEM=0 JSON_HAS_EXPERIMENTAL_FILESYSTEM=0)
  versefloo_warnings(versefloo-tests)
  catch_discover_tests(versefloo-tests DISCOVERY_MODE PRE_TEST)

  # these need a local mock server, so one script starts it and then runs them all
  find_package(Python3 REQUIRED COMPONENTS Interpreter)
  add_executable(
    versefloo-network-tests
    tests/test_auth.cpp
    tests/test_e2e.cpp
    tests/test_manager.cpp
    tests/test_network.cpp
    tests/test_releases.cpp
    tests/test_songs.cpp
  )
  target_link_libraries(
    versefloo-network-tests
    PRIVATE versefloo-network nlohmann_json::nlohmann_json Catch2::Catch2WithMain
  )
  target_compile_definitions(versefloo-network-tests PRIVATE JSON_HAS_FILESYSTEM=0 JSON_HAS_EXPERIMENTAL_FILESYSTEM=0)
  # the tests read their port with getenv, which MSVC warns about; nothing changes the environment
  target_compile_definitions(versefloo-network-tests PRIVATE $<$<CXX_COMPILER_ID:MSVC>:_CRT_SECURE_NO_WARNINGS>)
  versefloo_warnings(versefloo-network-tests)
  add_test(
    NAME network
    COMMAND
      Python3::Interpreter "${CMAKE_CURRENT_SOURCE_DIR}/tests/mock_server.py" $<TARGET_FILE:versefloo-network-tests>
  )
  set_tests_properties(network PROPERTIES TIMEOUT 180)

  if(TARGET versefloo-ui)
    add_executable(
      versefloo-dock-tests
      tests/test_controller.cpp
      tests/test_dock.cpp
      tests/test_render.cpp
      tests/test_sources.cpp
    )
    target_link_libraries(versefloo-dock-tests PRIVATE versefloo-ui nlohmann_json::nlohmann_json Catch2::Catch2)
    target_compile_definitions(versefloo-dock-tests PRIVATE JSON_HAS_FILESYSTEM=0 JSON_HAS_EXPERIMENTAL_FILESYSTEM=0)
    target_compile_definitions(versefloo-dock-tests PRIVATE $<$<CXX_COMPILER_ID:MSVC>:_CRT_SECURE_NO_WARNINGS>)
    target_compile_definitions(
      versefloo-dock-tests
      PRIVATE VERSEFLOO_FONT_FOLDER="${CMAKE_CURRENT_SOURCE_DIR}/data/fonts"
    )
    versefloo_warnings(versefloo-dock-tests)
    add_test(
      NAME dock
      COMMAND Python3::Interpreter "${CMAKE_CURRENT_SOURCE_DIR}/tests/mock_server.py" $<TARGET_FILE:versefloo-dock-tests>
    )
    set_tests_properties(dock PROPERTIES TIMEOUT 180)
    if(WIN32)
      set_tests_properties(
        dock
        PROPERTIES ENVIRONMENT_MODIFICATION "PATH=path_list_prepend:$<TARGET_FILE_DIR:Qt6::Core>"
      )
    else()
      # needs no display
      set_tests_properties(dock PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")
    endif()
  endif()
endif()

if(VERSEFLOO_BUILD_PLUGIN)
  find_package(libobs REQUIRED)
  find_package(obs-frontend-api REQUIRED)

  add_library(${CMAKE_PROJECT_NAME} MODULE src/plugin.cpp src/audio/obs_audio.cpp src/sources/obs_source.cpp)
  target_compile_definitions(${CMAKE_PROJECT_NAME} PRIVATE VERSEFLOO_PLUGIN_VERSION="${PROJECT_VERSION}")
  target_link_libraries(${CMAKE_PROJECT_NAME} PRIVATE versefloo-ui OBS::libobs OBS::obs-frontend-api)
  set_target_properties(${CMAKE_PROJECT_NAME} PROPERTIES AUTOMOC ON)
  set_target_properties_plugin(${CMAKE_PROJECT_NAME} PROPERTIES OUTPUT_NAME ${_name})
endif()
