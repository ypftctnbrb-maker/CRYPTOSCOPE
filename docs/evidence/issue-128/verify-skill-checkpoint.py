"""Compare unattended controls with skill-guided offline fixture checks."""
import json
from pathlib import Path
from decimal import Decimal
import resource
import subprocess
import time

script = Path(__file__).with_name("skill-checkpoint-fixtures.mjs")
rows = [["buy-large", "10000000000000000", "Buy"], ["buy-small", "1", "Buy"],
        ["sell-large", "10000000000000000", "Sell"]]
oracle = sum(Decimal(quantity) * (1 if side == "Buy" else -1) for _, quantity, side in rows)
runs = []
for topic in ("recovery", "decimal", "replay"):
    for mode in ("control", "guided"):
        started = time.perf_counter()
        before = resource.getrusage(resource.RUSAGE_CHILDREN)
        result = subprocess.run(["node", str(script), mode, topic], text=True, check=True,
                                capture_output=True, input=json.dumps(rows))
        after = resource.getrusage(resource.RUSAGE_CHILDREN)
        output = json.loads(result.stdout)
        output["exitCode"] = result.returncode
        output["wallMs"] = round((time.perf_counter() - started) * 1000)
        output["childCpuMs"] = round((after.ru_utime + after.ru_stime - before.ru_utime - before.ru_stime) * 1000)
        if topic == "recovery":
            correct = output["suppressedAttempts"] and output["otherHealthy"] and output["recovered"]
        elif topic == "decimal":
            correct = output["value"] == oracle
            output["oracle"] = str(oracle)
        else:
            correct = output["current"] == "ETHUSDT" and output["uniqueTrades"] == 1 and output["attestedIntervals"] == 0
        output["correct"] = bool(correct)
        assert output["correct"] == (mode == "guided"), output
        runs.append(output)

print(json.dumps(runs, indent=2))
