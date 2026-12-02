import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSimplifyRequest, simplifySpeechWithGemini } from '../lib/gemini-simplify.mjs';
import { parseTranscribeRequest, transcribeAudioWithGemini } from '../lib/gemini-transcribe.mjs';
import simplifyHandler from '../api/simplify.js';
import transcribeHandler from '../api/transcribe.js';
import {
  assessAudioClarity,
  computeRmsDb,
  estimateSpeechBandRatio,
} from '../src/audio/noise-monitor.js';

const VALID_AUDIO_B64 = Buffer.from('fake-webm-audio-payload-for-testing-1234567890').toString('base64');

test('parseSimplifyRequest validates text and collapses whitespace', () => {
  const empty = parseSimplifyRequest({ text: '   ' });
  assert.equal(empty.ok, false);
  assert.equal(empty.errorCode, 'EMPTY_TEXT');

  const ok = parseSimplifyRequest({ text: 'Silakan   ke\nloket   dua.' });
  assert.equal(ok.ok, true);
  assert.equal(ok.data.text, 'Silakan ke loket dua.');
});

test('simplifySpeechWithGemini uses v1 user_input step (store: false) and falls back on 503', async () => {
  const tried = [];
  let seenStore = null;
  let seenInputType = null;

  const res = await simplifySpeechWithGemini(
    { text: 'Silakan melakukan verifikasi kepesertaan JKN terlebih dahulu.' },
    {
      apiKey: 'test-key',
      clientFactory: () => ({
        interactions: {
          async create({ model, store, input }) {
            tried.push(model);
            seenStore = store;
            seenInputType = input?.[0]?.type;
            if (model === 'gemini-3.5-flash-lite') {
              const err = new Error('503 busy');
              err.status = 503;
              throw err;
            }
            return {
              output_text: JSON.stringify({
                simpleText: 'Periksa kartu BPJS Anda terlebih dahulu.',
                actionPoints: ['Tunjukkan kartu BPJS di loket'],
                unclear: false,
                unclearReason: '',
              }),
            };
          },
        },
      }),
    },
  );

  assert.equal(res.ok, true);
  assert.deepEqual(tried, ['gemini-3.5-flash-lite', 'gemini-4-hydrogen']);
  assert.equal(seenStore, false);
  assert.equal(seenInputType, 'user_input');
  assert.equal(res.result.actionPoints.length, 1);
});

test('parseTranscribeRequest strips data URL MIME with codecs and rejects invalid format', () => {
  const ok = parseTranscribeRequest({
    audioBase64: `data:audio/webm;codecs=opus;base64,${VALID_AUDIO_B64}`,
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.data.mimeType, 'audio/webm');
  assert.equal(ok.data.audioBase64, VALID_AUDIO_B64);

  const bad = parseTranscribeRequest({
    audioBase64: VALID_AUDIO_B64,
    mimeType: 'video/mp4',
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.errorCode, 'UNSUPPORTED_AUDIO_MIME');
});

test('transcribeAudioWithGemini uses v1beta transcription_config id-ID and falls back on 503', async () => {
  const tried = [];
  let seenLangs = null;

  const res = await transcribeAudioWithGemini(
    { audioBase64: VALID_AUDIO_B64, mimeType: 'audio/webm' },
    {
      apiKey: 'test-key',
      clientFactory: () => ({
        interactions: {
          async create({ model, generation_config }) {
            tried.push(model);
            if (model === 'gemini-3.5-transcribe') {
              seenLangs = generation_config?.transcription_config?.language_codes;
              const err = new Error('503 overloaded');
              err.status = 503;
              throw err;
            }
            return {
              output_text: 'Silakan menuju loket tiga.',
            };
          },
        },
      }),
    },
  );

  assert.equal(res.ok, true);
  assert.deepEqual(seenLangs, ['id-ID']);
  assert.deepEqual(tried, ['gemini-3.5-transcribe', 'gemini-3.5-flash-lite']);
  assert.equal(res.text, 'Silakan menuju loket tiga.');
});

test('api/simplify and api/transcribe reject GET with 405 and no-store', async () => {
  for (const fn of [simplifyHandler, transcribeHandler]) {
    const headers = {};
    let body = '';
    const res = {
      statusCode: 0,
      setHeader(k, v) {
        headers[k.toLowerCase()] = v;
      },
      end(chunk) {
        body = chunk;
      },
    };
    await fn({ method: 'GET', headers: {} }, res);
    assert.equal(res.statusCode, 405);
    assert.equal(headers.allow, 'POST');
    assert.equal(headers['cache-control'], 'no-store');
    assert.equal(JSON.parse(body).errorCode, 'METHOD_NOT_ALLOWED');
  }
});

test('noise-monitor DSP math distinguishes silent, clear speech, and low-SNR noise', () => {
  const silent = new Float32Array(128);
  assert.equal(computeRmsDb(silent), -100);

  const loud = new Float32Array(128).fill(0.25);
  assert.ok(computeRmsDb(loud) > -15);

  // 48000 / 1024 = 46.875 Hz per bin; bins 10..50 are 468..2343 Hz (inside 300-3400 Hz)
  const speechFreq = new Uint8Array(512);
  for (let i = 10; i <= 50; i++) speechFreq[i] = 200;
  const speechRatio = estimateSpeechBandRatio(speechFreq, 48000, 1024);
  assert.ok(speechRatio > 0.9);

  // Low-frequency rumble bins 2..3 (93..140 Hz)
  const rumbleFreq = new Uint8Array(512);
  rumbleFreq[2] = 240;
  rumbleFreq[3] = 240;
  const rumbleRatio = estimateSpeechBandRatio(rumbleFreq, 48000, 1024);
  assert.ok(rumbleRatio < 0.1);

  assert.equal(assessAudioClarity({ rmsDb: -60, speechRatio: 0.9, noiseFloorDb: -58 }).status, 'silent');
  assert.equal(assessAudioClarity({ rmsDb: -25, speechRatio: 0.85, noiseFloorDb: -55 }).status, 'clear');
  assert.equal(assessAudioClarity({ rmsDb: -25, speechRatio: 0.15, noiseFloorDb: -55 }).status, 'noisy');
  assert.equal(assessAudioClarity({ rmsDb: -40, speechRatio: 0.8, noiseFloorDb: -44 }).unclear, true);
});
