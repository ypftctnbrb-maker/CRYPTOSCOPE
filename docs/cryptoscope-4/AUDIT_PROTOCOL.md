# Audit protocol

Provide base and head SHA, full diff link, `git diff --stat`, commands and exit codes, and accessible evidence. Distinguish ПРОЧИТАНО, ЗАПУЩЕНО and НЕ ПРОВЕРЕНО. Separate fixtures, live observations, browser emulation and physical devices. Include licenses or official terms before enabling persistent sources. Escalate only with the broken requirement, free alternatives assessed, cost and expected benefit.

## Initial slice, 2026-11-28 UTC

Base #103 `3e6a161e8b21e16597a73a2a6418e33b2315d82e`, tested app `0331fa18fb540e6fa7f668296775160e358ea18d`.

- RED static theme-control assertion against `instruments.html` exited 1. GREEN `node tests/smoke.cjs` and `node --test --test-isolation=none tests/behavior-* tests/project-information.cjs tests/referral-*.cjs` exited 0 (98/98).
- `bash scripts/prepare-preview.sh /workspace/i104-dist 0331fa18fb540e6fa7f668296775160e358ea18d --dashboard` and `PREVIEW_ROOT=/workspace/i104-dist EVIDENCE=/workspace/i104-evidence NODE_PATH=/workspace/i66-probe/tools/browser-api-probe/node_modules node tests/browser-asset-catalogue.cjs` exited 0. The browser used local REST/WS fixtures. Screenshots: [320](green-320.jpg), [390](green-390.jpg), [430](green-430.jpg), [1920](green-1920.jpg).
- `find "$d/assets" -type f \( -name '*.js' -o -name '*.mjs' \) -exec gzip -cn {} + | wc -c` returned 80,476 bytes prior and 81,533 current. `gzip -cn "$d/assets/market-sphere.mjs" | wc -c` returned 2,274 and 2,345 respectively. Full packaged JS includes the lazy sphere and chart library.
- Chromium lab measurements (width / LCP ms / CLS / rAF FPS over 1.2s): 320 / 236 / .004 / 60.0; 390 / 496 / .076 / 60.0; 430 / 392 / .088 / 60.0; 1920 / 540 / .098 / 60.0. Headless viewport widths are not physical-device performance. CLS near the desktop threshold warrants repeat measurement at integration.
- Not verified: quote-processing p95, INP, separate live-network latency, physical Safari, data licenses for new feeds or original-GIF visual match. No new provider enabled. No public artifact was published in this slice.
