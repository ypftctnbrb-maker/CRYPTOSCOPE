---
name: financial-data-validation
description: Check identity, currency, freshness, completeness and provenance of CRYPTOSCOPE financial data.
---

# Financial Data Validation

1. Record source timestamp and reception timestamp separately. Test stale data, disconnects and simultaneous updates during instrument changes.
2. Treat absent prices and capitalization as missing. Verify measured zero where it is valid for the field.
3. Require an explicit FX basis for non-USD inputs. Preserve native units and distinguish cached snapshots from live observations.
4. Verify a sample against the public source response and include coverage, observed time and exit status in review.

For CoinGecko, use the existing free public API route within the approved usage, attribution, quota and audience. Verify the provider asset ID, quote currency, observation time and actual response. Record missing rights or coverage and stop if the route requires a credential or a paid plan. The source's license for skill code is independent of its market-data terms.
