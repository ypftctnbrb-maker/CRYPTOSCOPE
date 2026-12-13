#!/usr/bin/env python3
"""Run the tracked offline test inventory and static repository checks."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import file_digest
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import shlex
import signal
import subprocess
import sys
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
INVENTORY = ROOT / "scripts/ci-test-inventory.json"
JS = {".js", ".mjs", ".cjs"}
TEST_CODE = JS | {".py"}
TEXT = TEST_CODE | {".html", ".css", ".json", ".toml", ".yaml", ".yml", ".sh", ".md", ".txt", ".ini"}
SECRET_RULES = {
    "PEM private key": rb"-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----",
    "GitHub token": rb"(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})",
    "AWS access key ID": rb"(?<![A-Z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Z0-9])",
    "OpenAI project key": rb"sk-proj-[A-Za-z0-9_-]{30,}",
}
QA = "docs/evidence/issue-128/"


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT).decode().strip()


def tracked_files():
    output = subprocess.check_output(["git", "ls-files", "-z"], cwd=ROOT)
    return sorted(os.fsdecode(path) for path in output.split(b"\0") if path)


def is_test(path):
    name = Path(path).name
    return (path.startswith("tests/") or
            path.startswith("tools/") and re.search(r"(?:\.test\.[cm]?js$|^test_.*\.py$)", name) or
            path.startswith(QA + "browser-")) and Path(path).suffix in TEST_CODE


def verify_inventory(files, manifest):
    required = {"node", "python", "helpers", "browser", "manual_browser"}
    assert set(manifest) == required, "Unexpected test inventory categories"
    assert all(manifest[group] for group in required), "An inventory category is empty"
    assert all(Path(path).suffix in JS for path in manifest["node"]), "Invalid Node test file"
    assert all(Path(path).suffix == ".py" for path in manifest["python"]), "Invalid Python test file"
    declared = [path for group in required for path in manifest[group]]
    assert len(declared) == len(set(declared)), "Duplicate test inventory entry"
    discovered = {path for path in files if is_test(path)}
    missing = sorted(discovered - set(declared))
    unknown = sorted(set(declared) - discovered)
    absent = sorted(path for path in declared if not (ROOT / path).is_file())
    assert not (missing or unknown or absent), (
        f"Unclassified test files: {missing}; stale entries: {unknown}; missing files: {absent}"
    )
    for group in sorted(required):
        for path in manifest[group]:
            reason = manifest[group][path] if isinstance(manifest[group], dict) else ""
            print(f"{group}: {path}" + (f" ({reason})" if reason else ""))
    for path in files:
        if path.startswith("docs/evidence/") and Path(path).suffix in TEST_CODE and path not in discovered:
            print(f"Historical evidence / manual tooling: {path}")
    print(f"Inventory verified: {len(declared)} classified active files")


class Page(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.opens = self.closes = 0
        self.references = []

    def handle_starttag(self, tag, attrs):
        self.opens += tag == "html"
        self.references.extend((key, value) for key, value in attrs if key in {"href", "src"} and value)

    def handle_endtag(self, tag):
        self.closes += tag == "html"


def static_checks(files):
    for rule, pattern in SECRET_RULES.items():
        matches = [path for path in files if
                   (Path(path).suffix in TEXT or Path(path).name.startswith(".env")) and
                   re.search(pattern, (ROOT / path).read_bytes())]
        assert not matches, f"{rule} signature in files: {', '.join(matches)}"
    print(f"Credential signature scan passed ({len(SECRET_RULES)} rules; paths only on failure)")
    scripts = [path for path in files if Path(path).suffix in JS]
    pages = [path for path in files if Path(path).suffix == ".html"]
    assert scripts and pages, "No tracked JavaScript or HTML files"
    for path in scripts:
        result = subprocess.run(["node", "--check", str(ROOT / path)], stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL, check=False)
        assert result.returncode == 0, f"JavaScript syntax check failed: {path} (exit {result.returncode})"
        print(f"Syntax: {path}")
    for path in pages:
        page = Page()
        page.feed((ROOT / path).read_text(encoding="utf-8"))
        page.close()
        assert page.opens == page.closes == 1, f"HTML root missing or duplicated: {path}"
        for attr, reference in page.references:
            url = urlsplit(reference)
            if url.scheme or url.netloc or not url.path:
                continue
            local = unquote(url.path)
            relative = Path(local.lstrip("/")) if local.startswith("/") else Path(path).parent / local
            target = (ROOT / relative).resolve()
            assert target.is_relative_to(ROOT), f"Local {attr} leaves the repository: {path}"
            if target.is_dir():
                target /= "index.html"
            assert target.is_file(), f"Missing local {attr} target: {path} ({relative})"
        print(f"HTML root and local href/src: {path}")
    print(f"Static checks passed: {len(scripts)} JavaScript syntax checks, {len(pages)} HTML pages")


def run_case(args, *, env=None, logfile=None, timeout=150):
    print(f"RUN {shlex.join(map(str, args))}", flush=True)
    destination = logfile.open("w", encoding="utf-8") if logfile else None
    try:
        with subprocess.Popen(args, cwd=ROOT, env=env, stdout=destination, start_new_session=True,
                              stderr=subprocess.STDOUT if destination else None) as process:
            try:
                code = process.wait(timeout=timeout)
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                code = 124
    finally:
        if destination:
            destination.close()
    print(f"EXIT {code} {args[-1]}" + (f" [{logfile}]" if logfile else ""), flush=True)
    if code and logfile:
        print(logfile.read_text(encoding="utf-8", errors="replace")[-5000:], flush=True)
    return code


def offline_tests(manifest):
    env = {**os.environ, "PYTHONDONTWRITEBYTECODE": "1"}
    results = [run_case(["node", path], env=env) for path in manifest["node"]]
    results += [run_case([sys.executable, path], env=env) for path in manifest["python"]]
    return results


def record_build(output, env):
    for key, digest in (("commit", git("rev-parse", "HEAD")), ("tree", git("rev-parse", "HEAD^{tree}"))):
        print(f"{key}: {digest}")
    subprocess.run(["node", "--version"], env=env, check=True)
    subprocess.run([env["CHROME_BIN"], "--version"], env=env, check=True)
    (output / "revision.txt").write_text(git("log", "-1", "--format=%H%n%T") + "\n", encoding="ascii")


def browser_tests(manifest, output):
    output.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ)
    for name in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"):
        env.pop(name, None)
    env.update({"LIVE": "0", "LIVE_REST": "0", "ENGINE": "chromium", "ENGINES": "chromium",
                "BROWSER_ENGINE": "chromium", "WIDTHS": "390,1920", "CVD_BASELINE": "0",
                "EXPECTED_SHA": git("rev-parse", "HEAD"), "CHROME_BIN": env.get("CHROME_BIN", "/usr/bin/google-chrome")})
    record_build(output, env)
    workspace = output / "builds"
    workspace.mkdir()
    profiles = {}
    needed = set(manifest["browser"].values())
    for profile in ("fixture", "restricted", "fallback", "demo"):
        build = workspace / profile
        profiles[profile] = build
        prepare = ["bash", "scripts/prepare-preview.sh", build, env["EXPECTED_SHA"], "--dashboard"]
        if profile == "demo":
            prepare.append("--demo")
        if run_case(prepare, env=env):
            return [1]
        if profile != "fixture" and profile in needed:
            flags = {"restricted": ["--no-market-data"], "demo": ["--demo"], "fallback": []}
            worker = build / "server/index.mjs"
            if run_case(["node", "scripts/prepare-preview-worker.mjs", build, worker, *flags[profile]], env=env):
                return [1]
            if run_case(["node", QA + "verify-worker.mjs", worker, env["EXPECTED_SHA"]], env=env):
                return [1]
    demo_worker = profiles["demo"] / "server/index.mjs"
    with demo_worker.open("rb") as package:
        digest = file_digest(package, "sha256").hexdigest()
    (output / "synthetic-worker.sha256").write_text(f"{digest}  synthetic-worker.mjs\n", encoding="ascii")
    (output / "synthetic-worker.mjs").write_bytes(demo_worker.read_bytes())
    (output / "preview-sha256.txt").write_bytes((profiles["demo"] / "preview-sha256.txt").read_bytes())

    def execute(item):
        path, recipe = item
        case_env = {**env, "PREVIEW_ROOT": str(profiles["fixture"]),
                    "QA_ARTIFACT_DIR": str(workspace / "screenshots" / Path(path).stem)}
        args = []
        if recipe == "logos":
            case_env["LOGO_STAGE"] = str(ROOT / "docs/evidence/issue-109")
        elif recipe in {"demo", "restricted", "fallback"}:
            args.append(profiles[recipe] / "server/index.mjs")
            if recipe == "restricted":
                args.append(ROOT / "assets/venue-catalogue.json")
        else:
            assert recipe == "fixture", f"Unknown browser recipe: {recipe}"
        return run_case(["node", "--require", ROOT / "scripts/ci-browser-guard.cjs", path, *args],
                        env=case_env, logfile=output / (Path(path).stem + ".log"))

    with ThreadPoolExecutor(max_workers=2) as pool:
        return list(pool.map(execute, manifest["browser"].items()))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["inventory", "static", "test", "browser"])
    parser.add_argument("--manifest", type=Path, default=INVENTORY)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    files = tracked_files()
    if args.mode == "static":
        static_checks(files)
        return 0
    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    verify_inventory(files, manifest)
    if args.mode == "inventory":
        return 0
    if args.mode == "browser":
        if not args.output:
            parser.error("browser mode requires --output")
        results = browser_tests(manifest, args.output.resolve())
    else:
        results = offline_tests(manifest)
    print(f"Test commands: {len(results)}; failures: {sum(code != 0 for code in results)}")
    return int(not results or any(results))


if __name__ == "__main__":
    if not __debug__:
        sys.exit("CI checks require Python assertions")
    try:
        sys.exit(main())
    except (AssertionError, OSError, ValueError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
