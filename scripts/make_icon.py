"""Generate tray icons (multi-size ICO + PNG) without external dependencies."""
import struct
import zlib
from pathlib import Path

ASSETS = Path(__file__).resolve().parent.parent / "assets"
SIZES = (16, 32, 48, 64)          # tray icon: small sizes render crisply
APP_SIZES = (32, 64, 128, 256)    # installer/exe icon: electron-builder needs >=256


def chunk(tag: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)


def pixel(x: float, y: float, size: int):
    scale = size / 64
    cx = cy = size / 2
    dist = ((x - cx) ** 2 + (y - cy) ** 2) ** 0.5
    if dist > 30 * scale:
        return (0, 0, 0, 0)
    base = (32, 104, 198, 255)
    if 20 * scale <= x <= 45 * scale and 18 * scale <= y <= 46 * scale:
        if y >= (18 + (x / scale - 20) * 0.6) * scale and y <= (46 - (x / scale - 20) * 0.6) * scale:
            return (255, 255, 255, 255)
    return base


def make_png(size: int) -> bytes:
    raw = bytearray()
    for y in range(size):
        raw.append(0)
        for x in range(size):
            raw.extend(pixel(x + 0.5, y + 0.5, size))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + chunk(b"IEND", b"")
    )


def make_ico(images: list[tuple[int, bytes]]) -> bytes:
    header = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    entries = bytearray()
    payload = bytearray()
    for size, png in images:
        entries += struct.pack(
            "<BBBBHHII",
            size if size < 256 else 0,
            size if size < 256 else 0,
            0, 0, 1, 32, len(png), offset,
        )
        payload += png
        offset += len(png)
    return header + bytes(entries) + bytes(payload)


def main():
    ASSETS.mkdir(parents=True, exist_ok=True)
    images = [(size, make_png(size)) for size in SIZES]
    (ASSETS / "tray.png").write_bytes(images[-1][1])
    (ASSETS / "tray.ico").write_bytes(make_ico(images))

    app_images = [(size, make_png(size)) for size in APP_SIZES]
    (ASSETS / "app.ico").write_bytes(make_ico(app_images))
    print(
        f"wrote tray.ico ({', '.join(str(s) for s in SIZES)}px) "
        f"and app.ico ({', '.join(str(s) for s in APP_SIZES)}px)"
    )


if __name__ == "__main__":
    main()
