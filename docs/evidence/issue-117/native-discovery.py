"""Exercise Codex's skills/list request in the current worker without changing permissions."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

root = Path(sys.argv[1]).resolve()
probe = Path(sys.argv[2]).resolve()
probe.mkdir(parents=True, exist_ok=True)
messages = [
    {"id": 1, "method": "initialize", "params": {"clientInfo": {"name": "cryptoscope-skill-check", "version": "1.0.0"}}},
    {"method": "initialized"},
    {"id": 2, "method": "skills/list", "params": {"cwds": [str(root)], "forceReload": True}},
]
settings = ["-c", f'sqlite_home="{probe}/sqlite"', "-c", f'log_dir="{probe}/logs"']
result = subprocess.run(["codex", "app-server", "--listen", "stdio://", *settings],
                        input="".join(json.dumps(message) + "\n" for message in messages),
                        cwd=root, text=True, capture_output=True, timeout=15)
errors = [line for line in result.stderr.splitlines() if "Read-only file system" in line]
response = next((value for line in result.stdout.splitlines() if line.startswith("{")
                 for value in [json.loads(line)] if value.get("id") == 2), None)
expected = {file.parent.name for file in (root / ".agents/skills").glob("*/SKILL.md")}
found = []
if response:
    for entry in response.get("result", {}).get("data", []):
        for skill in entry.get("skills", []):
            path = Path(skill.get("path", "."))
            if skill.get("enabled") and path.is_relative_to(root / ".agents/skills"):
                found.append(skill["name"])
print(json.dumps({"command": "codex app-server --listen stdio://; initialize; skills/list",
                  "exitCode": result.returncode, "discoveryResponse": response is not None,
                  "discoveredProjectSkills": sorted(found), "expectedProjectSkills": len(expected),
                  "environmentErrors": errors}))
if not response or result.returncode or set(found) != expected:
    raise SystemExit(1)
