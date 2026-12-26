"""Project spot/perpetual metric status from the pinned observations without network access."""
import csv
import gzip
import sys
from pathlib import Path

folder = Path(__file__).resolve().parent
metrics = {
    "cvd_spot": ("cvd", "spot"), "cvd_perp": ("cvd", "perp"),
    "oi": ("oi", "perp"), "funding": ("funding", "perp"),
}
fields = ("asset", "market_type", "metric", "status", "reason", "venue", "symbol",
          "observed_at", "source_timestamp", "latest_http", "latest_latency_ms")
with gzip.open(folder / "asset-metrics.tsv.gz", "rt") as source:
    assets = {row["asset"] for row in csv.DictReader(source, delimiter="\t")}
assert len(assets) == 994

observations = {}
with gzip.open(folder / "asset-observations.tsv.gz", "rt") as source:
    for row in csv.DictReader(source, delimiter="\t"):
        if row["metric"] not in metrics:
            continue
        metric, market = metrics[row["metric"]]
        assert row["market_type"] in {"", market}, row
        key = (row["asset"], market, metric)
        assert key not in observations and row["asset"] in assets, key
        observations[key] = {**row, "metric": metric, "market_type": market}

for asset in assets:
    for metric in ("oi", "funding"):
        observations[asset, "spot", metric] = {
            "asset": asset, "market_type": "spot", "metric": metric,
            "status": "NOT_APPLICABLE", "reason": "metric describes perpetual contracts",
        }
assert len(observations) == len(assets) * 2 * 3

writer = csv.DictWriter(sys.stdout, fields, delimiter="\t", extrasaction="ignore", lineterminator="\n")
writer.writeheader()
for key in sorted(observations):
    writer.writerow(observations[key])
