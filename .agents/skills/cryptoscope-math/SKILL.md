---
name: cryptoscope-math
description: Validate CRYPTOSCOPE financial formulas and numerical precision using decimal arithmetic and independent oracles.
---

# CRYPTOSCOPE Math

1. Document units, price currency, evaluated interval, event time and rounding for every formula before writing a test.
2. Keep monetary values as decimal strings through boundaries. Round display values independently of computation.
3. Cross-check exact formulas with Python Decimal or SymPy on small offline fixtures and report tolerance where approximation is required.
4. Lock down zero, missing, sign changes, fractional inputs and values near the comparison boundary.
