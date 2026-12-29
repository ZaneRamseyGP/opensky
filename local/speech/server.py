#!/usr/bin/python
"""Opensky's local Whisper HTTP subset, using CPU Voxtype and anonymous RAM files."""
from email.parser import BytesParser
from email.policy import default
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parent
HOME = Path.home()
VOX = (HOME / ".local/bin/voxtype").resolve()
MODEL = HOME / ".local/share/voxtype/models/ggml-base.en.bin"
CONFIG = ROOT / "voxtype.toml"
ENV = {"HOME": str(HOME), "PATH": "/usr/bin", "LANG": "C.UTF-8"}
PORT = int(os.environ.get("OPENSKY_WHISPER_PORT", "8178"))


def available():
    return (VOX.name == "voxtype-cpu" and os.access(VOX, os.X_OK)
            and os.access("/usr/bin/ffmpeg", os.X_OK)
            and CONFIG.is_file() and MODEL.is_file())


def recognize(audio):
    if audio[:4] != b"RIFF" or audio[8:12] != b"WAVE":
        raise ValueError
    # Decode a single WAV stream. Reject overlong clips instead of truncating commands.
    with os.fdopen(os.memfd_create("opensky.wav"), "w+b") as wav:
        subprocess.run(["/usr/bin/ffmpeg", "-nostdin", "-v", "error", "-y",
                        "-protocol_whitelist", "pipe", "-f", "wav", "-i", "pipe:0",
                        "-t", "121", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le",
                        "-f", "wav", f"/proc/self/fd/{wav.fileno()}"],
                       input=audio, pass_fds=(wav.fileno(),), env=ENV,
                       check=True, stderr=subprocess.DEVNULL, timeout=4)
        if os.fstat(wav.fileno()).st_size > 120 * 32000 + 128:
            raise ValueError
        wav.seek(0)
        result = subprocess.run([VOX, "-q", "-c", CONFIG, "--engine", "whisper",
                                 "transcribe", f"/proc/self/fd/{wav.fileno()}"],
                                pass_fds=(wav.fileno(),), env=ENV, check=True,
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                text=True, timeout=23)
    # Voxtype 1.3.2 writes file and format diagnostics before a blank line.
    header, sep, transcript = result.stdout.partition("\n\n")
    if not sep or "Processing " not in header:
        raise RuntimeError
    return transcript.strip()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(5)

    def reply(self, code, **data):
        payload = json.dumps(data).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)

    def allowed(self):
        return (self.headers.get("Host") == f"127.0.0.1:{PORT}"
                and "Origin" not in self.headers)

    def do_GET(self):
        if not self.allowed():
            return self.reply(403)
        if self.path != "/health":
            return self.reply(404)
        if not available():
            return self.reply(503, status="unavailable")
        self.reply(200, status="ok")

    def do_POST(self):
        if not self.allowed():
            return self.reply(403)
        if self.path != "/inference":
            return self.reply(404)
        if not available():
            return self.reply(503)
        if self.headers.get_content_type() != "multipart/form-data":
            return self.reply(415)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 16 * 1024 * 1024:
                return self.reply(413)
            header = "Content-Type: " + self.headers["Content-Type"] + "\r\n\r\n"
            body = self.rfile.read(size)
            if len(body) != size:
                return self.reply(400)
            form = BytesParser(policy=default).parsebytes(header.encode() + body)
            fields = {part.get_param("name", header="content-disposition"):
                      part.get_payload(decode=True) for part in form.iter_parts()}
            if fields.get("language", b"en") not in (b"en", b"auto"):
                return self.reply(422, error="English only")
            text = recognize(fields.get("file") or b"")
        except (ValueError, subprocess.CalledProcessError):
            return self.reply(400)
        except subprocess.TimeoutExpired:
            return self.reply(504)
        except (OSError, RuntimeError):
            return self.reply(500)
        self.reply(200, text=text)


if __name__ == "__main__":
    if not available():
        raise SystemExit("CPU Voxtype, base.en, voxtype.toml or FFmpeg missing")
    with HTTPServer(("127.0.0.1", PORT), Handler) as server:
        server.serve_forever()
