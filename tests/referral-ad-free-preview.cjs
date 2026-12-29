'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const advertising = /bingx|referral|A7WGNX|googletagmanager|google-analytics|\bgtag\s*\(|\bfbq\s*\(/i;

test('4.0 dashboard source has no advertising, referral slots or tracking integrations', () => {
  assert.doesNotMatch(fs.readFileSync('instruments.html', 'utf8'), advertising);
});

test('dashboard PREVIEW artifact excludes legacy entry points, advertising and tracking', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cryptoscope-adfree-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const output = path.join(root, 'preview');
  // Exercise the same committed-source packaging command used for the preview.
  const result = spawnSync('bash', ['scripts/prepare-preview.sh', output, 'HEAD', '--dashboard'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  for (const file of ['about.html', 'methodology.html', 'disclaimer.html', 'where-to-trade.html', 'reports',
    'assets/app.js', 'assets/config.js', 'assets/information.css', 'assets/styles.css',
    'assets/referrals.js', 'assets/referrals.css', 'assets/referral-market.js']) {
    assert.equal(fs.existsSync(path.join(output, file)), false, file + ' must not enter the preview');
  }
  for (const file of fs.readdirSync(output, { recursive: true })) {
    if (!/\.(?:html|js|mjs|css)$/.test(file)) continue;
    assert.doesNotMatch(fs.readFileSync(path.join(output, file), 'utf8'), advertising, file);
  }
  const html = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
  assert.match(html, /data-default-market/);
  const sha = require('node:child_process').execFileSync('git', ['rev-parse', 'HEAD'], {encoding:'utf8'}).trim();
  assert.equal(fs.readFileSync(path.join(output, 'preview-sha.txt'), 'utf8').trim(), sha);
  assert.ok(html.includes('CRYPTOSCOPE PREVIEW · Тестовая сборка · ' + sha.slice(0,12)));
  assert.match(html, /id="instrument-sphere"/);
  assert.match(html, /id="instrument-chart"/);
  assert.match(html, /id="instrument-cvd-value"/);
});

test('owner Worker reproducibly packages one revision including its manifest', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cryptoscope-revision-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const { execFileSync } = require('node:child_process');
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], {encoding:'utf8'}).trim();
  function build(name, ref) {
    const dir = path.join(root, name);
    execFileSync('bash', ['scripts/prepare-preview.sh', dir, ref, '--dashboard', '--owner-cvd', '--worker']);
    return path.join(dir, 'index.mjs');
  }
  const first = build('first', 'HEAD');
  const second = build('second', sha);
  assert.ok(fs.readFileSync(first).equals(fs.readFileSync(second)), 'Worker bytes differ');
  const { default: worker } = await import(require('node:url').pathToFileURL(first).href);
  async function get(name) {
    const response = await worker.fetch(new Request('https://example.test/' + name));
    assert.equal(response.status, 200, name);
    return response.text();
  }
  assert.equal((await get('preview-sha.txt')).trim(), sha);
  const manifest = await get('preview-sha256.txt');
  for (const name of ['index.html', 'instruments.html', 'assets/instruments.mjs', 'assets/coin-profiles.mjs']) {
    const body = await get(name);
    if (name.endsWith('.html')) assert.ok(body.includes('Реальные сделки · ' + sha.slice(0,12)));
    else assert.equal(body, execFileSync('git', ['show', sha + ':' + name], {encoding:'utf8'}));
    const hash = require('node:crypto').createHash('sha256').update(body).digest('hex');
    assert.ok(manifest.split('\n').includes(hash + '  ./' + name), name);
  }
});
