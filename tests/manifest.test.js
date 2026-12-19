const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { extractTranscriptFromPage } = require('../page-extractor.js');

const ROOT = path.resolve(__dirname, '..');

test('manifest.json is valid Manifest V3 with required fields and existing assets', () => {
  const manifestPath = path.join(ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.name);
  assert.ok(manifest.version);
  assert.ok(Array.isArray(manifest.permissions));
  for (const perm of ['activeTab', 'scripting', 'clipboardWrite', 'storage']) {
    assert.ok(manifest.permissions.includes(perm), `Missing permission: ${perm}`);
  }

  assert.ok(manifest.action?.default_popup);
  assert.equal(
    fs.existsSync(path.join(ROOT, manifest.action.default_popup)),
    true,
    'default_popup file should exist'
  );

  for (const iconGroup of [manifest.icons, manifest.action.default_icon]) {
    for (const [size, relPath] of Object.entries(iconGroup)) {
      const fullPath = path.join(ROOT, relPath);
      assert.equal(fs.existsSync(fullPath), true, `Missing ${size}px icon at ${relPath}`);
      assert.ok(fs.statSync(fullPath).size > 0, `Empty ${size}px icon at ${relPath}`);
    }
  }
});

test('popup.html references existing local stylesheets and scripts in load order', () => {
  const html = fs.readFileSync(path.join(ROOT, 'popup.html'), 'utf8');

  const hrefs = [...html.matchAll(/<link[^>]+href="([^"]+)"/g)].map((m) => m[1]);
  const srcs = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);

  assert.ok(hrefs.includes('popup.css'));
  assert.deepEqual(srcs, ['transcript-utils.js', 'page-extractor.js', 'popup.js']);

  for (const asset of [...hrefs, ...srcs]) {
    assert.equal(fs.existsSync(path.join(ROOT, asset)), true, `Missing asset: ${asset}`);
  }
});

test('extractTranscriptFromPage serializes cleanly for chrome.scripting.executeScript', () => {
  const serialized = extractTranscriptFromPage.toString();
  const rehydrated = new Function(`return (${serialized});`)();
  assert.equal(typeof rehydrated, 'function');
  assert.equal(rehydrated.constructor.name, 'AsyncFunction');
});
