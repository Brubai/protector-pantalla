"""Local clock + weekly usage. Run python usage_server.py [--bind LAN_IP]."""
import argparse
import json
import os
import secrets
import shutil
import subprocess
import threading
import time
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
DAY = 86400


def iso(seconds):
    return datetime.fromtimestamp(seconds, timezone.utc).isoformat()


def codex():
    sessions = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex") / "sessions"
    files = sorted(sessions.rglob("*.jsonl"), key=lambda f: f.stat().st_mtime, reverse=True)
    latest = None
    for path in files[:20]:
        if path.stat().st_mtime < time.time() - 7 * DAY:
            break
        with path.open("rb") as stream:
            stream.seek(max(0, path.stat().st_size - 2_000_000))
            for line in reversed(stream.readlines()):
                if b'"rate_limits"' not in line or b'"token_count"' not in line:
                    continue
                try:
                    event = json.loads(line)
                    payload = event["payload"]
                    limits = payload.get("rate_limits") or {}
                    if payload.get("type") != "token_count" or limits.get("limit_id") not in ("codex", None):
                        continue
                    quota = next(q for q in (limits.get("secondary"), limits.get("primary"))
                                 if q and q.get("window_minutes") == 10080)
                    stamp = datetime.fromisoformat(event["timestamp"]).timestamp()
                    if not latest or stamp > latest[0]:
                        latest = stamp, dict(percent=quota["used_percent"], resetAt=iso(quota["resets_at"]),
                                             updatedAt=iso(stamp), source="Codex local")
                    break
                except (ValueError, TypeError, KeyError, StopIteration, AttributeError):
                    continue
    return latest[1] if latest else None


def antigravity():
    exe = shutil.which("agy")
    if not exe:
        return {}
    output = subprocess.check_output([exe, "usage", "--json"], timeout=25, stderr=subprocess.DEVNULL,
                                     creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    groups = json.loads(output)["command"]["data"]["groups"]
    result = {}
    for group in groups:
        for bucket in group["buckets"]:
            if bucket.get("window") != "weekly":
                continue
            if bucket["id"] == "gemini-weekly":
                name, source = "Antigravity", "Antigravity · Gemini"
            elif bucket["id"] == "3p-weekly":
                name, source = "Claude", "Antigravity · Claude + GPT"
            else:
                continue
            result[name] = dict(percent=round(100 * (1 - bucket["remaining_fraction"]), 1),
                                resetAt=bucket.get("reset_time"), updatedAt=iso(time.time()), source=source)
    return result


def refresh(server):
    while True:
        readings = {}
        for fetch in (codex, antigravity):
            try:
                data = fetch()
                if data:
                    readings.update({"Codex": data} if fetch is codex else data)
            except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
                print("Sin lectura:", fetch.__name__, flush=True)
        server.snapshot = json.dumps(readings).encode()
        time.sleep(300)


class Clock(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        super().end_headers()

    def do_GET(self):
        path = urlsplit(self.path).path
        if self.headers.get("Host") != self.server.address or not path.startswith(self.server.prefix):
            return self.send_error(404)
        relative = path[len(self.server.prefix):]
        if relative == "usage.json":
            data = self.server.snapshot
            self.send_response(200 if data else 503)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        self.path = "/" + (relative or "index.html")
        if self.path not in self.server.assets:
            return self.send_error(404)
        super().do_GET()

    def do_HEAD(self):
        self.send_error(405)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--bind", default="127.0.0.1", help="IP local exacta de esta PC")
    parser.add_argument("--port", type=int, default=8790)
    args = parser.parse_args()
    os.chdir(ROOT)
    http = ThreadingHTTPServer((args.bind, args.port), Clock)
    http.address = f"{args.bind}:{args.port}"
    http.prefix = "/" if args.bind == "127.0.0.1" else "/" + secrets.token_urlsafe(16) + "/"
    http.assets = {"/index.html", "/styles.css", "/manifest.json", "/sw.js"}
    for folder in ("js", "icons"):
        http.assets.update("/" + f.as_posix() for f in Path(folder).rglob("*") if f.suffix in (".js", ".png"))
    http.snapshot = b""
    threading.Thread(target=refresh, args=(http,), daemon=True).start()
    print("http://" + http.address + http.prefix, flush=True)
    http.serve_forever()
