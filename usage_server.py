"""Local clock + weekly usage. Run python usage_server.py [--celular|--panel|--estado|--bind auto|LAN_IP]."""
import argparse
import asyncio
import http.client
import ipaddress
import json
import math
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote, urlsplit

ROOT = Path(__file__).resolve().parent
DAY = 86400
PAGES_ORIGIN = "https://brubai.github.io"
PAGES_APP_URL = "https://brubai.github.io/protector-pantalla/"
MOBILE_PORT = 8787
MOBILE_LINK_FILE = Path("enlace.txt")
WILDCARD_BINDS = {"auto", "0.0.0.0", "::"}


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
                name, source = "AntigravityShared", "Antigravity · Claude + GPT"
            else:
                continue
            result[name] = dict(percent=round(100 * (1 - bucket["remaining_fraction"]), 1),
                                resetAt=bucket.get("reset_time"), updatedAt=iso(time.time()), source=source)
            if name == "AntigravityShared":
                # Clients published before the Claude account option used this key.
                result["Claude"] = result[name]
    return result


def next_month_utc(now_ts):
    now = datetime.fromtimestamp(now_ts, timezone.utc)
    year = now.year + (1 if now.month == 12 else 0)
    month = 1 if now.month == 12 else now.month + 1
    return datetime(year, month, 1, tzinfo=timezone.utc).isoformat()


def normalize_copilot_reset(raw_reset, now_ts):
    if isinstance(raw_reset, str) and raw_reset.strip():
        text = raw_reset.strip()
        if text.endswith("Z"):
            text = text[:-1] + "+00:00"
        try:
            parsed = datetime.fromisoformat(text)
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=timezone.utc)
            if parsed.timestamp() > now_ts:
                return parsed.astimezone(timezone.utc).isoformat()
        except ValueError:
            pass
    return next_month_utc(now_ts)


def build_copilot_reading(remaining, raw_reset, now_ts):
    if (isinstance(remaining, bool) or not isinstance(remaining, (int, float)) or
            not math.isfinite(remaining) or not 0 <= remaining <= 100):
        return {}
    return {"Copilot": dict(
        percent=round(100 - remaining, 1),
        resetAt=normalize_copilot_reset(raw_reset, now_ts),
        updatedAt=iso(now_ts),
        source="GitHub Copilot · cuota mensual",
    )}


def copilot_quota():
    """Read the signed-in Copilot account via gh CLI or the optional Python SDK."""
    exe = shutil.which("gh")
    if exe:
        try:
            output = subprocess.check_output(
                [exe, "api", "/copilot_internal/user"],
                timeout=15,
                stderr=subprocess.DEVNULL,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            data = json.loads(output)
            quota = (data.get("quota_snapshots") or {}).get("premium_interactions")
            if isinstance(quota, dict):
                if quota.get("unlimited"):
                    return {}
                reading = build_copilot_reading(
                    quota.get("percent_remaining"),
                    data.get("quota_reset_date_utc") or data.get("quota_reset_date"),
                    time.time(),
                )
                if reading:
                    return reading
        except (OSError, ValueError, TypeError, subprocess.SubprocessError):
            pass

    try:
        from copilot import CopilotClient
        from copilot.rpc import AccountGetQuotaRequest
    except ImportError:
        return {}

    async def read():
        async with CopilotClient(mode="coding-agent") as client:
            return await client.rpc.account.get_quota(AccountGetQuotaRequest())

    try:
        result = asyncio.run(asyncio.wait_for(read(), timeout=15))
        # The installed SDK exposes monthly premium interactions as a snapshot.
        quota = result.quota_snapshots.get("premium_interactions")
        if not quota or quota.is_unlimited_entitlement:
            return {}
        return build_copilot_reading(quota.remaining_percentage, quota.reset_date, time.time())
    except Exception as exc:
        # SDK errors may contain account information. Keep only the error type.
        print("Sin lectura de Copilot:", type(exc).__name__, flush=True)
        return {}


def refresh(server):
    while True:
        readings = {}
        for fetch in (codex, antigravity, copilot_quota):
            try:
                data = fetch()
                if data:
                    readings.update({"Codex": data} if fetch is codex else data)
            except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
                print("Sin lectura:", fetch.__name__, flush=True)
        server.snapshot = json.dumps(readings).encode()
        time.sleep(300)


class DualStackHTTPServer(ThreadingHTTPServer):
    address_family = socket.AF_INET6

    def server_bind(self):
        self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        super().server_bind()


def valid_local_host(host_header, server):
    if not host_header:
        return None
    raw = host_header.strip()
    if not raw or any(ch.isspace() for ch in raw):
        return None
    if not server.allow_any_local_host:
        return raw.lower() if raw.lower() == server.address.lower() else None
    try:
        parsed = urlsplit(f"http://{raw}")
        port = parsed.port or 80
    except ValueError:
        return None
    if (parsed.path or parsed.query or parsed.fragment or
            parsed.username or parsed.password or
            parsed.netloc.lower() != raw.lower() or
            port != server.port):
        return None
    hostname = (parsed.hostname or "").lower()
    if hostname in ("localhost", server.mdns_host):
        return raw.lower()
    try:
        ip = ipaddress.ip_address(hostname)
    except ValueError:
        return None
    if ip.is_unspecified or ip.is_multicast:
        return None
    if ip.is_loopback or ip.is_private or ip.is_link_local:
        return raw.lower()
    return None


class Clock(SimpleHTTPRequestHandler):
    timeout = 10

    def log_message(self, *args):
        pass

    def log_request(self, code="-", size="-"):
        if self.server.diagnose:
            # Report network failures without recording the private link or quota data.
            client = self.client_address[0].removeprefix("::ffff:")
            method = self.command if self.command in ("GET", "HEAD", "OPTIONS") else "-"
            print(f"{client} {method} HTTP {code}", flush=True)

    def valid_host(self):
        return valid_local_host(self.headers.get("Host"), self.server)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        super().end_headers()

    def do_OPTIONS(self):
        path = urlsplit(self.path).path
        host = self.valid_host()
        if not host or not path.startswith(self.server.prefix):
            return self.send_error(404)
        if path[len(self.server.prefix):] != "usage.json":
            return self.send_error(405)
        origin = self.headers.get("Origin")
        if origin != PAGES_ORIGIN:
            return self.send_error(403)
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", PAGES_ORIGIN)
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Vary", "Origin, Access-Control-Request-Private-Network")
        if self.headers.get("Access-Control-Request-Private-Network") == "true":
            self.send_header("Access-Control-Allow-Private-Network", "true")
        self.end_headers()

    def do_GET(self):
        path = urlsplit(self.path).path
        host = self.valid_host()
        if not host or not path.startswith(self.server.prefix):
            return self.send_error(404)
        relative = path[len(self.server.prefix):]
        if relative == "usage.json":
            origin = self.headers.get("Origin")
            if origin not in (None, PAGES_ORIGIN, f"http://{host}"):
                return self.send_error(403)
            data = self.server.snapshot
            self.send_response(200 if data else 503)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Vary", "Origin")
            if origin == PAGES_ORIGIN:
                self.send_header("Access-Control-Allow-Origin", PAGES_ORIGIN)
            self.end_headers()
            self.wfile.write(data)
            return
        self.path = "/" + (relative or "index.html")
        if self.path not in self.server.assets:
            return self.send_error(404)
        super().do_GET()

    def do_HEAD(self):
        self.send_error(405)


def mdns_hostname():
    short_host = socket.gethostname().split(".")[0].lower()
    return f"{short_host}.local" if short_host else "localhost"


def detect_lan_ip():
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.connect(("1.1.1.1", 80))
            candidate = sock.getsockname()[0]
        ip = ipaddress.ip_address(candidate)
        if ip.is_private and not ip.is_loopback and not ip.is_link_local:
            return candidate
    except (OSError, ValueError):
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            candidate = info[4][0]
            ip = ipaddress.ip_address(candidate)
            if ip.is_private and not ip.is_loopback and not ip.is_link_local:
                return candidate
    except (OSError, ValueError):
        pass
    return None


def ensure_prefix(link_file, port=None):
    previous_prefix = ""
    if link_file and link_file.exists():
        previous_prefix = urlsplit(link_file.read_text(encoding="utf-8-sig").strip()).path
    if re.fullmatch(r"/[A-Za-z0-9_-]{22}/", previous_prefix):
        return previous_prefix
    prefix = "/" + secrets.token_urlsafe(16) + "/"
    if link_file and port is not None:
        link_file.write_text(f"http://{mdns_hostname()}:{port}{prefix}\n", encoding="utf-8")
    return prefix


def build_pages_link(server_url):
    return f"{PAGES_APP_URL}#server={quote(server_url, safe=':/')}"


def probe_server(port, prefix):
    conn = None
    try:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
        conn.request("GET", prefix + "usage.json")
        resp = conn.getresponse()
        body = resp.read()
        data = None
        if resp.status == 200 and body:
            try:
                parsed = json.loads(body)
                if isinstance(parsed, dict):
                    data = parsed
            except ValueError:
                pass
        return True, resp.status, data
    except (OSError, http.client.HTTPException):
        return False, None, None
    finally:
        if conn is not None:
            conn.close()


def copy_to_clipboard(text):
    if os.name != "nt":
        return False
    try:
        result = subprocess.run(
            ["clip.exe"],
            input=text.encode("utf-8"),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        return result.returncode == 0
    except OSError:
        return False


def stop_background_servers(port):
    if os.name == "nt":
        script = (
            "Get-CimInstance Win32_Process | "
            f"Where-Object {{ $_.Name -match '^pythonw?\\.exe$' -and $_.CommandLine -match 'usage_server\\.py' -and $_.ProcessId -ne {os.getpid()} }} | "
            "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
        )
        subprocess.run(
            ["powershell", "-NoProfile", "-Command", script],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    deadline = time.time() + 3
    while time.time() < deadline:
        running, _, _ = probe_server(port, "/")
        if not running:
            break
        time.sleep(0.2)


def start_background_server(port, link_file):
    prefix = ensure_prefix(link_file, port=port)
    exe_path = Path(sys.executable)
    pythonw = exe_path.with_name("pythonw.exe")
    exe = str(pythonw if pythonw.exists() else exe_path)
    flags = (
        getattr(subprocess, "DETACHED_PROCESS", 0)
        | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
        | getattr(subprocess, "CREATE_NO_WINDOW", 0)
    )
    subprocess.Popen(
        [exe, str(ROOT / "usage_server.py"), "--bind", "auto", "--port", str(port), "--link-file", str(link_file)],
        cwd=str(ROOT),
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=flags,
    )
    deadline = time.time() + 15
    last_running = False
    last_data = None
    while time.time() < deadline:
        running, status, data = probe_server(port, prefix)
        if running:
            last_running = True
            if status == 200 and data:
                return True, data
            last_data = data
        time.sleep(0.5)
    return last_running, last_data


def format_quotas(data):
    if not data:
        return "Cargando lecturas…"
    labels = (
        ("Codex", "Codex"),
        ("Antigravity", "Antigravity"),
        ("AntigravityShared", "Antigravity′"),
        ("Copilot", "Copilot"),
    )
    parts = []
    for key, label in labels:
        entry = data.get(key)
        if isinstance(entry, dict) and isinstance(entry.get("percent"), (int, float)):
            parts.append(f"{label} {round(entry['percent'])}%")
    return " · ".join(parts) if parts else "Sin lecturas disponibles todavía"


def print_panel(port, link_file, running, data):
    prefix = ensure_prefix(link_file, port=port)
    mdns_url = f"http://{mdns_hostname()}:{port}{prefix}"
    pages_mdns = build_pages_link(mdns_url)
    lan_ip = detect_lan_ip()
    ip_url = f"http://{lan_ip}:{port}{prefix}" if lan_ip else None
    pages_ip = build_pages_link(ip_url) if ip_url else None

    print("", flush=True)
    print("=== Protector Pantalla · Servidor de cuotas ===", flush=True)
    print(f"Estado : {'ACTIVO' if running else 'DETENIDO'} (puerto {port}, dual-stack mDNS)", flush=True)
    print(f"Cuotas : {format_quotas(data) if running else 'Servidor detenido'}", flush=True)
    print(f"mDNS   : {mdns_url}", flush=True)
    print(f"1-clic : {pages_mdns}", flush=True)
    if ip_url:
        print(f"IP red : {ip_url}", flush=True)
        print(f"1-clic : {pages_ip}  (alternativa si Android no resuelve .local)", flush=True)
    print("", flush=True)
    return {"mdns": mdns_url, "pages_mdns": pages_mdns, "ip": ip_url, "pages_ip": pages_ip}


def run_panel(port, link_file):
    prefix = ensure_prefix(link_file, port=port)
    running, _, data = probe_server(port, prefix)
    if not running:
        print("Iniciando servidor en segundo plano y leyendo cuotas...", flush=True)
        running, data = start_background_server(port, link_file)
    urls = print_panel(port, link_file, running, data)
    if copy_to_clipboard(urls["pages_mdns"]):
        print("Enlace 1-clic copiado al portapapeles.", flush=True)
    while True:
        opts = [
            "[1] Copiar URL mDNS",
            "[2] Copiar enlace 1-clic (mDNS)",
        ]
        if urls["ip"]:
            opts.append("[3] Copiar URL IP de red")
            opts.append("[4] Copiar enlace 1-clic (IP)")
        opts.extend([
            "[R] Reiniciar servidor y refrescar cuotas",
            "[D] Detener servidor",
            "[Enter] Cerrar ventana (el servidor sigue corriendo)",
        ])
        print("\n".join(opts), flush=True)
        try:
            choice = input("Opción: ").strip().lower()
        except (EOFError, KeyboardInterrupt):
            print("", flush=True)
            break
        if choice == "":
            break
        elif choice == "1":
            print("Copiado." if copy_to_clipboard(urls["mdns"]) else urls["mdns"], flush=True)
        elif choice == "2":
            print("Copiado." if copy_to_clipboard(urls["pages_mdns"]) else urls["pages_mdns"], flush=True)
        elif choice == "3" and urls["ip"]:
            print("Copiado." if copy_to_clipboard(urls["ip"]) else urls["ip"], flush=True)
        elif choice == "4" and urls["pages_ip"]:
            print("Copiado." if copy_to_clipboard(urls["pages_ip"]) else urls["pages_ip"], flush=True)
        elif choice == "r":
            print("Reiniciando servidor y leyendo cuotas...", flush=True)
            stop_background_servers(port)
            running, data = start_background_server(port, link_file)
            urls = print_panel(port, link_file, running, data)
        elif choice == "d":
            stop_background_servers(port)
            print("Servidor detenido.", flush=True)
            break
        else:
            print("Opción no válida.", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--bind", default=None,
                        help="IP local exacta de esta PC, o 'auto' para todas las interfaces locales (mDNS .local)")
    parser.add_argument("--port", type=int, default=None)
    parser.add_argument("--link-file", type=Path, default=None, help="Archivo local donde conservar el enlace Wi-Fi")
    parser.add_argument("--diagnose", action="store_true", help="Registrar solo IP, método y estado HTTP")
    parser.add_argument("--celular", action="store_true", help="Atajo para --bind auto --port 8787 --link-file enlace.txt --diagnose")
    parser.add_argument("--panel", action="store_true", help="Abrir panel interactivo para iniciar/gestionar el servidor")
    parser.add_argument("--estado", action="store_true", help="Mostrar estado actual del servidor y salir")
    args = parser.parse_args()
    os.chdir(ROOT)
    mobile_mode = args.celular or args.panel or args.estado
    args.bind = args.bind if args.bind is not None else ("auto" if mobile_mode else "127.0.0.1")
    args.port = args.port if args.port is not None else (MOBILE_PORT if mobile_mode else 8790)
    args.link_file = args.link_file if args.link_file is not None else (MOBILE_LINK_FILE if mobile_mode else None)
    if args.celular:
        args.diagnose = True
    if args.estado:
        prefix = ensure_prefix(args.link_file)
        running, _, data = probe_server(args.port, prefix)
        print_panel(args.port, args.link_file, running, data)
        sys.exit(0 if running else 1)
    if args.panel:
        run_panel(args.port, args.link_file)
        sys.exit(0)
    wildcard = args.bind.lower() in WILDCARD_BINDS
    if wildcard:
        try:
            http = DualStackHTTPServer(("::", args.port), Clock)
        except OSError:
            http = ThreadingHTTPServer(("0.0.0.0", args.port), Clock)
        http.allow_any_local_host = True
        http.port = args.port
        http.mdns_host = mdns_hostname()
        http.address = f"{http.mdns_host}:{args.port}"
    else:
        http = ThreadingHTTPServer((args.bind, args.port), Clock)
        http.allow_any_local_host = False
        http.port = args.port
        http.mdns_host = ""
        http.address = f"{args.bind}:{args.port}"
    http.diagnose = args.diagnose
    http.prefix = ensure_prefix(args.link_file) if (wildcard or args.bind != "127.0.0.1") else "/"
    http.assets = {"/index.html", "/styles.css", "/manifest.json", "/sw.js"}
    for folder in ("js", "icons"):
        http.assets.update("/" + f.as_posix() for f in Path(folder).rglob("*") if f.suffix in (".js", ".png"))
    http.snapshot = b""
    threading.Thread(target=refresh, args=(http,), daemon=True).start()
    link = "http://" + http.address + http.prefix
    if args.link_file:
        args.link_file.write_text(link + "\n", encoding="utf-8")
    print(link, flush=True)
    http.serve_forever()
