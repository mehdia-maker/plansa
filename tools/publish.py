#!/usr/bin/env python3
"""Publie le dossier app/ vers l'URL publique (BrewPage)."""
from __future__ import annotations

import io
import json
import uuid
import zipfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "app"
DEPLOY = ROOT / "data" / "deploy.json"
SITE_STATE = {
    "collections": {
        "contact": {
            "files": True,
            "maxDocsPerVisitor": 3,
        }
    }
}


def zip_app() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for p in APP.rglob("*"):
            if not p.is_file():
                continue
            if "__pycache__" in p.parts:
                continue
            z.write(p, p.relative_to(APP).as_posix())
    return buf.getvalue()


def multipart(fields: list[tuple[str, str | None, bytes, str]]) -> tuple[bytes, str]:
    boundary = "----Plansa" + uuid.uuid4().hex
    body = io.BytesIO()
    for name, filename, data, ctype in fields:
        body.write(f"--{boundary}\r\n".encode())
        disp = f'Content-Disposition: form-data; name="{name}"'
        if filename:
            disp += f'; filename="{filename}"'
        body.write(f"{disp}\r\n".encode())
        body.write(f"Content-Type: {ctype}\r\n\r\n".encode())
        body.write(data)
        body.write(b"\r\n")
    body.write(f"--{boundary}--\r\n".encode())
    return body.getvalue(), f"multipart/form-data; boundary={boundary}"


def request(method: str, url: str, *, data: bytes | None = None, headers: dict | None = None) -> dict:
    req = urllib.request.Request(
        url,
        data=data,
        headers={"User-Agent": "Plansa-publish/1.0", "Accept": "application/json", **(headers or {})},
        method=method,
    )
    with urllib.request.urlopen(req, timeout=120) as res:
        raw = res.read().decode("utf-8", "replace")
        return json.loads(raw) if raw else {}


def main() -> None:
    cfg = json.loads(DEPLOY.read_text(encoding="utf-8"))
    token = cfg["ownerToken"]
    ns = cfg.get("namespace") or "public"
    sid = cfg["id"]
    blob = zip_app()
    state = json.dumps(SITE_STATE, ensure_ascii=False).encode("utf-8")
    raw, ctype = multipart(
        [
            ("archive", "agendact.zip", blob, "application/zip"),
            ("state", None, state, "application/json"),
        ]
    )
    url = f"https://brewpage.app/api/sites/{ns}/{sid}"
    out = request(
        "PUT",
        url,
        data=raw,
        headers={"Content-Type": ctype, "X-Owner-Token": token, "X-Delivery-Mode": "subdomain"},
    )
    try:
        request(
            "PATCH",
            f"https://brewpage.app/api/{ns}/{sid}/state",
            data=state,
            headers={"Content-Type": "application/json", "X-Owner-Token": token},
        )
    except Exception:
        pass
    link = out.get("link") or cfg.get("url")
    print(link)


if __name__ == "__main__":
    main()
