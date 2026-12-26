"""Causal synthetic data checks. Use provisioned Polars and Statsmodels Python paths."""
import json
import sys

mode = sys.argv[1] if len(sys.argv) > 1 else ""
if mode == "availability":
    import polars as pl
    from sympy import Rational, simplify
    rows = [
        {"event": 10, "available": 12, "venue": "A", "market": "BTCUSD", "value": 20.0},
        {"event": 20, "available": 22, "venue": "A", "market": "BTCUSD", "value": 35.0},
        {"event": 20, "available": 65, "venue": "A", "market": "BTCUSD", "value": 350.0},
        {"event": 30, "available": 35, "venue": "A", "market": "BTCUSD", "value": None},
        {"event": 20, "available": 21, "venue": "B", "market": "BTCUSD", "value": 10.0},
        {"event": 29, "available": 29, "venue": "A", "market": "ETHUSD", "value": 9.0},
    ]
    frame = pl.DataFrame(rows)

    def causal(table, cutoff):
        scoped = table.filter((pl.col("venue") == "A") & (pl.col("market") == "BTCUSD") &
                              (pl.col("event") <= cutoff) & (pl.col("available") <= cutoff))
        return scoped.sort(["event", "available"]).unique("event", keep="last").sort("event").to_dicts()

    def reference(values, cutoff):
        result = {}
        for row in sorted(values, key=lambda item: item["available"]):
            if row["venue"] == "A" and row["market"] == "BTCUSD" and max(row["event"], row["available"]) <= cutoff:
                result[row["event"]] = row
        return [result[event] for event in sorted(result)]

    for cutoff in [5, 21, 25, 40, 70]:
        assert causal(frame, cutoff) == reference(rows, cutoff)
    assert [row["value"] for row in causal(frame, 40)] == [20.0, 35.0, None]
    assert [row["value"] for row in causal(frame, 70)] == [20.0, 350.0, None]
    # This incorrect event-only window is a falsifiable negative control.
    lookahead = frame.filter((pl.col("event") <= 40) & (pl.col("venue") == "A") & (pl.col("market") == "BTCUSD"))
    assert lookahead.filter(pl.col("available") > 40).height == 1

    size, multiplier, price = Rational(17, 5), Rational(23, 100), Rational(135, 10)
    assert simplify(size * multiplier / price - size / (price / multiplier)) == 0
    print(json.dumps({"case": mode, "polars": pl.__version__, "cutoffs": 5, "lateRevisionRejected": True,
                      "nullPreserved": True, "sympyExact": str(size * multiplier / price), "apiCalls": 0}))
elif mode == "regression":
    import numpy as np
    import statsmodels.api as sm

    n = 84
    cut = 56
    horizon = 3
    rng = np.random.default_rng(1172026)
    event = np.arange(n)
    oi = 100 + rng.normal(0, 2, n).cumsum()
    funding = rng.normal(0, .002, n)
    outcome = 0.8 + .01 * oi - 4 * funding + rng.normal(0, .08, n)
    design = sm.add_constant(np.column_stack((oi, funding)))
    allowed = event + horizon < cut
    test = event >= cut
    assert sum(allowed) == 53
    assert allowed.sum() + test.sum() < n
    fitted = sm.OLS(outcome[allowed], design[allowed], missing="raise").fit()
    oracle, _, _, _ = np.linalg.lstsq(design[allowed], outcome[allowed], rcond=None)
    np.testing.assert_allclose(fitted.params, oracle, rtol=1e-9, atol=1e-10)
    new_outcome = outcome.copy()
    new_outcome[test] += 1000
    untouched = sm.OLS(new_outcome[allowed], design[allowed], missing="raise").fit()
    np.testing.assert_array_equal(untouched.params, fitted.params)
    predicted = fitted.predict(design[test])
    assert np.isfinite(predicted).all()
    np.testing.assert_allclose(predicted, design[test] @ oracle, rtol=1e-9, atol=1e-10)
    model_mae = float(np.abs(outcome[test] - predicted).mean())
    baseline_mae = float(np.abs(outcome[test] - outcome[allowed].mean()).mean())
    assert np.isfinite([model_mae, baseline_mae]).all()
    print(json.dumps({"case": mode, "statsmodels": sm.__version__, "numpy": np.__version__,
                      "training": int(allowed.sum()), "purged": int(n - allowed.sum() - test.sum()),
                      "heldOut": int(test.sum()), "futureMutationInvariant": True,
                      "fixtureMae": model_mae, "constantBaselineMae": baseline_mae, "apiCalls": 0}))
else:
    raise SystemExit("Pass availability or regression")
