#!/usr/bin/python -B
"""Resident CPU-only Parakeet or Whisper with the local speech API."""
import ctypes as ct
import io
import os
import socket
import subprocess
import sys
import wave
import server

# The supervisor gives each service only its own pre-bound loopback
# listener. Mark it close-on-exec before model initialization or any helpers.
_listener_fd = os.environ.pop("OPENSKY_LISTEN_FD", None)
if _listener_fd is not None:
    if not _listener_fd.isdecimal() or int(_listener_fd) < 3:
        raise RuntimeError("Invalid Opensky listener")
    os.set_inheritable(int(_listener_fd), False)

lib = ct.CDLL(str(server.ROOT / "libspeech.so"))
lib.load_model.argtypes = [ct.c_char_p]
lib.load_model.restype = ct.c_bool
lib.recognize_samples.argtypes = [ct.c_char_p, ct.c_int, ct.c_int, ct.c_int]
lib.recognize_samples.restype = ct.c_char_p
parakeet = None


def load_parakeet():
    import numpy as np
    import sherpa_onnx
    root = server.ROOT / 'models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8'
    recognizer = sherpa_onnx.OfflineRecognizer.from_transducer(
        encoder=str(root / 'encoder.int8.onnx'),
        decoder=str(root / 'decoder.int8.onnx'),
        joiner=str(root / 'joiner.int8.onnx'),
        tokens=str(root / 'tokens.txt'),
        model_type='nemo_transducer', provider='cpu', num_threads=4)

    def transcribe(pcm):
        # A little virtual silence helps the final consonant of a short
        # instruction survive early decoding. There is no actual wait here.
        data = np.frombuffer(pcm + bytes(6400), dtype='<i2').astype(np.float32)
        stream = recognizer.create_stream()
        stream.accept_waveform(16000, data / 32768)
        recognizer.decode_stream(stream)
        return stream.result.text.strip()

    return transcribe


def decode(audio):
    if audio[:4] != b"RIFF" or audio[8:12] != b"WAVE":
        raise ValueError
    try:
        with wave.open(io.BytesIO(audio)) as wav:
            if (wav.getnchannels(), wav.getframerate(), wav.getsampwidth()) == (1, 16000, 2):
                pcm = wav.readframes(wav.getnframes())
                if len(pcm) != 2 * wav.getnframes():
                    raise ValueError
                return pcm
    except (wave.Error, EOFError):
        raise ValueError from None
    return subprocess.run(["/usr/bin/ffmpeg", "-nostdin", "-v", "error",
                           "-protocol_whitelist", "pipe", "-f", "wav", "-i", "pipe:0",
                           "-t", "121", "-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1"],
                          env=server.ENV, check=True, input=audio, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, timeout=4).stdout


def recognize(audio):
    pcm = decode(audio)
    n = len(pcm) // 2
    if not 0 < n <= 120 * 16000:
        raise ValueError
    if not any(pcm):
        return ""
    if parakeet is not None:
        return parakeet(pcm)
    window = min(1500, max(256, ((n + 319) // 320 + 95) // 32 * 32))
    result = lib.recognize_samples(pcm, n, 6, window)
    if result is None:
        raise RuntimeError
    return result.decode().strip()


class LocalServer(server.HTTPServer):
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


class Handler(server.Handler):
    def handle(self):
        try:
            super().handle()
        except (BrokenPipeError, ConnectionResetError):
            # A resumed utterance or an explicit Stop invalidated the request.
            pass


def init():
    global parakeet
    cores = sorted(os.sched_getaffinity(0))
    if len(cores) == 10 and cores == list(range(10)):
        os.sched_setaffinity(0, cores[2:])
    if '--parakeet' in sys.argv[1:]:
        parakeet = load_parakeet()
    elif not lib.load_model(bytes(server.MODEL)):
        raise SystemExit("Unable to load local Whisper base.en model")


if __name__ == "__main__":
    init()
    server.available = lambda: True
    server.recognize = recognize
    with LocalServer(("127.0.0.1", server.PORT), Handler) as service:
        service.serve_forever()
