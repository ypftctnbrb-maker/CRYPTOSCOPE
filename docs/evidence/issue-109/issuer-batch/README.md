# Issuer and chain registry logo evidence

Eight more verified marks bring the branch from 427 to 435 logos. The manifest records the exact source revision, asset identity, artwork hashes, and licence for each mark.

Aleo’s official Mainnet Design Pack includes the three polygons of its secondary icon, released under CC0. The source archive and its precise member are recorded. The derivative inlines the original color and normalizes the viewbox. Aleo’s documentation confirms that the native asset is handled by the built-in `credits.aleo` program.

Cosmos Chain Registry sources use CC BY 4.0. The asset records identify BERA, CYS, QIE, TAC, ZIG and XCN by their catalogue ID and native denomination or contract. Bitway’s documentation confirms the native BTW asset and the registry provides its `ubtw` denomination. The issuer and registry confirm ZIG’s current `azig` denomination and the ERC-20 linkage. Preserve attribution and the source notice when redistributing this artwork.

The catalogue uses the original shapes and colors. The sphere retains the existing treatment. Bitway, TAC and ZIG use the source vector shapes with the backing layer removed. BERA, XCN, and QIE use licensed PNGs in the catalogue and separate monochrome traces in the sphere. KiiChain’s available trace loses the original strokes. The available Allora artwork has inadequate contrast on the frozen catalogue surface. Both retain their ticker pending a suitable, permitted source.

```sh
python3 scripts/stage-logo-coverage.py --out docs/evidence/issue-109 --verify-integrated
python3 tests/behavior-stage-logo-coverage.py
node tests/behavior-asset-catalogue.mjs
node tests/browser-asset-catalogue.cjs
```
