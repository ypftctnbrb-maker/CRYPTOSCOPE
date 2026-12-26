# Current marks with verified native or contract identities

Nine verified entries extend the catalogue from 435 to 444 logos. The manifests and licenses tie each displayed file to its current asset, exact upstream revision, and original byte hash.

- Cosmos Chain Registry identifies TX, MANTRA, and LAVA by canonical ID and native denomination. The current source vectors for TX and MANTRA preserve both marks after removing their backing shapes. The LAVA derivative maps six levels of the original colored facets to local alpha values. The catalogue retains the original colors.
- Smol identifies ADX, AVNT, TRUST, and WOO by contract, network, and ticker. AVNT removes the two independent backing shapes. WOO removes the orange backdrop while retaining the two clipped face shapes and their differing intensity. TRUST extracts the original dark bands from the exact artwork and leaves the square backing in the catalogue image.
- Token Icons provides both CETUS variants. The source and the issuer's Sui address have an equivalent account value with different leading-zero padding, and their module and coin type match exactly.
- Aleph Cloud's MIT-licensed official documentation supplies the four paths of the current Aleph symbol. The catalogue and sphere use the extracted symbol. The issuer confirms the exact Ethereum token contract.

The hash verifier reads and validates every local entry in the batch. The browser coverage test selects every new logo at 390 pixels and checks both application image paths.

```sh
python3 scripts/stage-logo-coverage.py --out docs/evidence/issue-109 --verify-integrated
python3 tests/behavior-stage-logo-coverage.py
node tests/behavior-asset-catalogue.mjs
node tests/browser-asset-catalogue.cjs
```
