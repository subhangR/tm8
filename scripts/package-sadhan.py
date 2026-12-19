#!/usr/bin/env python3
"""Create a reproducible Sadhan plugin ZIP; never include the rest of the repo."""

import argparse
import json
from pathlib import Path
import zipfile

REPO = Path(__file__).resolve().parents[1]
PLUGIN = REPO / "plugins" / "sadhan"
FILES = (
    ".claude-plugin/plugin.json",
    "plugin.json",
    ".mcp.json",
    "mcp.json",
    "README.md",
    "LICENSE",
    "assets/icon.png",
    "references/mcp-connection.md",
    "skills/manage-work/SKILL.md",
    "skills/connect-tools/SKILL.md",
)


def package(output: Path) -> None:
    # Deliberately fixed: credentials, local configs, tests and development files
    # must not silently become part of a marketplace upload.
    contents = {}
    for name in FILES:
        path = PLUGIN / name
        if any(p.is_symlink() for p in (path, *path.parents) if p != REPO.parent):
            raise ValueError("Plugin files and their parent directories must not be symlinks")
        if not path.is_file():
            raise ValueError(f"Required plugin file missing: {name}")
        contents[name] = path.read_bytes()
    claude = json.loads(contents[".claude-plugin/plugin.json"])
    portable = json.loads(contents["plugin.json"])
    for field in ("name", "version", "description", "author", "license", "repository"):
        if claude.get(field) != portable.get(field):
            raise ValueError(f"Plugin manifests disagree on {field}")
    for filename, transport in ((".mcp.json", "http"), ("mcp.json", "streamable-http")):
        servers = json.loads(contents[filename])["mcpServers"]
        if servers != {"sadhan": {"type": transport, "url": "https://tm8.sh/sadhan/mcp"}}:
            raise ValueError(f"Unexpected endpoint or credential-bearing configuration in {filename}")
    if contents["LICENSE"].rstrip(b"\n") != (REPO / "LICENSE").read_bytes().rstrip(b"\n"):
        raise ValueError("Bundled license must match the repository license")
    for name, content in contents.items():
        if name.endswith("SKILL.md") and not content.startswith(b"---\nname: "):
            raise ValueError(f"Missing skill frontmatter: {name}")
    output = output.resolve()
    if output.is_relative_to(PLUGIN.resolve()):
        raise ValueError("Write release artifacts outside the plugin source directory")
    output.parent.mkdir(parents=True, exist_ok=True)
    # Exclusive creation preserves any existing artifact. Fixed timestamps and
    # permissions keep repeated builds byte-identical.
    with output.open("xb") as handle:
        with zipfile.ZipFile(handle, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for name in sorted(contents):
                entry = zipfile.ZipInfo(name, date_time=(2026, 12, 19, 0, 0, 0))
                entry.compress_type = zipfile.ZIP_DEFLATED
                entry.create_system = 3
                entry.external_attr = 0o100644 << 16
                archive.writestr(entry, contents[name])
    print(f"Created {output} ({len(contents)} files); package only, no publication performed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    try:
        package(args.output)
    except (OSError, ValueError, KeyError) as exc:
        parser.exit(1, f"Packaging failed: {exc}\n")
