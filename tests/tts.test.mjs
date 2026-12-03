import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTtsRequest, synthesizeIndonesianSpeech } from '../lib/gemini-tts.mjs';
import ttsHandler from '../api/tts.js';
import { normalizeSpeechText, pickIndonesianVoice } from '../src/speech.js';

test('parseTtsRequest validates non-empty text, normalizes whitespace, and enforces voice allowlist', () => {
  const empty = parseTtsRequest({ text: '   ' });
  assert.equal(empty.ok, false);
  assert.equal(empty.errorCode, 'EMPTY_TEXT');

  const ok = parseTtsRequest({ text: 'Halo   Ibu\nBudi', voice: 'InvalidVoice' });
  assert.equal(ok.ok, true);
  assert.equal(ok.data.text, 'Halo Ibu Budi');
  assert.equal(ok.data.voice, 'Kore');
});

test('synthesizeIndonesianSpeech sends v1beta store: false with id-ID speech_config and falls back on 503', async () => {
  const triedModels = [];
  let seenConfig = null;
  let seenStore = null;

  const res = await synthesizeIndonesianSpeech(
    { text: 'Nomor antrean B-018 silakan menuju loket 2.', voice: 'Kore' },
    {
      apiKey: 'test-key',
      clientFactory: () => ({
        interactions: {
          async create({ model, store, generation_config }) {
            triedModels.push(model);
            seenStore = store;
            seenConfig = generation_config;
            if (model === 'gemini-3.8-flash-lite-tts') {
              const err = new Error('503 high demand');
              err.status = 503;
              throw err;
            }
            return {
              output_audio: {
                mime_type: 'audio/wav',
                data: Buffer.from('RIFF_WAV_DATA').toString('base64'),
              },
            };
          },
        },
      }),
    },
  );

  assert.equal(res.ok, true);
  assert.deepEqual(triedModels, ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts']);
  assert.equal(seenStore, false);
  assert.equal(seenConfig?.speech_config?.[0]?.language, 'id-ID');
  assert.equal(res.mimeType, 'audio/wav');
  assert.equal(res.audioBuffer.toString('utf8'), 'RIFF_WAV_DATA');
});

test('TTS uses a backup for a model quota and stops for a project quota', async () => {
  const primary = 'gemini-3.8-flash-lite-tts';
  const backup = 'gemini-3.8-flash-tts';
  for (const { message, expectedModels } of [
    { message: `Rate limit exceeded for model ${primary} (limit: 10 requests per day)`, expectedModels: [primary, backup] },
    { message: 'Project quota exhausted', expectedModels: [primary] },
  ]) {
    const models = [];
    const result = await synthesizeIndonesianSpeech(
      { text: 'Mohon bicara sedikit lebih pelan.' },
      {
        apiKey: 'test-key',
        clientFactory: () => ({
          interactions: {
            async create({ model }) {
              models.push(model);
              if (model === primary) throw Object.assign(new Error(message), { status: 429 });
              return { output_audio: { mime_type: 'audio/wav', data: Buffer.from('sound').toString('base64') } };
            },
          },
        }),
      },
    );
    assert.deepEqual(models, expectedModels);
    if (expectedModels.length === 1) {
      assert.equal(result.status, 429);
      assert.equal(result.errorCode, 'GEMINI_RATE_LIMIT');
    } else {
      assert.equal(result.model, backup);
    }
  }
});

test('api/tts rejects GET with 405 and sets no-store', async () => {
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
  await ttsHandler(req, res);
  assert.equal(res.statusCode, 405);
  assert.equal(headers.allow, 'POST');
  assert.equal(headers['cache-control'], 'no-store');
  assert.equal(JSON.parse(body).errorCode, 'METHOD_NOT_ALLOWED');
});

test('pickIndonesianVoice never falls back to English voices and prefers natural id-ID voices', () => {
  const onlyEnglish = [
    { name: 'Microsoft David - English (United States)', lang: 'en-US' },
    { name: 'Microsoft Zira - English (United States)', lang: 'en-US' },
  ];
  assert.equal(pickIndonesianVoice(onlyEnglish), null);

  const mixed = [
    ...onlyEnglish,
    { name: 'Microsoft Andika - Indonesian', lang: 'id-ID' },
    { name: 'Microsoft Gadis Online (Natural) - Indonesian (Indonesia)', lang: 'id-ID' },
  ];
  assert.match(pickIndonesianVoice(mixed)?.name || '', /Gadis/i);
});

test('normalizeSpeechText cleans slashes and spacing for speech synthesis', () => {
  assert.equal(normalizeSpeechText('Hari / Tanggal:   Kamis'), 'Hari, Tanggal: Kamis');
});
