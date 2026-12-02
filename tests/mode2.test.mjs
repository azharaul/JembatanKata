import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeDocumentWithGemini,
  parseAnalyzeRequest,
} from '../lib/gemini-document.mjs';
import {
  assessFrameQuality,
  createGuideTracker,
  resizeDimensions,
} from '../src/vision/camera-guide.js';
import handler from '../api/analyze-document.js';

function makeRgbaBuffer(width, height, pixelFn) {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixelFn(x, y);
      const idx = (y * width + x) * 4;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = 255;
    }
  }
  return buf;
}

const SAMPLE_VALID_BASE64 = Buffer.from('fake-jpeg-image-payload-for-testing-purposes-1234567890').toString('base64');

test('parseAnalyzeRequest strips data URL prefix and validates MIME & base64', () => {
  const res = parseAnalyzeRequest({
    imageBase64: `data:image/jpeg;base64,${SAMPLE_VALID_BASE64}`,
    detailLevel: 'detail',
  });
  assert.equal(res.ok, true);
  assert.equal(res.data.mimeType, 'image/jpeg');
  assert.equal(res.data.imageBase64, SAMPLE_VALID_BASE64);
  assert.equal(res.data.detailLevel, 'detail');
});

test('parseAnalyzeRequest rejects empty image or unsupported MIME', () => {
  const empty = parseAnalyzeRequest({ imageBase64: '' });
  assert.equal(empty.ok, false);
  assert.equal(empty.status, 400);
  assert.equal(empty.errorCode, 'EMPTY_IMAGE');

  const badMime = parseAnalyzeRequest({
    imageBase64: SAMPLE_VALID_BASE64,
    mimeType: 'image/svg+xml',
  });
  assert.equal(badMime.ok, false);
  assert.equal(badMime.errorCode, 'UNSUPPORTED_MIME');
});

test('analyzeDocumentWithGemini returns 503 when GEMINI_API_KEY is missing', async () => {
  const res = await analyzeDocumentWithGemini(
    { imageBase64: SAMPLE_VALID_BASE64, mimeType: 'image/jpeg' },
    { apiKey: '' },
  );
  assert.equal(res.ok, false);
  assert.equal(res.status, 503);
  assert.equal(res.errorCode, 'MISSING_API_KEY');
});

test('analyzeDocumentWithGemini uses v1 user_input step (store: false) and falls back on 404/503', async () => {
  const triedModels = [];
  let seenStoreFlag = null;
  let seenResponseFormat = null;
  let seenInputType = null;
  const fakeClientFactory = () => ({
    interactions: {
      async create({ model, store, input, response_format }) {
        triedModels.push(model);
        seenStoreFlag = store;
        seenResponseFormat = response_format;
        seenInputType = input?.[0]?.type;
        if (model === 'gemini-3.5-flash-lite') {
          const err = new Error('503 high demand');
          err.status = 503;
          throw err;
        }
        return {
          output_text: JSON.stringify({
            readable: true,
            clarity: 'partial',
            docType: 'Surat Kontrol Poli Jantung',
            summary: 'Kontrol tanggal 15 Desember 2026 pukul 09.30 WIB di Poli Jantung.',
            keyDetails: [{ label: 'Tanggal', value: '15 Desember 2026' }],
            warning: 'Nomor antrean di sudut kanan terpotong.',
            fullText: 'RSUD - Surat Kontrol Poli Jantung...',
          }),
        };
      },
    },
  });

  const res = await analyzeDocumentWithGemini(
    { imageBase64: SAMPLE_VALID_BASE64, mimeType: 'image/jpeg' },
    { apiKey: 'test-key', clientFactory: fakeClientFactory },
  );

  assert.equal(res.ok, true);
  assert.deepEqual(triedModels, ['gemini-3.5-flash-lite', 'gemini-4-hydrogen']);
  assert.equal(seenStoreFlag, false);
  assert.equal(seenInputType, 'user_input');
  assert.equal(seenResponseFormat?.type, 'text');
  assert.equal(seenResponseFormat?.mime_type, 'application/json');
  assert.equal(res.model, 'gemini-4-hydrogen');
  assert.equal(res.result.clarity, 'partial');
  assert.equal(res.result.keyDetails.length, 1);
  assert.match(res.result.warning, /terpotong/i);
});

test('analyzeDocumentWithGemini maps 429 rate limit without burning fallback models', async () => {
  let calls = 0;
  const res = await analyzeDocumentWithGemini(
    { imageBase64: SAMPLE_VALID_BASE64, mimeType: 'image/jpeg' },
    {
      apiKey: 'test-key',
      clientFactory: () => ({
        interactions: {
          async create() {
            calls++;
            const err = new Error('Resource exhausted');
            err.status = 429;
            throw err;
          },
        },
      }),
    },
  );
  assert.equal(calls, 1);
  assert.equal(res.ok, false);
  assert.equal(res.status, 429);
  assert.equal(res.errorCode, 'GEMINI_RATE_LIMIT');
});

test('api/analyze-document rejects GET with 405 and sets no-store header', async () => {
  const headers = {};
  let body = '';
  const req = { method: 'GET', headers: {} };
  const res = {
    statusCode: 0,
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
    end(chunk) {
      body = chunk;
    },
  };
  await handler(req, res);
  assert.equal(res.statusCode, 405);
  assert.equal(headers.allow, 'POST');
  assert.equal(headers['cache-control'], 'no-store');
  assert.equal(JSON.parse(body).errorCode, 'METHOD_NOT_ALLOWED');
});

test('camera-guide assessFrameQuality distinguishes dark, blank, blurry, and sharp documents', () => {
  const dark = makeRgbaBuffer(64, 64, () => [15, 15, 15]);
  assert.equal(assessFrameQuality(dark, 64, 64).status, 'too-dark');

  const blank = makeRgbaBuffer(64, 64, () => [180, 180, 180]);
  assert.equal(assessFrameQuality(blank, 64, 64).status, 'no-document');

  // Soft low-frequency gradient across center -> high contrast but very low Laplacian edge sharpness
  const blurry = makeRgbaBuffer(96, 96, (x) => {
    const val = Math.round(128 + 80 * Math.sin(x / 12));
    return [val, val, val];
  });
  assert.equal(assessFrameQuality(blurry, 96, 96).status, 'blurry');

  // Crisp black text lines on white paper -> high contrast and sharp Laplacian edges
  const sharpDoc = makeRgbaBuffer(96, 96, (x, y) => {
    const isLine = y % 12 === 4 && x > 18 && x < 78;
    const v = isLine ? 25 : 230;
    return [v, v, v];
  });
  const sharpResult = assessFrameQuality(sharpDoc, 96, 96);
  assert.equal(sharpResult.status, 'ready');
  assert.equal(sharpResult.ready, true);
});

test('resizeDimensions preserves aspect ratio within maxSide', () => {
  assert.deepEqual(resizeDimensions(2800, 1400, 1400), { width: 1400, height: 700 });
  assert.deepEqual(resizeDimensions(800, 600, 1400), { width: 800, height: 600 });
});

test('createGuideTracker requires consecutive steady frames before auto-capture', () => {
  const tracker = createGuideTracker({ requiredSteadyFrames: 2, speechCooldownMs: 3000 });
  const blur = { status: 'blurry', ready: false, message: 'Buram' };
  const ready = { status: 'ready', ready: true, message: 'Pas' };

  const s1 = tracker.step(blur, 1000);
  assert.equal(s1.shouldAutoCapture, false);
  assert.equal(s1.shouldSpeak, true);

  const s2 = tracker.step(ready, 2000);
  assert.equal(s2.steadyCount, 1);
  assert.equal(s2.shouldAutoCapture, false);

  const s3 = tracker.step(ready, 2700);
  assert.equal(s3.steadyCount, 2);
  assert.equal(s3.shouldAutoCapture, true);
  assert.equal(s3.shouldSpeak, false);
});
