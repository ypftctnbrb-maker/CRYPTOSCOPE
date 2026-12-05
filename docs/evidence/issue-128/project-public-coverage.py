"""Project a candidate public allowlist from the pinned offline observations."""
import argparse
import csv
import gzip
import json
from pathlib import Path

VENUES = frozenset({"bybit", "okx", "bitfinex", "hyperliquid", "mexc"})
parser = argparse.ArgumentParser()
parser.add_argument("--allow", nargs="*", choices=sorted(VENUES), default=[])
args = parser.parse_args()
allowed = set(args.allow)
with gzip.open(Path(__file__).with_name("routes.tsv.gz"), "rt") as source:
    observations = list(csv.DictReader(source, delimiter="\t"))

eligible = [row for row in observations if row["browser_eligible"] == "PASS"]
baseline = {(row["asset"], row["minutes"]) for row in eligible}
assert len(baseline) == 8946
assert {row["venue"] for row in eligible} == VENUES
projected = {(row["asset"], row["minutes"]) for row in eligible if row["venue"] in allowed}
primary = {(row["asset"], row["minutes"]) for row in eligible
           if row["venue"] in allowed and row["role"] == "preferred"}
result = {
    "allowlist": sorted(allowed),
    "baseline": len(baseline),
    "covered": len(projected),
    "retainedThroughReserve": len(projected - primary),
    "lostAssets": sorted({asset for asset, _ in baseline} - {asset for asset, _ in projected}),
    "lostAssetTimeframes": len(baseline - projected),
}
print(json.dumps(result, indent=2))
