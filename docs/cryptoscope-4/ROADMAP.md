# Vertical slices

| Slice | Goal and requirement | Outside scope | Test and evidence | Dependency |
| --- | --- | --- | --- | --- |
| Price, candles, themes | Preserve OHLCV selection and add the [five themes](DESIGN_SYSTEM.md) | New exchange or prediction model | Adapter fixtures, theme persistence, responsive screenshots and page metrics | Verified candidate and read-only public sources |
| CVD | Keep signed executed-trade OHLC with segmented, synchronized ranges under [contracts](DATA_CONTRACTS.md) | Synthetic history or cross-venue combination | Trade ordering, deduplication, interval OHLC, restart/gap and 390 px chart evidence | Normalized adapter trades and same-source time axis |
| Catalogue | Five-venue search, checked identity, verified cap threshold and catalogue views from the [spec](MASTER_SPEC.md) | Ticker-only merges or unverified ranking | Collision tests, sources, cap boundary and missing data cases, desktop/mobile selection | Reviewed identity and market-cap source rights |
| Sphere | Preserve waves, verified artwork and an empty center before selection per [design](DESIGN_SYSTEM.md) | Trading state and market-data transport | Lazy load failure, reduced motion, screenshots, FPS and gzip budgets | Can proceed independently. Provider-backed logos require provenance |
| Indicators, OI and funding | Add each [contract](DATA_CONTRACTS.md) independently with timestamp and coverage | Cross-market unit blending | Source schema tests, missing/zero tests, eligible live spot checks | Verified data terms and units |
| AI | Validate calibrated signals before showing probabilities | Live trading, paid API, long experiment | Preregistered paired holdout and calibration report | Independent approval and validated data pipeline |
| News and on-chain | Add licensed feeds and source/freshness markers | Scraping against terms or paid backfill | Feed provenance, outage/freshness, mobile evidence | License and no-cost viability confirmed |
