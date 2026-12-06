#!/usr/bin/env python3
"""Publie app/ : GitHub → Render (https://agendact.onrender.com/)."""
from __future__ import annotations

import io
import json
import os
import subprocess
import uuid
import zipfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "app"
DEPLOY = ROOT / "data" / "deploy.json"
SECRETS = ROOT / "data" / "secrets.json"
PUBLIC = "https://agendact.onrender.com/"
GIT = r"C:\Users\Med\AppData\Local\grok\git\2.55.0.windows.5\cmd\git.exe"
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
    boundary = "----Agendact" + uuid.uuid4().hex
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
        headers={"User-Agent": "Agendact-publish/1.0", "Accept": "application/json", **(headers or {})},
        method=method,
    )
    with urllib.request.urlopen(req, timeout=120) as res:
        raw = res.read().decode("utf-8", "replace")
        return json.loads(raw) if raw else {}


def push_github() -> None:
    secrets = json.loads(SECRETS.read_text(encoding="utf-8"))
    token = secrets["githubToken"]
    env = os.environ.copy()
    env["GIT_TERMINAL_PROMPT"] = "0"
    subprocess.run([GIT, "-C", str(ROOT), "add", "-A"], check=True, env=env)
    dirty = subprocess.run([GIT, "-C", str(ROOT), "status", "--porcelain"], capture_output=True, text=True, env=env)
    if dirty.stdout.strip():
        subprocess.run([GIT, "-C", str(ROOT), "commit", "-m", "Agendact : publication"], check=True, env=env)
    remote = "https://github.com/mehdia-maker/plansa.git"
    url = f"https://x-access-token:{token}@github.com/mehdia-maker/plansa.git"
    r = subprocess.run(
        [GIT, "-C", str(ROOT), "-c", "credential.helper=", "push", url, "HEAD:main"],
        capture_output=True,
        text=True,
        env=env,
    )
    subprocess.run([GIT, "-C", str(ROOT), "remote", "set-url", "origin", remote], env=env)
    if r.returncode != 0:
        err = (r.stderr or r.stdout or "").replace(token, "***")
        raise SystemExit(err[:400])


def main() -> None:
    push_github()
    print(PUBLIC)


if __name__ == "__main__":
    main()
