"""Сервер распознавания речи (N4, tz/05: :4030): Whisper large-v3-turbo (MLX) на Mac, только 127.0.0.1.

POST /transcribe — тело: WAV (PCM 16 бит, моно или стерео, любая частота) → {"text": "...", "ms": 812}.
GET  /health     — {"ok": true} после загрузки модели.

Без сети: веса — models/whisper-large-v3-turbo; ffmpeg не нужен — WAV читается здесь и приводится к 16 кГц моно.
Запуск: .venv-speech/bin/python tools/speech/server.py [--port 4030]
"""

import argparse
import io
import json
import sys
import threading
import time
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
WEIGHTS = ROOT / "models" / "whisper-large-v3-turbo"
RATE = 16000
MAX_BYTES = 12 * 1024 * 1024
LOCK = threading.Lock()  # одна модель — по одной записи за раз

import mlx_whisper  # noqa: E402  (после проверки окружения в main)


def read_wav(data: bytes) -> np.ndarray:
    """WAV → float32 моно 16 кГц."""
    with wave.open(io.BytesIO(data), "rb") as w:
        ch, width, rate, n = w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()
        raw = w.readframes(n)
    if width == 2:
        x = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    elif width == 4:
        x = np.frombuffer(raw, dtype="<i4").astype(np.float32) / 2147483648.0
    elif width == 1:
        x = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    else:
        raise ValueError(f"разрядность {width * 8} бит не поддерживается")
    if ch > 1:
        x = x.reshape(-1, ch).mean(axis=1)
    if rate != RATE and len(x):
        # линейная передискретизация: для речи достаточно
        t = np.linspace(0, len(x) - 1, int(len(x) * RATE / rate))
        x = np.interp(t, np.arange(len(x)), x).astype(np.float32)
    return x


def transcribe(audio: np.ndarray) -> str:
    if len(audio) < RATE * 0.3:  # короче 0,3 с — тишина или случайное касание
        return ""
    peak = float(np.max(np.abs(audio))) if len(audio) else 0.0
    if peak < 0.01:
        return ""
    with LOCK:
        r = mlx_whisper.transcribe(
            audio,
            path_or_hf_repo=str(WEIGHTS),
            language="ru",
            task="transcribe",
            temperature=0.0,
            condition_on_previous_text=False,
            verbose=None,
        )
    return str(r.get("text", "")).strip().rstrip(".")


class Handler(BaseHTTPRequestHandler):
    def _json(self, code: int, body: dict) -> None:
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/health":
            return self._json(200, {"ok": True, "model": WEIGHTS.name})
        self._json(404, {"error": "not_found"})

    def do_POST(self) -> None:  # noqa: N802
        if self.path != "/transcribe":
            return self._json(404, {"error": "not_found"})
        n = int(self.headers.get("content-length") or 0)
        if n <= 44 or n > MAX_BYTES:
            return self._json(400, {"error": "bad_audio"})
        data = self.rfile.read(n)
        t0 = time.time()
        try:
            text = transcribe(read_wav(data))
        except (wave.Error, ValueError, EOFError) as e:
            return self._json(400, {"error": "bad_audio", "message": str(e)})
        ms = int((time.time() - t0) * 1000)
        print(f"распознано за {ms} мс: {len(text)} знаков", flush=True)
        self._json(200, {"text": text, "ms": ms})

    def log_message(self, *_args) -> None:  # журнал запросов не нужен
        pass


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=4030)
    a = ap.parse_args()
    if not (WEIGHTS / "weights.safetensors").exists():
        sys.exit(f"нет весов: {WEIGHTS}")
    # прогрев: модель загружается в память до первого запроса
    t0 = time.time()
    transcribe(np.zeros(RATE, dtype=np.float32) + 0.02 * np.sin(np.arange(RATE) / 8).astype(np.float32))
    print(f"речь: модель {WEIGHTS.name} загружена за {time.time() - t0:.1f} с, слушаю 127.0.0.1:{a.port}", flush=True)
    ThreadingHTTPServer(("127.0.0.1", a.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
