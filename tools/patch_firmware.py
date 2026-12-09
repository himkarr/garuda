#!/usr/bin/env python3
"""
Garuda firmware patch tool (ESP32 app images).

Rebrands a pre-compiled Maricha ESP32 app image in place, keeping every string
the same length so all internal pointers stay valid, then repairs the image
checksum and the trailing SHA256 so esptool accepts it.

Usage:
    python3 tools/patch_firmware.py input-app.bin output-app.bin

Validate afterwards:
    esptool image-info output-app.bin
"""
import hashlib
import struct
import sys

REPLACEMENTS = [
    # (old, new)  -- new must be <= len(old); shorter strings are NUL padded
    (b"Maricha-%02X%02X", b"Garuda-%02X%02X"),
    (b"c5_demo_console", b"garuda_firmware"),
]


def parse_segments(data):
    """Return [(file_offset_of_data, length)] for an ESP32 app image."""
    if data[0] != 0xE9:
        raise ValueError("not an ESP app image (magic != 0xE9)")
    count = data[1]
    pos = 24  # ESP32 extended image header
    segs = []
    for _ in range(count):
        _load, length = struct.unpack("<II", data[pos:pos + 8])
        segs.append((pos + 8, length))
        pos += 8 + length
    return segs, pos


def checksum(data, segs):
    ck = 0xEF
    for off, length in segs:
        for b in data[off:off + length]:
            ck ^= b
    return ck


def patch(src_path, dst_path):
    data = bytearray(open(src_path, "rb").read())
    segs, end = parse_segments(data)
    ck_off = end + (15 - (end % 16))   # esptool's align_file_position
    sha_off = len(data) - 32

    assert data[ck_off] == checksum(data, segs), "unexpected checksum layout"
    assert hashlib.sha256(data[:sha_off]).digest() == bytes(data[sha_off:]), "unexpected digest layout"

    count = 0
    for old, new in REPLACEMENTS:
        i = 0
        while True:
            i = data.find(old, i)
            if i < 0:
                break
            # pad with NUL so a shorter replacement stays a valid C string
            data[i:i + len(old)] = new + b"\x00" * (len(old) - len(new))
            count += 1
            i += len(old)

    # MARICHA -> GARUDA, keeping the original 7-byte width
    i = 0
    while True:
        i = data.find(b"MARICHA", i)
        if i < 0:
            break
        data[i:i + 7] = b"GARUDA\x00" if data[i + 7] == 0 else b"GARUDA "
        count += 1
        i += 7

    data[ck_off] = checksum(data, segs)
    data[sha_off:] = hashlib.sha256(data[:sha_off]).digest()
    open(dst_path, "wb").write(data)
    print(f"{count} patches applied -> {dst_path}")
    print(f"checksum 0x{data[ck_off]:02x}, sha256 rewritten")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(1)
    patch(sys.argv[1], sys.argv[2])
