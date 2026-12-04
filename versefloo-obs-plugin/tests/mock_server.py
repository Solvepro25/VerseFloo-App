#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
"""Start a local mock server, run a test program against it, and return its exit code.

Usage: mock_server.py <test program> [arguments]
The program gets VERSEFLOO_MOCK_PORT. It also gets VERSEFLOO_MOCK_TLS_PORT, a server with an untrusted
self-signed certificate, if the openssl command is available to create one.
Everything listens on 127.0.0.1 only.
"""
import base64
import hashlib
import json
import os
import shutil
import socketserver
import ssl
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
from pathlib import Path

GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"


def frame(opcode: int, payload: bytes = b"") -> bytes:
    if len(payload) < 126:
        head = bytes([0x80 | opcode, len(payload)])
    elif len(payload) < 65536:
        head = bytes([0x80 | opcode, 126]) + struct.pack(">H", len(payload))
    else:
        head = bytes([0x80 | opcode, 127]) + struct.pack(">Q", len(payload))
    return head + payload


class Church:
    """What the mock API remembers for one token, across reconnects."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.verse = 16
        self.sequence = 1
        self.version = int(time.time() * 1000)
        self.publisher = None
        self.cleared = False
        self.frames = 0
        self.done = {}  # command ID -> ack, so a repeated command runs once
        self.dropped = False

    def state(self) -> dict:
        reference = f"John 3:{self.verse}"
        item = {"type": "waiting"} if self.cleared else {"type": "scripture", "text": f"Text of {reference}", "reference": reference, "version": "KJV", "versionName": "King James Version", "copyright": ""}
        return {"sessionId": f"session-{self.version}", "version": self.version, "sequence": self.sequence, "item": item, "bibleCode": "KJV", "mode": "manual", "appearance": None, "listening": self.publisher is not None, "provider": None, "backup": False, "audioPublisher": self.publisher}


class Auth:
    """What the mock sign-in API remembers. `log` counts what it really received."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.log = {}
        self.used = {}  # refresh token -> the rotation key it was used with
        self.polls = {}
        self.slowed_at = {}

    def count(self, key: str) -> int:
        with self.lock:
            self.log[key] = self.log.get(key, 0) + 1
            return self.log[key]


AUTH = Auth()
CHURCHES: dict = {}
CHURCHES_LOCK = threading.Lock()
# GET /v1/obs/releases/latest replies with this until a test changes it with POST /set-release
RELEASE = {"status": 200, "body": {"release": None}, "query": ""}
RELEASE_LOCK = threading.Lock()


class Handler(socketserver.StreamRequestHandler):
    def handle(self) -> None:
        try:
            self.serve()
        except (ConnectionError, ssl.SSLError, EOFError):
            pass  # the client went away, which some tests do on purpose

    def serve(self) -> None:
        request = self.rfile.readline().decode("latin-1").split()
        if len(request) < 2:
            return
        method, path = request[0], request[1]
        headers = {}
        while (line := self.rfile.readline().decode("latin-1").strip()) != "":
            name, _, value = line.partition(":")
            headers[name.lower()] = value.strip()
        if path == "/v1/live/ws":
            return self.websocket(headers)
        body = self.rfile.read(int(headers.get("content-length", "0"))).decode("utf-8")
        if path == "/auth-log":
            with AUTH.lock:
                log = dict(AUTH.log)
            return self.reply(200, log)
        if path == "/set-release":
            with RELEASE_LOCK:
                RELEASE.update(json.loads(body))
            return self.reply(200, {})
        if path == "/release-query":
            with RELEASE_LOCK:
                return self.reply(200, {"query": RELEASE["query"]})
        if path.startswith("/v1/obs/releases/latest"):
            with RELEASE_LOCK:
                RELEASE["query"] = path.partition("?")[2] + ("|auth" if "authorization" in headers else "")
                status, reply = RELEASE["status"], RELEASE["body"]
            if isinstance(reply, str):  # a body that is not valid JSON
                data = reply.encode("utf-8")
                self.wfile.write(f"HTTP/1.1 {status} Test\r\nContent-Type: application/json\r\nContent-Length: {len(data)}\r\nConnection: close\r\n\r\n".encode() + data)
                return None
            return self.reply(status, reply)
        if path.startswith("/v1/obs/songs"):
            return self.songs(method, path, headers.get("authorization", "").removeprefix("Bearer "))
        if path.startswith("/v1/obs/"):
            return self.auth(path, json.loads(body))
        if path == "/echo":
            self.reply(200, {"method": method, "authorization": headers.get("authorization"), "type": headers.get("content-type"), "agent": headers.get("user-agent"), "origin": headers.get("origin"), "body": body})
        elif path == "/redirect":
            self.reply(302, {}, "Location: /echo\r\n")
        elif path == "/slow":
            time.sleep(10)
            self.reply(200, {})
        elif path == "/big":
            self.reply(200, {"data": "x" * 3_000_000})
        else:
            self.reply(503, {"error": {"code": "provider_unavailable", "message": "Try later"}})

    def reply(self, status: int, value: dict, extra: str = "") -> None:
        data = json.dumps(value).encode("utf-8")
        self.wfile.write(f"HTTP/1.1 {status} Test\r\nContent-Type: application/json\r\nContent-Length: {len(data)}\r\n{extra}Connection: close\r\n\r\n".encode() + data)

    def error(self, status: int, code: str, details=None) -> None:
        self.reply(status, {"error": {"code": code, "message": f"Mock: {code}", **({"details": details} if details else {})}})

    def songs(self, method: str, path: str, token: str) -> None:
        if token == "denied":
            return self.error(401, "unauthenticated")
        url = urllib.parse.urlsplit(path)
        if method == "POST":
            song = urllib.parse.unquote(url.path.removeprefix("/v1/obs/songs/").removesuffix("/add-to-set"))
            if url.query or not song.startswith("song-"):
                return self.error(404, "not_found")
            AUTH.count(f"set:{token}:{song}")
            self.wfile.write(b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n")
            return
        q = urllib.parse.parse_qs(url.query, keep_blank_values=True, strict_parsing=True)["q"][0]
        if q == "mock:busy":
            return self.error(503, "provider_unavailable")
        if q == "mock:slow-down":
            return self.error(429, "rate_limited")
        if q == "mock:hang":
            time.sleep(10)
        if q == "mock:slow":
            time.sleep(1.5)
        song = {"id": "song-1", "title": "Found: " + q, "author": "John Newton", "credits": None, "stanzas": 6, "inSet": f"set:{token}:song-1" in AUTH.log}
        if q == "mock:not-json":
            self.wfile.write(b"HTTP/1.1 200 OK\r\nContent-Length: 8\r\nConnection: close\r\n\r\nnot json")
            return
        if q == "mock:wrong-type":
            return self.reply(200, {"items": "none"})
        if q == "mock:missing-title":
            return self.reply(200, {"items": [song, {"id": "song-2"}]})
        if q == "mock:slow" and token.startswith("session-liveswitch"):
            AUTH.count("songs-done")
        self.reply(200, {"items": [song]})

    def tokens(self, refresh_token: str, expires_in: int = 3600) -> None:
        # names that start with "live" can also use the mock live server
        name = refresh_token.split("-")[1]
        kind = f"session-{name}-" if name.startswith("live") else "at-"
        self.reply(200, {"tokenType": "Bearer", "accessToken": kind + os.urandom(16).hex(), "refreshToken": refresh_token, "expiresIn": expires_in, "connectionId": "c1"})

    def auth(self, path: str, m: dict) -> None:
        if path == "/v1/obs/revoke":
            AUTH.count("revoke:" + m["token"])
            self.wfile.write(b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n")
        elif path == "/v1/obs/device-authorization":
            self.start_sign_in(m["clientName"])
        elif m["grantType"] == "refresh_token":
            self.renew(m["refreshToken"], m.get("rotationKey"))
        else:
            self.poll(m["deviceCode"].split(".")[0])

    def start_sign_in(self, name: str) -> None:
        AUTH.count(name + ":start")
        if name == "old":
            return self.error(409, "plugin_version_unsupported")
        if name == "bad-reply":
            return self.reply(200, {"unexpected": True})
        page = "http://localhost:3001/integrations/obs/authorize"
        self.reply(200, {
            "deviceCode": name + "." + "d" * 40,
            "userCode": "<b>BAD</b>" if name == "bad-code" else "BCDF-GHJK",
            "verificationUri": page,
            "verificationUriComplete": "https://evil.example/x" if name == "evil-url" else page + "?code=BCDF-GHJK",
            "expiresIn": 600,
            "interval": 0,  # tests use a very short minimum instead
        })

    def poll(self, name: str) -> None:
        n = AUTH.count(name + ":poll")
        if name == "deny":
            return self.error(400, "access_denied")
        if name == "expire":
            return self.error(400, "expired_token")
        if name == "stuck":
            time.sleep(3)
        if name == "flaky" and n <= 2:
            return  # closes without replying
        if name in ("never", "stuck") or n == 1:
            return self.error(400, "authorization_pending", {"interval": 0})
        if name == "approve" and n == 2:
            AUTH.slowed_at[name] = time.monotonic()
            return self.error(400, "slow_down", {"interval": 0.3})
        if name == "approve" and time.monotonic() - AUTH.slowed_at[name] < 0.28:
            AUTH.count(name + ":too-fast")
        self.tokens(f"rt-{name}-1")

    def renew(self, token: str, key) -> None:
        """The same rules as the API: a used token works again only with its key, and only until the new token is used."""
        AUTH.count("refresh:" + token)
        _, name, number = token.split("-")
        following = f"rt-{name}-{int(number) + 1}"
        if name == "busy":
            return self.error(503, "provider_unavailable")
        if name == "old":
            return self.error(409, "plugin_version_unsupported")
        if name == "revoked":
            return self.error(400, "invalid_grant")
        if name == "garbled":
            self.wfile.write(b"HTTP/1.1 200 OK\r\nContent-Length: 8\r\nConnection: close\r\n\r\nnot json")
            return
        with AUTH.lock:
            first = token not in AUTH.used
            theft = not first and (key is None or AUTH.used[token] != key or following in AUTH.used)
            if first:
                AUTH.used[token] = key
        if theft:
            AUTH.count("theft")
            return self.error(400, "invalid_grant")
        if name == "lost" and first and number == "1":
            return  # renewed, but the reply never arrives
        if name == "slow":
            time.sleep(0.5)
        self.tokens(following, 30 if name == "shortlived" else 3600)

    def read_exactly(self, size: int) -> bytes:
        data = self.rfile.read(size)
        if len(data) != size:
            raise EOFError
        return data

    def read_frame(self):
        first, second = self.read_exactly(2)
        if not second & 0x80:
            raise ConnectionError("client frames must be masked")
        size = second & 0x7F
        if size == 126:
            size = struct.unpack(">H", self.read_exactly(2))[0]
        elif size == 127:
            size = struct.unpack(">Q", self.read_exactly(8))[0]
        mask = self.read_exactly(4)
        return first & 0x0F, bytes(b ^ mask[i % 4] for i, b in enumerate(self.read_exactly(size)))

    def accept(self, headers: dict, first: bytes = b"") -> None:
        accept = base64.b64encode(hashlib.sha1((headers["sec-websocket-key"] + GUID).encode()).digest()).decode()
        handshake = f"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n"
        self.wfile.write(handshake.encode() + first)

    def send_json(self, value: dict) -> None:
        self.wfile.write(frame(1, json.dumps(value).encode()))

    def versefloo(self, headers: dict, token: str) -> None:
        """A small version of the VerseFloo live API. Some token names make it misbehave on purpose."""
        with CHURCHES_LOCK:
            church = CHURCHES.setdefault(token, Church())
        me = {"clientId": "obs:mock", "kind": "obs", "label": "This OBS"}
        self.accept(headers)
        while True:
            opcode, payload = self.read_frame()
            if opcode == 8:
                self.wfile.write(frame(8, payload))
                return
            if opcode == 2:
                with church.lock:
                    church.frames += 1
                    frames = church.frames
                self.send_json({"type": "audience.presence", "screens": frames})
                continue
            if opcode != 1:
                continue
            m = json.loads(payload)
            kind = m["type"]
            if kind == "obs.connect":
                self.send_json({"type": "obs.connected", "clientId": me["clientId"], "church": "Grace Chapel", "live": True, "support": "supported", "subscription": {"state": "ACTIVE", "canGoLive": True}})
                continue
            if kind in ("obs.session.join", "obs.session.resume"):
                with church.lock:
                    reply = {"type": "obs.session.state", "snapshot": True, "state": church.state(), "resumeToken": os.urandom(16).hex()}
                self.send_json(reply)
                continue
            if kind == "obs.heartbeat":
                self.send_json({"type": kind, "t": m.get("t")})
                continue

            events = []
            with church.lock:
                ack = church.done.get(m["id"])
                if ack is None:
                    ack = {"type": "command.ack", "id": m["id"], "ok": True}
                    if kind == "presentation.next":
                        church.verse += 1
                        church.cleared = False
                    elif kind == "presentation.clear":
                        church.cleared = True
                    elif kind == "obs.audio.start":
                        church.publisher = me
                    elif kind == "obs.audio.stop":
                        church.publisher = None
                    else:
                        ack.update(ok=False, code="validation", message="That reference was not recognised.")
                    if ack["ok"]:
                        church.sequence += 1
                        events.append({"type": "presentation.state", "state": church.state()})
                    church.done[m["id"]] = ack
                drop = token == "session-drop" and not church.dropped
                church.dropped = church.dropped or drop
            if drop:
                return  # the command ran, but its ack is lost
            for event in events:
                self.send_json(event)
            self.send_json(ack)
            if kind == "presentation.clear":
                if token == "session-live-refresh":
                    self.send_json({"type": "auth.expired"})
                elif token == "session-revoke":
                    self.send_json({"type": "force_logout", "reason": "revoked-by-owner"})
                    self.wfile.write(frame(8, struct.pack(">H", 4001)))
                elif token == "session-replace":
                    self.wfile.write(frame(8, struct.pack(">H", 4009)))

    def websocket(self, headers: dict) -> None:
        token = headers.get("authorization", "").removeprefix("Bearer ")
        if token.startswith("session-") and "origin" not in headers:
            return self.versefloo(headers, token)
        if token == "old-version":
            return self.reply(409, {"error": {"code": "plugin_version_unsupported", "message": "Please update the plugin."}})
        if token == "hang":
            time.sleep(20)
            return
        if headers.get("authorization") != "Bearer good-token" or "origin" in headers:
            return self.reply(401, {"error": {"code": "unauthenticated", "message": "Not signed in"}})
        # sent together, so the first message arrives with the handshake reply
        self.accept(headers, frame(1, b"hello"))
        while True:
            opcode, payload = self.read_frame()
            if opcode == 8:
                self.wfile.write(frame(8, payload))
                return
            if opcode == 1 and payload == b"ping":
                self.wfile.write(frame(9, b"42"))
            elif opcode == 10:
                self.wfile.write(frame(1, b"pong:" + payload))
            elif opcode == 1 and payload == b"close4001":
                self.wfile.write(frame(8, struct.pack(">H", 4001) + b"force_logout"))
                self.read_frame()  # the client must answer with its own close frame
                return
            elif opcode == 1 and payload == b"drop":
                return
            elif opcode == 1 and payload == b"huge":
                self.wfile.write(frame(1, b"x" * 2_000_000))
            elif opcode in (1, 2):
                self.wfile.write(frame(opcode, payload))


class Server(socketserver.ThreadingTCPServer):
    daemon_threads = True
    allow_reuse_address = False
    context = None

    def finish_request(self, request, client_address):
        # TLS starts on the request's own thread, so one bad client cannot block the others
        if self.context is not None:
            try:
                request = self.context.wrap_socket(request, server_side=True)
            except (ssl.SSLError, OSError):
                return
        super().finish_request(request, client_address)

    def handle_error(self, request, client_address):
        pass


def start(context=None) -> int:
    server = Server(("127.0.0.1", 0), Handler)
    server.context = context
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server.server_address[1]


def untrusted_tls(folder: Path):
    openssl = shutil.which("openssl")
    if openssl is None:
        return None
    key, cert = folder / "key.pem", folder / "cert.pem"
    command = [openssl, "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1", "-keyout", str(key), "-out", str(cert)]
    if subprocess.run(command, capture_output=True, env={**os.environ, "MSYS_NO_PATHCONV": "1"}, check=False).returncode != 0:
        return None
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert, key)
    return context


def main() -> int:
    env = {**os.environ, "VERSEFLOO_MOCK_PORT": str(start())}
    env.pop("VERSEFLOO_MOCK_TLS_PORT", None)
    with tempfile.TemporaryDirectory() as folder:
        context = untrusted_tls(Path(folder))
        if context is not None:
            env["VERSEFLOO_MOCK_TLS_PORT"] = str(start(context))
        print(f"mock server ready; TLS tests: {'on' if context else 'off (openssl not found)'}", flush=True)
        return subprocess.run(sys.argv[1:], env=env, check=False).returncode


if __name__ == "__main__":
    sys.exit(main())
