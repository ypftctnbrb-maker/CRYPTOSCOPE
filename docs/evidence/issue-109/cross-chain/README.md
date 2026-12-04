# Cross-chain catalogue logos

Thirteen verified assets extend the catalogue from 414 to 427 logos. The catalogue still contains 1,000 canonical assets.

The Cosmos Chain Registry identifies Babylon, Kava, Nillion, Realio, and Shentu by exact catalogue ID, ticker, chain, and native denomination. The original registry artwork and its CC BY 4.0 notice are pinned in the manifest. Babylon retains its two original paths, with inline colors and a scaled viewbox. Shentu uses its original shield geometry. Nillion uses its original glyph with the square backdrop removed.

The MetaMask contract metadata identifies the other eight assets by chain, contract, ticker, and asset name. The RIF entry uses the shorter source name “RIF” and matches the Rootstock contract and ticker. Each raster entry preserves its source artwork in a local, validated PNG and uses a separate SVG trace of the mark for the existing sphere. The manifest includes the original byte hash, exact file references, source licence, and trace parameters.

A browser contact sheet was used to reject visually ambiguous traces. Cash Cat, Pepper, Purr, and Lava retain the ticker because the available trace loses identifying features. Soil retains the ticker because its source combines the symbol and backdrop into one path. Orca and Eesee remain outside this batch while the exact redistribution or presentation terms are reviewed.

The integration starts from the preserved first batch and checks the previous registry batches, exact identities, local hashes, and safe decoding. The full browser regression selects the 13 new entries alongside earlier batches at 390 pixels. The catalogue data, animation, and renderer are unchanged.

```sh
python3 scripts/stage-logo-coverage.py --out docs/evidence/issue-109 --verify-integrated
python3 tests/behavior-stage-logo-coverage.py
node tests/behavior-asset-catalogue.mjs
node tests/browser-asset-catalogue.cjs
```
