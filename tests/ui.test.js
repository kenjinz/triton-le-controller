// Browser UI tests: load each tests/browser/*-selftest.html page listed below in headless Microsoft Edge and check
// every PASS/FAIL line it reports. Skipped when Edge is not installed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, normalize, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const EDGE = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find(existsSync);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

function serve() {
  const server = createServer(async (req, res) => {
    const path = normalize(join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
    if (!path.startsWith(ROOT)) { res.writeHead(403).end(); return; }
    try {
      const body = await readFile(path);
      res.writeHead(200, { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function dumpDom(url, profile) {
  return new Promise((resolve, reject) => execFile(EDGE,
    ['--headless', '--disable-gpu', '--virtual-time-budget=20000', `--user-data-dir=${profile}`, '--dump-dom', url],
    { timeout: 90_000, maxBuffer: 32 * 1024 * 1024 }, (err, stdout) => (err && !stdout ? reject(err) : resolve(stdout))));
}

const unescape = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

// Each page is the real app (or a panel of it) with a fake MIDI port; `min` guards against a page that stops early.
const PAGES = [
  { page: 'ui-selftest.html', min: 25 },
  { page: 'layers-selftest.html', min: 15 },
  { page: 'programs-selftest.html', min: 8 },
];

for (const { page, min } of PAGES) {
  test(`browser self-test ${page} (headless Edge, fake MIDI port)`, { skip: !EDGE && 'Microsoft Edge not installed', timeout: 120_000 }, async () => {
    const server = await serve();
    const profile = await mkdtemp(join(tmpdir(), 'tritonle-ui-'));
    try {
      const dom = await dumpDom(`http://127.0.0.1:${server.address().port}/tests/browser/${page}`, profile);
      const match = /<pre id="result">([\s\S]*?)<\/pre>/.exec(dom);
      assert.ok(match, `${page} produced no result`);
      const lines = unescape(match[1]).split('\n');
      const failures = lines.filter(l => l.startsWith('FAIL'));
      assert.deepEqual(failures, [], failures.join('\n'));
      assert.ok(lines.includes('RESULT: ALL PASSED'), lines.join('\n'));
      assert.ok(lines.filter(l => l.startsWith('PASS')).length >= min, `too few checks ran in ${page}`);
    } finally {
      server.close();
      await rm(profile, { recursive: true, force: true }).catch(() => {});
    }
  });
}
