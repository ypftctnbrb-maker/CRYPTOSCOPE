import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const [bundle, expected] = process.argv.slice(2);
if (!bundle || !/^[a-f0-9]{40}$/.test(expected)) throw Error('Usage: node verify-worker.mjs <bundle.mjs> <sha>');
const { default: worker } = await import(pathToFileURL(bundle).href);
const request = path => worker.fetch(new Request('https://preview.local.test/' + path));
const actual = (await (await request('preview-sha.txt')).text()).trim();
assert.equal(actual, expected);
const lines = (await (await request('preview-sha256.txt')).text()).trim().split('\n');
for (const line of lines) {
  const entry = line.match(/^([a-f0-9]{64})  \.\/(.+)$/);
  assert.ok(entry, line);
  const [, expectedDigest, path] = entry;
  const response = await request(path);
  assert.equal(response.status, 200, path);
  const actualDigest = createHash('sha256').update(await response.bytes()).digest('hex');
  assert.equal(actualDigest, expectedDigest, path);
}
console.log(JSON.stringify({ exactSha: actual, objects: lines.length + 1, mismatches: 0 }));
