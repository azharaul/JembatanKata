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

    const manifestRes = await fetch(`${base}/manifest.webmanifest`);
    assert.equal(manifestRes.status, 200);
    const manifestJson = await manifestRes.json();
    assert.ok(Array.isArray(manifestJson.icons) && manifestJson.icons.length >= 4);

    for (const assetPath of [
      '/icons/icon.svg',
      '/icons/icon-192.png',
      '/icons/icon-512.png',
      '/icons/icon-maskable-512.png',
      '/icons/apple-touch-icon.png',
      '/fonts/chivo-mono-latin.woff2',
      '/styles/fonts.css',
    ]) {
      const assetRes = await fetch(`${base}${assetPath}`);
      assert.equal(assetRes.status, 200, `expected 200 for ${assetPath}`);
    }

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

    const simplifyPostMissingKey = await fetch(`${base}/api/simplify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Silakan ambil nomor antrean.' }),
    });
    assert.equal(simplifyPostMissingKey.status, 503);
    assert.equal((await simplifyPostMissingKey.json()).errorCode, 'MISSING_API_KEY');

    const transcribePostMissingKey = await fetch(`${base}/api/transcribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        audioBase64: Buffer.from('fake-webm-audio-data-padding-1234567890').toString('base64'),
        mimeType: 'audio/webm',
      }),
    });
    assert.equal(transcribePostMissingKey.status, 503);
    assert.equal((await transcribePostMissingKey.json()).errorCode, 'MISSING_API_KEY');
  } finally {
    child.kill();
  }
});

test('API endpoints enforce same-origin checks and per-IP rate limiting', async () => {
  const port = 3418;
  const child = await startTestServer(port);
  const base = `http://127.0.0.1:${port}`;

  try {
    const evilOriginRes = await fetch(`${base}/api/tts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://untrusted.example',
      },
      body: JSON.stringify({ text: 'Halo' }),
    });
    assert.equal(evilOriginRes.status, 403);
    assert.equal((await evilOriginRes.json()).errorCode, 'ORIGIN_NOT_ALLOWED');

    const sameOriginRes = await fetch(`${base}/api/tts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: base,
      },
      body: JSON.stringify({ text: 'Halo' }),
    });
    assert.equal(sameOriginRes.status, 503);
    assert.equal(sameOriginRes.headers.get('x-ratelimit-limit'), '25');

    let blocked = null;
    for (let i = 0; i < 13; i += 1) {
      const res = await fetch(`${base}/api/analyze-document`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: base,
        },
        body: JSON.stringify({
          imageBase64: Buffer.from('test-image-data-padding-for-valid-base64-length-1234567890').toString('base64'),
          mimeType: 'image/jpeg',
        }),
      });
      if (res.status === 429) {
        blocked = res;
        break;
      }
      assert.equal(res.status, 503);
    }

    assert.ok(blocked, 'expected request #13 to trigger 429 rate limit');
    assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
    const blockedPayload = await blocked.json();
    assert.equal(blockedPayload.errorCode, 'RATE_LIMITED');
  } finally {
    child.kill();
  }
});
