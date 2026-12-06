#!/usr/bin/env python3
"""Génère Agendact.ico (icône Agendact, calendrier cuivre, fond sombre). Stdlib uniquement."""
from __future__ import annotations

import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
INK = (12, 11, 9, 255)
INK2 = (22, 20, 15, 255)
COPPER = (200, 137, 74, 255)
COPPER2 = (232, 181, 106, 255)
PAPER = (239, 230, 214, 255)
PAPER_DIM = (180, 168, 148, 255)


def png_rgba(size: int, buf: bytearray) -> bytes:
    raw = b"".join(b"\x00" + bytes(buf[y * size * 4 : (y + 1) * size * 4]) for y in range(size))

    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


def ico_from_pngs(pngs: list[tuple[int, bytes]]) -> bytes:
    count = len(pngs)
    offset = 6 + 16 * count
    entries = b""
    payload = b""
    for size, data in pngs:
        ww = 0 if size >= 256 else size
        hh = 0 if size >= 256 else size
        entries += struct.pack("<BBBBHHII", ww, hh, 0, 0, 1, 32, len(data), offset)
        payload += data
        offset += len(data)
    return struct.pack("<HHH", 0, 1, count) + entries + payload


def put(buf: bytearray, size: int, x: int, y: int, color: tuple[int, int, int, int]) -> None:
    if 0 <= x < size and 0 <= y < size:
        i = (y * size + x) * 4
        buf[i : i + 4] = bytes(color)


def blend(buf: bytearray, size: int, x: int, y: int, color: tuple[int, int, int, int], a: float) -> None:
    if not (0 <= x < size and 0 <= y < size):
        return
    i = (y * size + x) * 4
    r, g, b, _ = buf[i], buf[i + 1], buf[i + 2], buf[i + 3]
    buf[i] = int(r + (color[0] - r) * a)
    buf[i + 1] = int(g + (color[1] - g) * a)
    buf[i + 2] = int(b + (color[2] - b) * a)
    buf[i + 3] = 255


def fill_rect(buf: bytearray, size: int, x0: int, y0: int, x1: int, y1: int, color) -> None:
    x0, x1 = max(0, x0), min(size, x1)
    y0, y1 = max(0, y0), min(size, y1)
    row = bytes(color)
    for y in range(y0, y1):
        start = (y * size + x0) * 4
        for x in range(x1 - x0):
            buf[start + x * 4 : start + x * 4 + 4] = row


def fill_round_rect(buf: bytearray, size: int, x0: int, y0: int, x1: int, y1: int, r: int, color) -> None:
    fill_rect(buf, size, x0 + r, y0, x1 - r, y1, color)
    fill_rect(buf, size, x0, y0 + r, x1, y1 - r, color)
    for cy, cx in ((y0 + r, x0 + r), (y0 + r, x1 - r - 1), (y1 - r - 1, x0 + r), (y1 - r - 1, x1 - r - 1)):
        r2 = r * r
        for y in range(cy - r, cy + r + 1):
            for x in range(cx - r, cx + r + 1):
                if (x - cx) * (x - cx) + (y - cy) * (y - cy) <= r2:
                    put(buf, size, x, y, color)


def draw(size: int) -> bytearray:
    buf = bytearray(size * size * 4)
    # transparent outside, opaque inside
    for i in range(0, len(buf), 4):
        buf[i : i + 4] = b"\x00\x00\x00\x00"

    m = max(1, size // 16)
    x0, y0, x1, y1 = m, m, size - m, size - m
    rad = max(3, size // 8)
    fill_round_rect(buf, size, x0, y0, x1, y1, rad, INK)
    # inner panel
    fill_round_rect(buf, size, x0 + 1, y0 + 1, x1 - 1, y1 - 1, rad - 1, INK2)

    # copper header
    head_h = max(6, size * 28 // 100)
    fill_rect(buf, size, x0 + 1, y0 + 1, x1 - 1, y0 + head_h, COPPER)
    # round top of header
    fill_round_rect(buf, size, x0 + 1, y0 + 1, x1 - 1, y0 + head_h + rad, rad - 1, COPPER)
    fill_rect(buf, size, x0 + 1, y0 + head_h - 2, x1 - 1, y0 + head_h + 2, COPPER)

    # binder rings
    ring_y = y0 + head_h // 2
    ring_r = max(1, size // 28)
    n_rings = 2 if size < 48 else 3
    for i in range(n_rings):
        cx = x0 + (x1 - x0) * (i + 1) // (n_rings + 1)
        for y in range(ring_y - ring_r - 1, ring_y + ring_r + 2):
            for x in range(cx - ring_r - 1, cx + ring_r + 2):
                d2 = (x - cx) ** 2 + (y - ring_y) ** 2
                if d2 <= (ring_r + 1) ** 2:
                    put(buf, size, x, y, PAPER if d2 <= ring_r * ring_r else INK)

    # grid
    pad = max(2, size // 14)
    gy0 = y0 + head_h + pad
    gy1 = y1 - pad
    gx0 = x0 + pad
    gx1 = x1 - pad
    cols, rows = 4, 3
    cell_w = max(1, (gx1 - gx0) // cols)
    cell_h = max(1, (gy1 - gy0) // rows)
    dot_r = max(1, min(cell_w, cell_h) // 5)
    highlight = (1, 1)
    for row in range(rows):
        for col in range(cols):
            cx = gx0 + col * cell_w + cell_w // 2
            cy = gy0 + row * cell_h + cell_h // 2
            color = COPPER2 if (col, row) == highlight else PAPER_DIM
            rr = dot_r + (1 if (col, row) == highlight and size >= 32 else 0)
            r2 = rr * rr
            for y in range(cy - rr, cy + rr + 1):
                for x in range(cx - rr, cx + rr + 1):
                    if (x - cx) ** 2 + (y - cy) ** 2 <= r2:
                        put(buf, size, x, y, color)

    # copper border ring
    # draw a 1px copper outline on the rounded rect by sampling alpha edges
    for y in range(size):
        for x in range(size):
            i = (y * size + x) * 4
            if buf[i + 3] == 0:
                continue
            edge = False
            for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                nx, ny = x + dx, y + dy
                if not (0 <= nx < size and 0 <= ny < size) or buf[(ny * size + nx) * 4 + 3] == 0:
                    edge = True
                    break
            if edge:
                put(buf, size, x, y, COPPER)

    return buf


def main() -> None:
    sizes = [16, 32, 48, 64, 128, 256]
    pngs = []
    for s in sizes:
        buf = draw(s)
        pngs.append((s, png_rgba(s, buf)))
    ico = ico_from_pngs(pngs)
    (ROOT / "Agendact.ico").write_bytes(ico)
    (ROOT / "app" / "favicon.ico").write_bytes(ico)
    (ROOT / "app" / "icon.png").write_bytes(pngs[-1][1])
    print("ok", ROOT / "Agendact.ico")


if __name__ == "__main__":
    main()
