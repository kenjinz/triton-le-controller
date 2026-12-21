// The Python side of the Listen tab: tools/serve.py saving recordings, tools/analyze_recording.py measuring them.
// Skipped when Python (or numpy, for the analyser) is not available.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile, readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeWav } from '../web/js/audio/sound.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PY = ['python', 'py'].find(p => spawnSync(p, ['-c', 'print(1)']).status === 0);
const HAS_NUMPY = PY && spawnSync(PY, ['-c', 'import numpy']).status === 0;

// 0.3 s near-silence, then a 220 Hz tone with harmonics 2–4 decaying over 2 s, a little wider on the right.
function testTone(rate = 48000) {
  const n = Math.round(2.3 * rate), pre = Math.round(0.3 * rate);
  const left = new Float32Array(n), right = new Float32Array(n);
  let seed = 1;
  const noise = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - 0.5) * 2e-4; };
  for (let i = 0; i < n; i++) {
    let s = 0;
    if (i >= pre) {
      const t = (i - pre) / rate;
      const env = Math.min(1, t / 0.01) * Math.exp(-t * 2.5);
      for (let h = 1; h <= 4; h++) s += Math.sin(2 * Math.PI * 220 * h * t) / h;
      s *= 0.4 * env;
    }
    left[i] = s + noise();
    right[i] = s * 0.9 + noise();
  }
  return encodeWav([left, right], rate);
}

test('analyze_recording.py: pitch, onset, decay, picture', { skip: !HAS_NUMPY && 'Python with numpy not found' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tritonle-an-'));
  try {
    const wav = join(dir, 'tone.wav');
    await writeFile(wav, testTone());
    await writeFile(join(dir, 'tone.json'), JSON.stringify({ sound: 'Test tone', phrase: 'note', preRollMs: 300 }));
    const run = spawnSync(PY, [join(ROOT, 'tools', 'analyze_recording.py'), wav, '--json', '--png'], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const r = JSON.parse(run.stdout).recordings[0];
    assert.equal(r.sound, 'Test tone');
    assert.ok(Math.abs(r.spectrum.fundamental.hz - 220) < 2, JSON.stringify(r.spectrum.fundamental));
    assert.match(r.spectrum.fundamental.note, /^A3/);
    assert.ok(Math.abs(r.envelope.onset_s - 0.3) < 0.03, String(r.envelope.onset_s));
    assert.ok(r.envelope.attack_ms < 40, String(r.envelope.attack_ms));
    assert.ok(r.envelope['decay_to_-20db_s'] > 0.6 && r.envelope['decay_to_-20db_s'] < 1.3, String(r.envelope['decay_to_-20db_s']));
    assert.ok(r.level.noise_floor_dbfs < -70, String(r.level.noise_floor_dbfs));
    assert.ok(r.stereo.correlation > 0.99 && r.stereo.balance_r_minus_l_db < -0.5, JSON.stringify(r.stereo));
    assert.ok(existsSync(join(dir, 'tone.png')));
    const png = await readFile(join(dir, 'tone.png'));
    assert.equal(png.subarray(1, 4).toString(), 'PNG');

    const silent = join(dir, 'silent.wav');
    await writeFile(silent, encodeWav([new Float32Array(48000), new Float32Array(48000)], 48000));
    const s = JSON.parse(spawnSync(PY, [join(ROOT, 'tools', 'analyze_recording.py'), silent, '--json'], { encoding: 'utf8' }).stdout);
    assert.match(s.recordings[0].warning, /No clear sound/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('serve.py saves recordings only with the header, a safe name and real content', { skip: !PY && 'Python not found', timeout: 30_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tritonle-rec-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(PY, [join(ROOT, 'tools', 'serve.py'), String(port), '--no-browser'],
    { env: { ...process.env, TRITON_RECORDINGS: dir }, stdio: 'ignore' });
  try {
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 50; i++) {   // wait for it to listen
      try { await fetch(base + '/index.html'); break; } catch { await new Promise(r => setTimeout(r, 100)); }
    }
    const wav = encodeWav([new Float32Array(100)], 48000);
    const post = (name, body, headers = { 'X-Triton-Save': '1' }) =>
      fetch(`${base}/api/recordings?name=${encodeURIComponent(name)}`, { method: 'POST', headers, body });

    const ok = await post('2026-12-20_140509_A001_note.wav', wav);
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { path: 'recordings/2026-12-20_140509_A001_note.wav' });
    assert.equal((await post('2026-12-20_140509_A001_note.json', '{"sound":"A001"}')).status, 200);
    assert.equal((await post('a.wav', wav, {})).status, 403);                 // no header: another site can't save
    assert.equal((await post('../evil.wav', wav)).status, 400);
    assert.equal((await post('a.exe', wav)).status, 400);
    assert.equal((await post('a.wav', 'not audio')).status, 400);
    assert.equal((await post('a.json', '{nope')).status, 400);
    assert.equal((await fetch(`${base}/api/other`, { method: 'POST', body: 'x' })).status, 404);
    assert.deepEqual((await readdir(dir)).sort(), ['2026-12-20_140509_A001_note.json', '2026-12-20_140509_A001_note.wav']);
    assert.deepEqual(new Uint8Array(await readFile(join(dir, '2026-12-20_140509_A001_note.wav'))), wav);
  } finally {
    server.kill();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

test('config server and store (tests/config_server_test.py)', { skip: !PY && 'Python not found', timeout: 60_000 }, () => {
  const run = spawnSync(PY, [join(ROOT, 'tests', 'config_server_test.py')], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});
