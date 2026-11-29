# Data contracts

| Series | How to interpret | Missing or partial |
| --- | --- | --- |
| OHLCV | Active native instrument, venue, spot/perp, quote currency, volume unit, interval and observed time. Larger intervals combine contiguous 5m bars | Label current incomplete bucket and stale data |
| CVD | Signed executed aggressor quantity, normalized to venue-specific unit. Chronological cumulative OHLC; separate segments after a gap or source change. State interval and coverage | Recent REST sample is partial; never substitute volume or stitch incompatible segments |
| OI/funding | Perp venue/instrument, reported unit or rate, source observation time | Spot and unsupported contract conversions remain null |
| Market cap | Validated asset ID, USD cap and observed timestamp | Exclude from qualified rankings until confirmed; keep instrument search |
| 24h move | Venue-native recent ticker or aligned candle comparison explicitly marked approximate | Unknown window remains null |
| Signals | Versioned calibration, point-in-time evidence, approved holdout | No uncalibrated numeric probability |

Experimental potential weights to freeze before backtest: volume 25, CVD 25, OI 20, liquidity 20, issuance 10. Establish each feature's scale, missingness rule and observation window before scoring. This is an experimental score, not a probability.

Before accumulating or redistributing data, review provider terms for operator, geography, retention, derived redistribution and model processing. Public endpoint access alone does not establish rights.
