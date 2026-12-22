// Browser UI tests: load each tests/browser/*-selftest.html page listed below in headless Google Chrome (or Microsoft
// Edge when Chrome is missing) and check every PASS/FAIL line it reports. Skipped when neither is installed.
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
const BROWSER = [
  join(process.env.PROGRAMFILES ?? 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
  join(process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
  join(process.env.LOCALAPPDATA ?? '', 'Google\\Chrome\\Application\\chrome.exe'),
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find(existsSync);
const BROWSER_NAME = BROWSER && /chrome\.exe$/i.test(BROWSER) ? 'Chrome' : 'Edge';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

// Since Edge 159, msedge.exe hands the work to a background browser and returns at once, so --dump-dom output never
// reaches us. Each self-test page therefore reports itself: the server adds a small script to every
// tests/browser/*.html page that POSTs the text of <pre id="result"> to /__result once it holds the final
// "RESULT:" line. (Older Edge still prints the DOM; whichever arrives first is used.)
const REPORTER = `<script>(() => {
  const r = document.getElementById('result');
  let sent = false;
  const send = () => {
    if (sent || !r || !/^RESULT: /m.test(r.textContent)) return;
    sent = true;
    fetch('/__result', { method: 'POST', body: r.textContent });
  };
  if (r) new MutationObserver(send).observe(r, { childList: true, characterData: true, subtree: true });
  send();
})();</script>`;

// A real-time page holds its load event with <img src="/__hold"> and ends it with fetch('/__release') once its result
// is written (it was needed while the DOM was read at the load event; harmless now). The hold gives up after 30 s.
function serve() {
  const held = new Set();
  const release = () => { for (const r of held) r.writeHead(204).end(); held.clear(); };
  let report;
  const reported = new Promise(resolve => { report = resolve; });
  const server = createServer(async (req, res) => {
    const route = new URL(req.url, 'http://x').pathname;
    if (route === '/__hold') { held.add(res); setTimeout(release, 30_000).unref(); return; }
    if (route === '/__release') { release(); res.writeHead(204).end(); return; }
    if (route === '/__result' && req.method === 'POST') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      res.writeHead(204).end();
      report(Buffer.concat(chunks).toString('utf8'));
      return;
    }
    const path = normalize(join(ROOT, decodeURIComponent(route)));
    if (!path.startsWith(ROOT)) { res.writeHead(403).end(); return; }
    try {
      let body = await readFile(path);
      if (extname(path) === '.html' && route.startsWith('/tests/browser/')) {
        body = body.toString('utf8').replace(/<\/body>/i, `${REPORTER}</body>`);
      }
      res.writeHead(200, { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  server.reported = reported;
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// Edge keeps running in the background after its launcher returns (Chrome may too): end every process using this
// test's profile.
function stopBrowser(profile) {
  const exe = BROWSER.split('\\').at(-1);
  const script = `Get-CimInstance Win32_Process -Filter "Name='${exe}'" | Where-Object { $_.CommandLine -like '*${profile.replace(/'/g, "''")}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  return new Promise(resolve => execFile('powershell', ['-NoProfile', '-Command', script], { timeout: 30_000 }, () => resolve()));
}

const unescape = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

// Virtual time makes the fake-MIDI pages fast and deterministic, but real audio never runs under it: a `realTime` page
// runs on the real clock. Resolves with the page's result text, or null after 90 s.
function runPage(server, url, profile, realTime = false) {
  const clock = realTime ? [] : ['--virtual-time-budget=20000'];
  const printed = new Promise(resolve => execFile(BROWSER,
    ['--headless', '--disable-gpu', ...clock, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
      '--autoplay-policy=no-user-gesture-required', '--no-first-run', `--user-data-dir=${profile}`, '--dump-dom', url],
    { timeout: 90_000, maxBuffer: 32 * 1024 * 1024 }, (err, stdout) => {
      const match = /<pre id="result">([\s\S]*?)<\/pre>/.exec(stdout ?? '');
      if (match && /^RESULT: /m.test(unescape(match[1]))) resolve(unescape(match[1]));
    }));
  const timeout = new Promise(resolve => setTimeout(() => resolve(null), 90_000).unref());
  return Promise.race([server.reported, printed, timeout]);
}

// Each page is the real app (or a panel of it) with a fake MIDI port; `min` guards against a page that stops early.
const PAGES = [
  { page: 'ui-selftest.html', min: 25 },
  { page: 'layers-selftest.html', min: 15 },
  { page: 'layers-reopen-selftest.html', min: 11 },
  { page: 'theme-selftest.html', min: 18 },
  { page: 'programs-selftest.html', min: 8 },
  { page: 'listen-selftest.html', min: 20 },
  { page: 'player-selftest.html', min: 30 },
  { page: 'listen-capture-selftest.html', min: 4, realTime: true },
];

for (const { page, min, realTime } of PAGES) {
  test(`browser self-test ${page} (headless ${BROWSER_NAME}, fake MIDI port)`, { skip: !BROWSER && 'Chrome or Edge not installed', timeout: 120_000 }, async () => {
    const server = await serve();
    const profile = await mkdtemp(join(tmpdir(), 'tritonle-ui-'));
    try {
      const text = await runPage(server, `http://127.0.0.1:${server.address().port}/tests/browser/${page}`, profile, realTime);
      assert.ok(text, `${page} produced no result`);
      const lines = text.replace(/\r/g, '').split('\n');
      const failures = lines.filter(l => l.startsWith('FAIL'));
      assert.deepEqual(failures, [], failures.join('\n'));
      assert.ok(lines.includes('RESULT: ALL PASSED'), lines.join('\n'));
      assert.ok(lines.filter(l => l.startsWith('PASS')).length >= min, `too few checks ran in ${page}`);
    } finally {
      server.close();
      await stopBrowser(profile);
      await rm(profile, { recursive: true, force: true }).catch(() => {});
    }
  });
}
