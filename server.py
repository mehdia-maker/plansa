#!/usr/bin/env python3
# Agendact — serveur local (stdlib uniquement).
# API + fichiers statiques. Pour ajouter une route : table ROUTES plus bas.

from __future__ import annotations

import json
import os
import re
import sys
import socket
import base64
import mimetypes
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parent
APP = ROOT / "app"
DATA = ROOT / "data"
IMAGES = DATA / "images"
DB = DATA / "db.json"
PORT = int(os.environ.get("SERT_PORT", "4848"))
HOST = os.environ.get("SERT_HOST", "0.0.0.0")

DEFAULT_STATE = {
    "version": 1,
    "features": {
        "agenda": True,
        "editor": True,
        "overlays": True,
        "library": True,
        "player": True,
        "timeline": True,
        "settingsAgenda": True,
        "settingsAnimation": True,
        "display": True,
        "nowEvent": True,
    },
    "agenda": {
        "title": "Agendact",
        "subtitle": "Planning écran",
        "weekStartsOn": 1,
        "showWeekends": True,
        "dayStart": "08:00",
        "dayEnd": "23:00",
        "accent": "#c8894a",
        "showClock": True,
        "showDate": True,
        "venue": "",
    },
    "animation": {
        "defaultDurationMs": 6000,
        "defaultTransition": "fade",
        "gapMs": 400,
        "loop": True,
        "easing": "ease-in-out",
        "kenBurns": True,
    },
    "events": [],
    "library": [],
    "media": [],
}


def ensure_dirs() -> None:
    DATA.mkdir(parents=True, exist_ok=True)
    IMAGES.mkdir(parents=True, exist_ok=True)
    if not DB.exists():
        DB.write_text(json.dumps(DEFAULT_STATE, ensure_ascii=False, indent=2), encoding="utf-8")


def load_state() -> dict:
    ensure_dirs()
    try:
        raw = json.loads(DB.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        raw = {}
    state = json.loads(json.dumps(DEFAULT_STATE))
    state.update(raw if isinstance(raw, dict) else {})
    for key in ("features", "agenda", "animation"):
        base = dict(DEFAULT_STATE[key])
        incoming = state.get(key) if isinstance(state.get(key), dict) else {}
        base.update(incoming)
        state[key] = base
    if not isinstance(state.get("events"), list):
        state["events"] = []
    if not isinstance(state.get("library"), list):
        state["library"] = []
    if not isinstance(state.get("media"), list):
        state["media"] = []
    return state


def save_state(state: dict) -> dict:
    ensure_dirs()
    merged = load_state()
    incoming = dict(state) if isinstance(state, dict) else {}
    old_n = sum(len(merged.get(k) or []) for k in ("events", "library", "media"))
    new_n = sum(len(incoming.get(k) or []) for k in ("events", "library", "media"))
    if old_n > 0 and new_n == 0:
        for key in ("events", "library", "media"):
            incoming.pop(key, None)
    merged.update(incoming)
    merged["updatedAt"] = datetime.now(timezone.utc).isoformat()
    tmp = DB.with_suffix(".tmp")
    tmp.write_text(json.dumps(merged, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(DB)
    return merged


def uid(prefix: str) -> str:
    return f"{prefix}_{datetime.now().strftime('%Y%m%d%H%M%S%f')}"


def json_bytes(payload, code=200):
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    return code, "application/json; charset=utf-8", body


def read_json(handler) -> dict:
    length = int(handler.headers.get("Content-Length") or 0)
    if length <= 0:
        return {}
    if length > 20 * 1024 * 1024:
        raise ValueError("payload trop volumineux")
    raw = handler.rfile.read(length)
    if not raw:
        return {}
    data = json.loads(raw.decode("utf-8"))
    if not isinstance(data, dict):
        raise ValueError("JSON objet attendu")
    return data


SAFE_ID = re.compile(r"^[a-zA-Z0-9_-]{1,80}$")


def image_path(image_id: str) -> Path | None:
    if not SAFE_ID.match(image_id):
        return None
    matches = list(IMAGES.glob(image_id + ".*"))
    return matches[0] if matches else None


MAX_MEDIA = 64 * 1024 * 1024
MIME_EXT = {
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "video/mp4": ".mp4",
    "video/webm": ".webm",
    "video/quicktime": ".mov",
}


def ext_for(mime: str, header: str = "", name: str = "") -> str:
    mime = (mime or "").split(";")[0].strip().lower()
    if mime in MIME_EXT:
        return MIME_EXT[mime]
    if header.startswith("data:image/png"):
        return ".png"
    if header.startswith("data:image/webp"):
        return ".webp"
    if header.startswith("data:image/gif"):
        return ".gif"
    if "jpeg" in header or "jpg" in header:
        return ".jpg"
    if "video/mp4" in header or str(name).lower().endswith(".mp4"):
        return ".mp4"
    if "video/webm" in header or str(name).lower().endswith(".webm"):
        return ".webm"
    if "quicktime" in header or str(name).lower().endswith(".mov"):
        return ".mov"
    guessed = mimetypes.guess_extension(mime) or ""
    if guessed == ".jpe":
        return ".jpg"
    return guessed or ".bin"


def save_bytes(raw: bytes, name: str, mime: str, header: str = "", image_id: str | None = None) -> dict:
    if len(raw) > MAX_MEDIA:
        raise ValueError("fichier trop lourd (64 Mo max)")
    ext = ext_for(mime, header, name)
    if image_id and SAFE_ID.match(image_id):
        for old in IMAGES.glob(image_id + ".*"):
            try:
                old.unlink()
            except OSError:
                pass
    else:
        image_id = uid("img")
    path = IMAGES / f"{image_id}{ext}"
    path.write_bytes(raw)
    return {
        "id": image_id,
        "name": Path(name or "media").name,
        "mime": (mime or "").split(";")[0].strip() or "application/octet-stream",
        "url": f"/api/images/{image_id}",
        "size": len(raw),
    }


def save_image(payload: dict) -> dict:
    data_url = payload.get("data") or ""
    name = payload.get("name") or "image"
    mime = payload.get("mime") or "image/jpeg"
    if not isinstance(data_url, str) or "," not in data_url:
        raise ValueError("image base64 manquante")
    header, b64 = data_url.split(",", 1)
    raw = base64.b64decode(b64)
    return save_bytes(raw, name, mime, header)


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):
        sys.stderr.write("[sert] " + (fmt % args) + "\n")

    def _send(self, code, content_type, body: bytes, extra_headers=None):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, PUT, POST, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Filename, X-Image-Id")
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = unquote(parsed.path)
        if path == "/api/health":
            code, ct, body = json_bytes({
                "ok": True,
                "app": "agendact",
                "port": PORT,
                "host": HOST,
                "lan": lan_ip(),
            })
            return self._send(code, ct, body)
        if path == "/api/state":
            code, ct, body = json_bytes(load_state())
            return self._send(code, ct, body)
        if path.startswith("/api/images/"):
            image_id = path.rsplit("/", 1)[-1]
            p = image_path(image_id)
            if not p or not p.exists():
                code, ct, body = json_bytes({"error": "image introuvable"}, 404)
                return self._send(code, ct, body)
            mime = mimetypes.guess_type(str(p))[0] or "application/octet-stream"
            return self._send(200, mime, p.read_bytes(), {"Cache-Control": "public, max-age=86400"})
        return self._serve_static(path)

    def do_PUT(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/state":
            try:
                payload = read_json(self)
                state = save_state(payload)
                code, ct, body = json_bytes(state)
                return self._send(code, ct, body)
            except Exception as exc:
                code, ct, body = json_bytes({"error": str(exc)}, 400)
                return self._send(code, ct, body)
        code, ct, body = json_bytes({"error": "route inconnue"}, 404)
        self._send(code, ct, body)

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/images":
            try:
                payload = read_json(self)
                rec = save_image(payload)
                code, ct, body = json_bytes(rec, 201)
                return self._send(code, ct, body)
            except Exception as exc:
                code, ct, body = json_bytes({"error": str(exc)}, 400)
                return self._send(code, ct, body)
        if parsed.path == "/api/media":
            try:
                length = int(self.headers.get("Content-Length") or 0)
                if length <= 0:
                    raise ValueError("fichier vide")
                if length > MAX_MEDIA:
                    raise ValueError("fichier trop lourd (64 Mo max)")
                raw = self.rfile.read(length)
                mime = self.headers.get("Content-Type") or "application/octet-stream"
                name = unquote(self.headers.get("X-Filename") or "media")
                rec = save_bytes(raw, name, mime, image_id=unquote(self.headers.get("X-Image-Id") or "") or None)
                code, ct, body = json_bytes(rec, 201)
                return self._send(code, ct, body)
            except Exception as exc:
                code, ct, body = json_bytes({"error": str(exc)}, 400)
                return self._send(code, ct, body)
        code, ct, body = json_bytes({"error": "route inconnue"}, 404)
        self._send(code, ct, body)

    def do_DELETE(self):
        parsed = urlparse(self.path)
        path = parsed.path
        if path.startswith("/api/images/"):
            image_id = path.rsplit("/", 1)[-1]
            p = image_path(image_id)
            if p and p.exists():
                p.unlink()
            code, ct, body = json_bytes({"ok": True, "id": image_id})
            return self._send(code, ct, body)
        code, ct, body = json_bytes({"error": "route inconnue"}, 404)
        self._send(code, ct, body)

    def _serve_static(self, path: str):
        if path in ("/", ""):
            path = "/index.html"
        rel = path.lstrip("/").replace("\\", "/")
        target = (APP / rel).resolve()
        try:
            target.relative_to(APP.resolve())
        except ValueError:
            code, ct, body = json_bytes({"error": "interdit"}, 403)
            return self._send(code, ct, body)
        if target.is_dir():
            target = target / "index.html"
        if not target.exists() or not target.is_file():
            body = b"Introuvable"
            return self._send(404, "text/plain; charset=utf-8", body)
        mime = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        if target.suffix in {".js", ".mjs"}:
            mime = "text/javascript; charset=utf-8"
        elif target.suffix == ".css":
            mime = "text/css; charset=utf-8"
        elif target.suffix == ".html":
            mime = "text/html; charset=utf-8"
        elif target.suffix == ".webmanifest":
            mime = "application/manifest+json"
        self._send(200, mime, target.read_bytes())


class AppServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def lan_ip() -> str:
    """Wi-Fi local, sans VPN ni lien-local."""
    skip = ("127.", "169.254.", "10.2.")
    preferred: list[str] = []
    others: list[str] = []
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip.startswith(skip):
                continue
            if ip.startswith("192.168."):
                preferred.append(ip)
            else:
                others.append(ip)
    except OSError:
        pass
    if preferred:
        return preferred[0]
    if others:
        return others[0]
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        probe.connect(("8.8.8.8", 80))
        ip = probe.getsockname()[0]
        if ip and not ip.startswith(skip):
            return ip
    except OSError:
        pass
    finally:
        probe.close()
    return "127.0.0.1"


def port_open() -> bool:
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(0.4)
    try:
        s.connect(("127.0.0.1", PORT))
        return True
    except OSError:
        return False
    finally:
        s.close()


def attach_logs() -> None:
    ensure_dirs()
    logf = (DATA / "agendact-server.log").open("a", encoding="utf-8")
    if sys.stdout is None:
        sys.stdout = logf
    if sys.stderr is None:
        sys.stderr = logf


def say(msg: str) -> None:
    try:
        if sys.stdout is not None:
            print(msg, flush=True)
    except Exception:
        pass


def main() -> None:
    attach_logs()
    try:
        httpd = AppServer((HOST, PORT), Handler)
    except OSError as exc:
        if port_open():
            say(f"Agendact deja lance  http://127.0.0.1:{PORT}/")
            sys.exit(0)
        say(f"port {PORT} indisponible: {exc}")
        sys.exit(1)
    lan = lan_ip()
    say(f"Agendact  http://127.0.0.1:{PORT}/")
    if lan and lan != "127.0.0.1":
        say(f"telephone / tablette  http://{lan}:{PORT}/")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        say("stop")
        httpd.server_close()


if __name__ == "__main__":
    try:
        main()
    except Exception:
        import traceback
        ensure_dirs()
        with (DATA / "agendact-server.log").open("a", encoding="utf-8") as f:
            f.write(traceback.format_exc())
        raise

