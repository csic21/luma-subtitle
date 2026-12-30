#!/usr/bin/env python3
"""Print the PE optional-header Subsystem of a Windows executable (2 = GUI, 3 = console)."""
import struct, sys

def subsystem(path):
    with open(path, "rb") as f:
        data = f.read()
    if data[:2] != b"MZ":
        raise SystemExit(f"{path}: not a PE file (no MZ header)")
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    if data[pe:pe + 4] != b"PE\0\0":
        raise SystemExit(f"{path}: not a PE file (no PE signature)")
    # Optional header starts after PE signature (4) + COFF header (20); Subsystem is at offset 68.
    return struct.unpack_from("<H", data, pe + 24 + 68)[0]

if __name__ == "__main__":
    path = sys.argv[1]
    value = subsystem(path)
    names = {2: "WINDOWS_GUI", 3: "WINDOWS_CUI"}
    print(f"{path}: subsystem {value} ({names.get(value, 'other')})")
    if len(sys.argv) > 2 and value != int(sys.argv[2]):
        raise SystemExit(f"expected subsystem {sys.argv[2]}, got {value}")
