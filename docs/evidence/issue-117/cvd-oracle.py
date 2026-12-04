"""Independent exact signed sum for synthetic CVD fixtures on stdin."""
from decimal import Decimal, getcontext
import json
import sys

getcontext().prec = 60
cases = json.load(sys.stdin)
answers = []
for trades in cases:
    by_id = {}
    conflict = False
    for trade in trades:
        direction = Decimal(1) if trade["side"] == "Buy" else Decimal(-1)
        signed = direction * Decimal(trade["quantity"]) * Decimal(trade["price"])
        record = (trade["time"], signed)
        previous = by_id.get(trade["id"], record)
        conflict |= previous != record
        by_id[trade["id"]] = record
    result = None if conflict or not by_id else str(sum((entry[1] for entry in by_id.values()), Decimal(0)))
    answers.append(result)
json.dump(answers, sys.stdout)
