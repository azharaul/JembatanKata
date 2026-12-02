import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractCounterHint,
  matchQueueAnnouncement,
  normalizeTranscriptNumbers,
  parseQueueCode,
} from '../src/alerts/queue-matcher.js';
import { analyzeSirenFrame, createSirenTracker } from '../src/audio/siren-detector.js';

function makeToneFrame({ peakHz, level = 230, noiseFloor = 8, rmsAmp = 0.25, sampleRate = 48000, fftSize = 2048 }) {
  const timeBuf = new Float32Array(fftSize);
  for (let i = 0; i < timeBuf.length; i++) {
    timeBuf[i] = rmsAmp * Math.sin((2 * Math.PI * peakHz * i) / sampleRate);
  }
  const freqBuf = new Uint8Array(fftSize / 2).fill(noiseFloor);
  const binHz = sampleRate / fftSize;
  const bin = Math.round(peakHz / binHz);
  freqBuf[bin] = level;
  if (bin > 0) freqBuf[bin - 1] = Math.round(level * 0.6);
  if (bin + 1 < freqBuf.length) freqBuf[bin + 1] = Math.round(level * 0.6);
  return analyzeSirenFrame({ timeBuf, freqBuf, sampleRate, fftSize });
}

test('parseQueueCode and normalizeTranscriptNumbers handle Indonesian spoken digits and numbers', () => {
  assert.deepEqual(parseQueueCode('a 024'), {
    raw: 'A-024',
    prefix: 'A',
    digits: '024',
    numberValue: 24,
  });
  assert.equal(parseQueueCode(''), null);

  assert.equal(
    normalizeTranscriptNumbers('Nomor antrean A kosong dua empat silakan ke loket dua'),
    'nomor antrean a 024 silakan ke loket 2',
  );
  assert.equal(
    normalizeTranscriptNumbers('Antrean dua puluh empat'),
    'antrean 24',
  );
  assert.equal(extractCounterHint('Silakan ke loket tiga sekarang'), 'Loket 3');
});

test('matchQueueAnnouncement matches spoken/digit queue codes and avoids false positives', () => {
  const exactDigitWords = matchQueueAnnouncement(
    'Nomor antrean A kosong dua empat silakan ke loket dua',
    'A-024',
  );
  assert.equal(exactDigitWords.matched, true);
  assert.equal(exactDigitWords.detectedCode, 'A-024');
  assert.equal(exactDigitWords.counterHint, 'Loket 2');

  const omittedPrefix = matchQueueAnnouncement(
    'Panggilan nomor antrean dua puluh empat ke poli umum',
    'A-024',
  );
  assert.equal(omittedPrefix.matched, true);
  assert.equal(omittedPrefix.detectedCode, 'A-024');

  const wrongPrefix = matchQueueAnnouncement('Nomor antrean B-024 ke loket satu', 'A-024');
  assert.equal(wrongPrefix.matched, false);

  const counterOnly = matchQueueAnnouncement('Silakan menunggu di loket 24 dulu', 'A-024');
  assert.equal(counterOnly.matched, false);

  const approaching = matchQueueAnnouncement('Nomor antrean A-021 silakan ke loket 1', 'A-024');
  assert.equal(approaching.matched, false);
  assert.equal(approaching.near, true);
  assert.equal(approaching.detectedCode, 'A-021');
});

test('analyzeSirenFrame and createSirenTracker detect sweeping and high-tone sirens while rejecting broadband noise and steady low tones', () => {
  // Broadband crowd noise: uniform spread across all frequencies
  const speechFreq = new Uint8Array(1024).fill(95);
  const speechTime = new Float32Array(2048).fill(0.15);
  const speechFrame = analyzeSirenFrame({
    timeBuf: speechTime,
    freqBuf: speechFreq,
    sampleRate: 48000,
    fftSize: 2048,
  });
  assert.equal(speechFrame.isCandidate, false);

  // Brief chirp (< 10 frames) should not trigger
  const briefTracker = createSirenTracker();
  for (let i = 0; i < 4; i++) {
    const res = briefTracker.push(makeToneFrame({ peakHz: 900 + i * 120 }));
    assert.equal(res.detected, false);
  }

  // Steady low tone ~700 Hz (no sweep, below steadyHighAlarmHz) should not trigger siren
  const lowTracker = createSirenTracker();
  for (let i = 0; i < 12; i++) {
    const res = lowTracker.push(makeToneFrame({ peakHz: 700 }));
    assert.equal(res.detected, false);
  }

  // Sweeping emergency wail siren 750 -> 1400 Hz should trigger
  const sweepTracker = createSirenTracker();
  let sweepDecision = { detected: false };
  const freqs = [750, 820, 910, 1020, 1140, 1260, 1380, 1320, 1200, 1080, 950, 840];
  for (const hz of freqs) {
    sweepDecision = sweepTracker.push(makeToneFrame({ peakHz: hz }));
  }
  assert.equal(sweepDecision.detected, true);
  assert.equal(sweepDecision.mode, 'sweep');

  // High piezo evacuation alarm ~2800 Hz should trigger
  const highTracker = createSirenTracker();
  let highDecision = { detected: false };
  for (let i = 0; i < 12; i++) {
    highDecision = highTracker.push(makeToneFrame({ peakHz: 2800 }));
  }
  assert.equal(highDecision.detected, true);
  assert.equal(highDecision.mode, 'high-tone');
});
