#!/usr/bin/env bash
set -euo pipefail

# Build from the approved candidate, even when the checkout has local edits.
base=${2:-HEAD}
dashboard=${3:-}
profile=${4:-}
if [[ -n "$dashboard" && "$dashboard" != "--dashboard" ]]; then exit 2; fi
if [[ -n "$profile" && ( ( "$profile" != "--demo" && "$profile" != "--owner-cvd" ) || "$dashboard" != "--dashboard" ) ]]; then exit 2; fi
destination=${1:?Usage: bash scripts/prepare-preview.sh /path/to/new-directory [ref --dashboard [--owner-cvd or --demo] [--worker]]}
repo=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
base=$(git -C "$repo" rev-parse --verify --end-of-options "$base^{commit}")
worker=${5:-}
if [[ -n "$worker" && ( "$worker" != "--worker" || "$dashboard" != "--dashboard" || -z "$profile" ) ]]; then exit 2; fi
if (( $# > 5 )); then exit 2; fi
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
mkdir "$scratch/source" "$scratch/public"
git -C "$repo" archive "$base" | tar -x -C "$scratch/source"
(cd "$scratch/source" && node scripts/prepare-public.cjs "$scratch/public")
if [[ "$profile" = "--owner-cvd" && -f "$scratch/source/docs/evidence/issue-128/owner-market-seed.json.gz" ]]; then
  cp -- "$scratch/source/docs/evidence/issue-128/owner-market-seed.json.gz" "$scratch/public/assets/owner-market-seed.json.gz"
fi
if [[ "$profile" = "--demo" ]]; then
  cp -- "$scratch/source/assets/preview-demo.mjs" "$scratch/public/assets/preview-demo.mjs"
fi
node - "$scratch/public" "$base" "$dashboard" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const [root, sha, mode] = process.argv.slice(2);
if (mode === '--dashboard') {
  const catalogue = fs.readFileSync(path.join(root, 'instruments.html'), 'utf8');
  fs.writeFileSync(path.join(root, 'index.html'), catalogue.replace('<body>', '<body data-default-market>'));
  for (const name of ['about.html', 'methodology.html', 'disclaimer.html', 'where-to-trade.html', 'reports',
    'assets/app.js', 'assets/config.js', 'assets/information.css', 'assets/referrals.js',
    'assets/referrals.css', 'assets/referral-market.js', 'assets/styles.css']) {
    fs.rmSync(path.join(root, name), { recursive: true, force: true });
  }
}
for (const file of fs.readdirSync(root, { recursive: true })) {
  if (!file.endsWith('.html')) continue;
  const target = path.join(root, file);
  const html = fs.readFileSync(target, 'utf8');
  const marker = /<body(?:\s[^>]*)?>/i;
  if (!marker.test(html)) throw Error('Missing body in ' + file);
  const banner = '<aside aria-label="Тестовая сборка" style="padding:8px 16px;background:#31253e;color:#f3eaf7;text-align:center">CRYPTOSCOPE PREVIEW · Тестовая сборка · ' +
    sha.slice(0, 12) + '</aside>';
  fs.writeFileSync(target, html.replace(marker, '$&\n' + banner));
}
fs.writeFileSync(path.join(root, 'preview-sha.txt'), sha + '\n');
NODE
(cd "$scratch/public" && find . -type f ! -name preview-sha256.txt -print0 |
  LC_ALL=C sort -z | xargs -0 sha256sum > preview-sha256.txt)
# Use the runtime and assets from the same commit, even in a dirty checkout.
if [[ "$worker" = "--worker" ]]; then
  node "$scratch/source/scripts/prepare-preview-worker.mjs" "$scratch/public" "$scratch/index.mjs" "$profile"
  mkdir -- "$destination"
  cp -- "$scratch/index.mjs" "$destination/index.mjs"
  exit 0
fi
mkdir -- "$destination"
cp -a "$scratch/public/." "$destination/"
