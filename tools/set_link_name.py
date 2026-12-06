#!/usr/bin/env python3
"""Attache le nom lisible plansa.brewpage.app (profil BrewPage gratuit, une fois)."""
from __future__ import annotations

import json
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEPLOY = ROOT / "data" / "deploy.json"
HOST = ROOT / "app" / "host.json"
NAME = "plansa"


def request(method: str, url: str, *, data: bytes | None = None, headers: dict | None = None) -> tuple[int, dict]:
    req = urllib.request.Request(
        url,
        data=data,
        headers={"User-Agent": "Agendact-publish/1.0", "Accept": "application/json", **(headers or {})},
        method=method,
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            raw = res.read().decode("utf-8", "replace")
            return res.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "replace")
        try:
            body = json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            body = {"raw": raw}
        return e.code, body


def main() -> None:
    cfg = json.loads(DEPLOY.read_text(encoding="utf-8"))
    token = cfg["ownerToken"]
    ns = cfg.get("namespace") or "public"
    sid = cfg["id"]
    code, out = request(
        "POST",
        f"https://brewpage.app/api/sites/{ns}/{sid}/link-name",
        data=json.dumps({"linkName": NAME}).encode("utf-8"),
        headers={"Content-Type": "application/json", "X-Owner-Token": token},
    )
    if code >= 400:
        msg = out.get("message") or out.get("code") or str(out)
        print(f"ECHEC {code}: {msg}")
        print("1. Ouvrez https://account.brewpage.app/tokens")
        print("2. Connectez-vous (Google / GitHub / mail), gratuit")
        print("3. Add existing token, collez le ownerToken de data/deploy.json")
        print("4. Relancez: python tools/set_link_name.py")
        raise SystemExit(1)
    link = out.get("link") or f"https://{NAME}.brewpage.app/"
    cfg["url"] = link if link.endswith("/") else link + "/"
    cfg["linkName"] = NAME
    DEPLOY.write_text(json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    HOST.write_text(json.dumps({"url": cfg["url"]}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(cfg["url"])


if __name__ == "__main__":
    main()
