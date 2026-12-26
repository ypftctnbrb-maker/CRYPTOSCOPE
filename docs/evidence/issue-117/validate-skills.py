"""Verify the checked-in project skill inventory and local reference boundaries."""
import argparse
import hashlib
import json
from pathlib import Path
import re
from urllib.parse import urlparse

import yaml

parser = argparse.ArgumentParser()
parser.add_argument("root", type=Path)
parser.add_argument("manifest", type=Path)
args = parser.parse_args()
root = (args.root / ".agents/skills").resolve()
manifest = json.loads(args.manifest.read_text())
names = {item["name"] for item in manifest["skills"]}
actual = {file.parent.name for file in root.glob("*/SKILL.md")}
assert len(names) == len(manifest["skills"])
if names != actual:
    raise SystemExit(f"Skill inventory mismatch. Missing {sorted(names - actual)}, unexpected {sorted(actual - names)}")
assert names, "empty inventory"
declared = {}
for item in manifest["skills"]:
    name = item["name"]
    directory = root / name
    raw = (directory / "SKILL.md").read_text()
    assert raw.startswith("---\n"), name
    head, body = raw[4:].split("\n---\n", 1)
    header = yaml.safe_load(head)
    assert header["name"] == name and 0 < len(header["description"]) <= 1024, name
    assert re.fullmatch(r"[a-z][a-z0-9-]*", name)
    if item["license"] != "Project-authored":
        assert (directory / "LICENSE").is_file(), name
    assert "GPL" not in item["license"], name
    for document in directory.rglob("*.md"):
        payload = document.read_text()
        assert not re.search(r"OPENROUTER_API_KEY|PERPLEXITY_API_KEY|uv pip install|sudo |curl .*\|", payload), document
        for url in re.findall(r"\]\(([^)]+)\)", payload):
            if not urlparse(url).scheme:
                target = (document.parent / url.split("#")[0]).resolve()
                assert target.is_relative_to(root) and target.is_file(), (document, url)
            else:
                assert urlparse(url).scheme == "https", url
    assert body.strip()
    for source in item["sources"]:
        assert re.fullmatch(r"[0-9a-f]{64}", source["sha256"])
        assert source["commit"] is None or re.fullmatch(r"[0-9a-f]{40}", source["commit"])
    declared.update(item["files"])
observed = {}
for file in sorted(root.rglob("*")):
    assert not file.is_symlink(), file
    if file.is_file():
        assert file.suffix == ".md" or file.name == "LICENSE", file
        assert file.stat().st_mode & 0o111 == 0, file
        observed[str(file.relative_to(root))] = hashlib.sha256(file.read_bytes()).hexdigest()
assert observed == declared, "file set or manifest hashes differ"
print(json.dumps({"installed": sorted(names), "documentsAndLicenses": len(observed),
                  "localReferences": len(list(root.glob("*/references/*.md"))), "allHashesMatch": True}))
