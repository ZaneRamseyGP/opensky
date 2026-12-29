#!/usr/bin/python
"""Fake llama-server for lifecycle tests. No GPU or model access."""
import http.server
import json
import os
from pathlib import Path
import socketserver
import sys
import time

assert os.environ["HOME"] == "/sandbox" and not Path("/home").exists()
assert not Path("/dev/dri").exists()
host = sys.argv[sys.argv.index("--host") + 1]
assert host.startswith("/tmp/opensky-vision-") and host.endswith("/vision.sock")
assert "--offline" in sys.argv and "--port" not in sys.argv
assert sys.argv[sys.argv.index("-ngl") + 1] == "99"
assert sys.argv[sys.argv.index("-c") + 1] == "16384"
assert sys.argv[sys.argv.index("--parallel") + 1] == "1"


class Mock(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, data):
        body = json.dumps(data).encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        assert self.path == "/health"
        self.reply({"status": "ok"})

    def do_POST(self):
        assert self.path == "/v1/chat/completions"
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        prompt = data["messages"][-1]["content"]
        if prompt == "exit":
            os._exit(3)
        if prompt == "slow":
            Path("/tmp/mock_waiting").touch()
            time.sleep(1.7)
        if not isinstance(prompt, list):
            answer = json.dumps({"kind": "task" if prompt.lower().startswith("click") else "question"})
        elif "response_format" in data:
            answer = json.dumps({"steps": [{"action": "click", "x": 750, "y": 500, "effect": "none"}]})
        else:
            answer = "blue, red"
        self.reply({"choices": [{"message": {"content": answer}}], "pid": os.getpid()})


class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True


with Server(host, Mock) as server:
    server.serve_forever()
