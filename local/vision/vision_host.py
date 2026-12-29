"""Keep the local vision endpoint available while its GPU worker is unloaded."""
import base64
import http.client
import http.server
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time

# The supervisor gives each service only its own pre-bound loopback
# listener. Mark it close-on-exec before model initialization or any helpers.
_listener_fd = os.environ.pop("OPENSKY_LISTEN_FD", None)
if _listener_fd is not None:
    if not _listener_fd.isdecimal() or int(_listener_fd) < 3:
        raise RuntimeError("Invalid Opensky listener")
    os.set_inheritable(int(_listener_fd), False)

MODEL = "qwen3-vl-2b-instruct"
WEIGHTS = "Qwen3-VL-2B-Instruct-Q4_K_M.gguf"
PROJECTOR = "mmproj-F16.gguf"
BINARY = Path.home() / ".local/share/muse-glimmer/llama-b13520/llama-server"
CHAT = "/v1/chat/completions"
IDLE_SECONDS = 90
MAX_BODY = 32 * 1024 * 1024


def command(path):
    return [
        "/usr/bin/nice", "-n", "5", str(BINARY),
        "--offline", "--host", str(path), "--alias", MODEL,
        "--model", WEIGHTS, "--mmproj", PROJECTOR,
        "--parallel", "1", "-c", "16384", "-ngl", "99", "-fa", "on",
        "-t", "6", "--poll", "0", "--poll-batch", "0",
        "--cors-origins", "localhost", "--temp", "0", "--no-webui",
    ]


def exchange(path, route, body=None):
    conn = http.client.HTTPConnection("localhost", timeout=120 if body else 0.6)
    try:
        conn.sock = socket.socket(socket.AF_UNIX)
        conn.sock.settimeout(conn.timeout)
        conn.sock.connect(str(path))
        conn.request("POST" if body else "GET", route, body, {"Content-Type": "application/json"})
        response = conn.getresponse()
        return response.status, response.read()
    finally:
        conn.close()


class Worker:
    def __init__(self, directory):
        self.path = Path(directory) / "vision.sock"
        self.lock = threading.Lock()
        self.child = None
        self.active = 0
        self.finished = 0
        self.closed = False

    def stop(self, *, shutdown=False):
        with self.lock:
            if shutdown:
                self.closed = True
            elif self.active or time.monotonic() - self.finished < IDLE_SECONDS:
                return
            if self.child is not None:
                self.child.terminate()
                try:
                    self.child.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    self.child.kill()
                    self.child.wait()
                self.child = None
                self.path.unlink(missing_ok=True)

    def complete(self, body):
        with self.lock:
            if self.closed:
                raise ConnectionError()
            if self.child is None or self.child.poll() is not None:
                self.path.unlink(missing_ok=True)
                self.child = subprocess.Popen(command(self.path), stdin=subprocess.DEVNULL)
            child = self.child
            self.active += 1
        try:
            deadline = time.monotonic() + 30
            while child.poll() is None and time.monotonic() < deadline:
                try:
                    code, data = exchange(self.path, "/health")
                    if code == 200 and json.loads(data).get("status") == "ok":
                        break
                except (OSError, ValueError, http.client.HTTPException):
                    pass
                time.sleep(0.1)
            else:
                raise ConnectionError("Vision worker unavailable")
            return exchange(self.path, CHAT, body)
        finally:
            with self.lock:
                self.active -= 1
                self.finished = time.monotonic()


def valid_part(part):
    if not isinstance(part, dict):
        return False
    if part.get("type") == "text":
        return set(part) == {"type", "text"} and isinstance(part["text"], str)
    if part.get("type") != "image_url" or set(part) != {"type", "image_url"}:
        return False
    image = part["image_url"]
    if not isinstance(image, dict) or set(image) != {"url"}:
        return False
    url = image["url"]
    if not isinstance(url, str) or not url.startswith(("data:image/png;base64,", "data:image/jpeg;base64,")):
        return False
    return bool(base64.b64decode(url.split(",", 1)[1], validate=True))


def payload(raw):
    # Only the local clients' non-streaming chat shape, with inline frame data.
    data = json.loads(raw)
    keys = {"model", "messages", "temperature", "max_tokens", "stream",
            "response_format", "chat_template_kwargs"}
    if not isinstance(data, dict) or not data.keys() <= keys:
        raise ValueError()
    if data.get("model") not in (MODEL, "qwen3-vl-2b") or data.get("stream", False) is not False:
        raise ValueError()
    messages = data.get("messages")
    if not isinstance(messages, list) or not messages:
        raise ValueError()
    for message in messages:
        if not isinstance(message, dict) or set(message) != {"role", "content"}:
            raise ValueError()
        if message["role"] not in ("user", "assistant", "system"):
            raise ValueError()
        content = message["content"]
        if not isinstance(content, str) and not (
            isinstance(content, list) and content and all(map(valid_part, content))
        ):
            raise ValueError()
    return json.dumps(data, allow_nan=False).encode()


class LocalServer(http.server.ThreadingHTTPServer):
    def server_bind(self):
        if _listener_fd is None:
            return super().server_bind()
        self.socket.close()
        self.socket = socket.socket(fileno=int(_listener_fd))
        if (self.socket.family != socket.AF_INET or self.socket.type != socket.SOCK_STREAM
                or self.socket.getsockname() != self.server_address
                or not self.socket.getsockopt(socket.SOL_SOCKET, socket.SO_ACCEPTCONN)):
            raise RuntimeError("Wrong Opensky listener")
        self.server_name, self.server_port = self.server_address


class Handler(http.server.BaseHTTPRequestHandler):
    timeout = 10

    def log_message(self, *_):
        pass

    def reply(self, status, data):
        body = data if isinstance(data, bytes) else json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def local(self):
        browser_headers = ("Origin", "Referer", "Sec-Fetch-Site", "Sec-Fetch-Dest")
        return (
            not any(name in self.headers for name in browser_headers)
            and self.headers.get_all("Host") == [f"127.0.0.1:{self.server.server_port}"]
        )

    def do_GET(self):
        if not self.local():
            return self.reply(403, {})
        if self.path == "/health":
            return self.reply(200, {"status": "ok"})
        if self.path == "/v1/models":
            model = {"id": MODEL, "object": "model", "owned_by": "llamacpp"}
            return self.reply(200, {"object": "list", "data": [model]})
        self.reply(404, {})

    def do_POST(self):
        if not self.local():
            return self.reply(403, {})
        if self.path != CHAT:
            return self.reply(404, {})
        if self.headers.get_content_type() != "application/json":
            return self.reply(415, {})
        lengths = self.headers.get_all("Content-Length", [])
        if "Transfer-Encoding" in self.headers or len(lengths) != 1:
            return self.reply(400, {})
        try:
            count = int(lengths[0])
            if not 0 < count <= MAX_BODY:
                return self.reply(413, {})
            raw = self.rfile.read(count)
            if len(raw) != count:
                return self.reply(400, {})
            body = payload(raw)
        except (ValueError, RecursionError):
            return self.reply(400, {})
        try:
            status, response = self.server.worker.complete(body)
        except (OSError, http.client.HTTPException):
            return self.reply(503, {"error": "Local vision unavailable."})
        self.reply(status, response)


def main():
    os.umask(0o077)
    if not os.access(BINARY, os.X_OK) or not all(os.access(p, os.R_OK) for p in (WEIGHTS, PROJECTOR)):
        print("Local vision isn't installed. See local/BUILD.md.", file=sys.stderr)
        raise SystemExit(3)  # The launcher goes on without it.
    stopping = threading.Event()
    for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(sig, lambda *_: stopping.set())
    with tempfile.TemporaryDirectory(prefix="opensky-vision-", dir="/tmp") as directory:
        with LocalServer(("127.0.0.1", 8086), Handler) as server:
            server.timeout = 0.25
            server.worker = Worker(directory)
            try:
                while not stopping.is_set():
                    server.handle_request()
                    server.worker.stop()
            finally:
                server.worker.stop(shutdown=True)


if __name__ == "__main__":
    main()
