from pathlib import Path
import sys

requirements = {
    'AGENTS.md': ('market-data-normalization/SKILL.md', 'cryptoscope-handoff/SKILL.md', 'financial-data-validation/SKILL.md'),
    '.agents/skills/market-data-normalization/SKILL.md': ('[asOf-W, asOf)', 'source, market type, native instrument, and event ID', 'closed bars', 'Bybit', 'Hyperliquid', 'all eight'),
    '.agents/skills/cryptoscope-debugging/SKILL.md': ('Retry-After', '403', '451', 'CORS', 'single-flight'),
    '.agents/skills/cryptoscope-handoff/SKILL.md': ('.js', '.mjs', '.cjs', '.html', 'gh run view', 'checkout SHA', 'tree SHA'),
    '.agents/skills/cryptoscope-browser-checks/SKILL.md': ('frozen', 'approved reference SHA'),
    '.agents/skills/financial-data-validation/SKILL.md': ('CoinGecko', 'free public API'),
}
missing = []
for filename, phrases in requirements.items():
    content = Path(filename).read_text()
    missing.extend(f'{filename}: {phrase}' for phrase in phrases if phrase not in content)
print('\n'.join(missing) if missing else f'All {len(requirements)} skill and routing files pass the owner contract checks.')
sys.exit(bool(missing))
