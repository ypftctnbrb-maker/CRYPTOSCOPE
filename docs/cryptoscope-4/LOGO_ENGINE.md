# Logo sources and coverage

The sphere currently resolves eight canonical native assets. BTC, ETH and SOL
use the existing local geometry. XRP, Aptos, DigiByte, Cosmos and Hive use
CoinPaprika PNG URLs for the explicit market entries in `assets/logo-resolver.mjs`.
Successful image requests are cached in memory (48 entries); failures can be
retried. The larger ticker index is for catalogue navigation and search.
It is insufficient evidence to pick an image for a specific market.

Repository metadata reports CC0-1.0 for spothq/cryptocurrency-icons, GPL-3.0
for Cryptofonts/cryptoicons and MIT for Trust Wallet Assets. These labels do
not establish trademark rights for individual logos. The first two are
ticker-oriented collections and cannot disambiguate token identity alone.
Trust Wallet's network/address paths are suitable for further matching
once verified contracts are present. CoinGecko's public list with platforms
returned 21,137 records during review. It supplies candidate IDs and contract
addresses, with logo data requiring a separate metadata lookup. Its asset
files were not imported. Official project identity and media terms should be
checked individually before bundling a new emblem.

The terminal catalogue has no trusted network/contract mapping for the bulk
of its tokens yet. Such entries show a neutral mark and status. Remote input
is an allowlisted PNG URL with a validated identifier. Only the three existing,
reviewed local SVGs are loaded as image resources. No external SVG is accepted
or injected into the document.
