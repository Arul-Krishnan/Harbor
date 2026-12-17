"""Inject package.json into an existing asar file."""
import json, struct, pathlib

ASAR = pathlib.Path("apps/desktop/release/win-unpacked/resources/app.asar")
PKG  = pathlib.Path("apps/desktop/package.json")

data = bytearray(ASAR.read_bytes())

# asar layout: [4B pickle_size=4][4B header_size][4B obj_size][4B str_size][header JSON][file data...]
# Chromium Pickle wraps the header: first 8 bytes are two uint32s (pickle header)
header_str_size = struct.unpack_from("<I", data, 12)[0]
header = json.loads(data[16 : 16 + header_str_size])

if "package.json" in header.get("files", {}):
    print("package.json already present, nothing to do.")
else:
    # Append package.json content to the end of the file data
    pkg_content = PKG.read_bytes()
    current_end = len(data)
    # Calculate current file data offset (right after the header block)
    header_block_size = 16 + header_str_size
    # Find the highest offset+size to get end of existing file data
    def max_offset(node):
        m = 0
        for v in node.get("files", {}).values():
            if "offset" in v:
                m = max(m, int(v["offset"]) + v["size"])
            elif "files" in v:
                m = max(m, max_offset(v))
        return m
    data_end = max_offset(header)
    new_offset = data_end
    # Add entry to header
    header["files"]["package.json"] = {"size": len(pkg_content), "offset": str(new_offset)}
    # Re-encode header
    new_header_bytes = json.dumps(header, separators=(",", ":")).encode()
    new_str_size = len(new_header_bytes)
    # Rebuild: pickle header (8 bytes) + new header + padding to 4-byte align + file data + new file
    old_header_block = 16 + header_str_size
    file_data = bytes(data[old_header_block:])
    # Pad new header to 4-byte boundary
    pad = (4 - (new_str_size % 4)) % 4
    padded = new_header_bytes + b"\x00" * pad
    new_obj_size = 4 + len(padded)  # obj_size includes the str_size uint32
    new_header_size = 8 + new_obj_size  # header_size = pickle payload size
    new_pickle = struct.pack("<IIII", 4, new_header_size, new_obj_size, new_str_size) + padded
    new_data = new_pickle + file_data + pkg_content
    ASAR.write_bytes(new_data)
    print(f"Injected package.json ({len(pkg_content)} bytes) at offset {new_offset}")
    print(f"New asar size: {len(new_data)} bytes")
