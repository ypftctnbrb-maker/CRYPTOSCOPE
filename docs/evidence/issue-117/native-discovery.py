"""Probe project skill discovery in a fresh app-server over stdio."""
import argparse
import json
import os
from pathlib import Path
import resource
import selectors
import subprocess
import tempfile
import time

parser = argparse.ArgumentParser()
parser.add_argument("root", type=Path)
parser.add_argument("probe", type=Path)
parser.add_argument("--cli", default="codex")
parser.add_argument("--skill")
args = parser.parse_args()
root, probe = args.root.resolve(), args.probe.resolve()
probe.mkdir(parents=True, exist_ok=True)
expected = {file.parent.name for file in (root / ".agents/skills").glob("*/SKILL.md")}
if args.skill and args.skill not in expected:
    parser.error("--skill must match a checked-in project skill")

argv = [args.cli, "app-server", "--listen", "stdio://", "-c", f'sqlite_home="{probe}/sqlite"',
        "-c", f'log_dir="{probe}/logs"']
if args.skill:
    # The reserved loopback port has no server. This checks dispatch, and
    # makes inference unavailable without using account credentials.
    argv += ["-c", 'model_provider="offline-skill-probe"', "-c",
             'model_providers.offline-skill-probe={name="offline probe",base_url="http://127.0.0.1:1/v1",'
             'wire_api="responses",request_max_retries=0,stream_max_retries=0}']

started = time.perf_counter()
with tempfile.TemporaryFile() as stderr, subprocess.Popen(
        argv, cwd=root, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=stderr, bufsize=0) as process:
    buffer = b""
    with selectors.DefaultSelector() as readable:
        readable.register(process.stdout, selectors.EVENT_READ)

        def send(payload):
            process.stdin.write(json.dumps(payload).encode() + b"\n")

        def receive(match, timeout=10):
            global buffer
            deadline = time.monotonic() + timeout
            while time.monotonic() < deadline:
                while b"\n" in buffer:
                    line, buffer = buffer.split(b"\n", 1)
                    message = json.loads(line)
                    if match(message):
                        return message
                if not readable.select(max(0, deadline - time.monotonic())):
                    break
                block = os.read(process.stdout.fileno(), 65536)
                if not block:
                    break
                buffer += block
            return {}

        def request(request_id, method, params):
            try:
                send({"id": request_id, "method": method, "params": params})
            except BrokenPipeError:
                return {}
            return receive(lambda message: message.get("id") == request_id)

        try:
            init = request(1, "initialize", {"clientInfo": {"name": "cryptoscope-skill-check", "version": "1.1.0"}})
            discovery = {}
            thread = {}
            turn = {}
            completion = {}
            if "result" in init:
                send({"method": "initialized"})
                discovery = request(2, "skills/list", {"cwds": [str(root)], "forceReload": True})
            enabled = {}
            for entry in discovery.get("result", {}).get("data", []):
                for skill in entry.get("skills", []):
                    path = Path(skill.get("path", ""))
                    if skill.get("enabled") and path.is_relative_to(root / ".agents/skills"):
                        enabled[skill["name"]] = path
            if args.skill in enabled:
                thread = request(3, "thread/start", {"cwd": str(root), "ephemeral": True})
                if "result" in thread:
                    thread_id = thread["result"]["thread"]["id"]
                    turn = request(4, "turn/start", {"threadId": thread_id, "input": [
                        {"type": "skill", "name": args.skill, "path": str(enabled[args.skill])},
                        {"type": "text", "text": "Offline explicit skill dispatch check."},
                    ]})
                    if "result" in turn:
                        completion = receive(lambda message: message.get("method") == "turn/completed", timeout=5)
        finally:
            process.stdin.close()
            try:
                process.wait(timeout=4)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
    stderr.seek(0)
    errors = [line for line in stderr.read().decode(errors="replace").splitlines()
              if "Read-only file system" in line]

match = set(enabled) == expected and "result" in discovery and process.returncode == 0
usage = resource.getrusage(resource.RUSAGE_CHILDREN)
output = {"processExitCode": process.returncode, "initialized": "result" in init,
          "discoveryResponse": "result" in discovery, "expectedProjectSkills": len(expected),
          "discoveredProjectSkills": sorted(enabled), "matchesProjectInventory": match,
          "selectedSkill": args.skill, "threadAccepted": "result" in thread, "turnAccepted": "result" in turn,
          "turnStatus": completion.get("params", {}).get("turn", {}).get("status"),
          "environmentErrors": errors, "wallMs": round((time.perf_counter() - started) * 1000),
          "childCpuMs": round((usage.ru_utime + usage.ru_stime) * 1000), "childMaxRssKiB": usage.ru_maxrss}
print(json.dumps(output))
raise SystemExit(0 if match and (not args.skill or output["turnAccepted"]) else 1)
