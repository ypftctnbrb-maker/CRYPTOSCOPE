# CRYPTOSCOPE checks

For executed trade CVD, generate unique venue/instrument/trade IDs, positive decimal prices and signed amounts. Distinct-time permutations and exact duplicates must preserve the aggregate. An injected conflicting duplicate or missing span must fail the contract. Keep repeated small quantities in the generated domain so the Decimal oracle can distinguish floating-point residue from an exact zero.

- [generating.md](https://github.com/trailofbits/skills/blob/149d7b21f4067765b82e67029730b42d228ef4b4/plugins/property-based-testing/skills/property-based-testing/references/generating.md)
- [refactoring.md](https://github.com/trailofbits/skills/blob/149d7b21f4067765b82e67029730b42d228ef4b4/plugins/property-based-testing/skills/property-based-testing/references/refactoring.md)
- [interpreting-failures.md](https://github.com/trailofbits/skills/blob/149d7b21f4067765b82e67029730b42d228ef4b4/plugins/property-based-testing/skills/property-based-testing/references/interpreting-failures.md)
- [libraries.md](https://github.com/trailofbits/skills/blob/149d7b21f4067765b82e67029730b42d228ef4b4/plugins/property-based-testing/skills/property-based-testing/references/libraries.md)
- [reviewing.md](https://github.com/trailofbits/skills/blob/149d7b21f4067765b82e67029730b42d228ef4b4/plugins/property-based-testing/skills/property-based-testing/references/reviewing.md)
