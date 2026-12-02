import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

async function startTestServer(port) {
  const child = spawn(process.execPath, ['scripts/dev-server.mjs'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), GEMINI_API_KEY: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  await new Promise((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error('Server timeout')), 4000);
    child.stdout.on('data', (chunk) => {
      if (chunk.toString().includes('dev server running')) {
        clearTimeout(timer);
        resolveReady();
      }
    });
    child.stderr.on('data', (chunk) => {
      clearTimeout(timer);
      rejectReady(new Error(chunk.toString()));
    });
  });

  return child;
}

test('dev server serves index.html, CSS, protects private files, and wires /api/analyze-document', async () => {
  const port = 3417;
  const child = await startTestServer(port);
  const base = `http://127.0.0.1:${port}`;

  try {
    const homeRes = await fetch(`${base}/`);
    assert.equal(homeRes.status, 200);
    const html = await homeRes.text();
    assert.match(html, /JembatanKata AI/);

    const cssRes = await fetch(`${base}/styles/app.css`);
    assert.equal(cssRes.status, 200);

    const secretRes = await fetch(`${base}/.env.local`);
    assert.equal(secretRes.status, 403);

    const libRes = await fetch(`${base}/lib/gemini-document.mjs`);
    assert.equal(libRes.status, 403);

    const apiGet = await fetch(`${base}/api/analyze-document`);
    assert.equal(apiGet.status, 405);

    const apiPostMissingKey = await fetch(`${base}/api/analyze-document`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: Buffer.from('test-image-data-padding-for-valid-base64-length-1234567890').toString('base64'),
        mimeType: 'image/jpeg',
      }),
    });
    assert.equal(apiPostMissingKey.status, 503);
    const payload = await apiPostMissingKey.json();
    assert.equal(payload.errorCode, 'MISSING_API_KEY');

    const ttsGet = await fetch(`${base}/api/tts`);
    assert.equal(ttsGet.status, 405);

    const ttsPostMissingKey = await fetch(`${base}/api/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Halo dunia' }),
    });
    assert.equal(ttsPostMissingKey.status, 503);
    assert.equal((await ttsPostMissingKey.json()).errorCode, 'MISSING_API_KEY');
  } finally {
    child.kill();
  }
});
