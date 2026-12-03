import { computeRmsDb, estimateSpeechBandRatio, openMicAnalyser } from './noise-monitor.js';

/**
 * Extract strongest 3-bin tonal cluster in 600-3500 Hz alarm band
 * relative to total 200-4000 Hz energy.
 */
export function analyzeSirenFrame({ timeBuf, freqBuf, sampleRate = 48000, fftSize = 2048 }) {
  const rmsDb = computeRmsDb(timeBuf);
  if (!freqBuf || freqBuf.length < 8 || !sampleRate || !fftSize) {
    return { rmsDb, peakHz: 0, tonalRatio: 0, speechRatio: 0, isCandidate: false };
  }

  const speechRatio = estimateSpeechBandRatio(freqBuf, sampleRate, fftSize);
  const binHz = sampleRate / fftSize;
  let totalPower = 0;
  let bestIdx = 0;
  let bestMag = -1;

  for (let i = 0; i < freqBuf.length; i++) {
    const hz = i * binHz;
    if (hz < 200 || hz > 4000) continue;
    const mag = freqBuf[i];
    totalPower += mag * mag;
    if (hz >= 600 && hz <= 3500 && mag > bestMag) {
      bestMag = mag;
      bestIdx = i;
    }
  }

  if (totalPower <= 1 || bestMag < 45) {
    return { rmsDb, peakHz: 0, tonalRatio: 0, speechRatio, isCandidate: false };
  }

  let peakClusterPower = 0;
  for (let offset = -1; offset <= 1; offset++) {
    const idx = bestIdx + offset;
    if (idx >= 0 && idx < freqBuf.length) {
      const mag = freqBuf[idx];
      peakClusterPower += mag * mag;
    }
  }

  const tonalRatio = peakClusterPower / totalPower;
  const peakHz = Math.round(bestIdx * binHz);
  const isCandidate = rmsDb >= -42 && tonalRatio >= 0.24 && peakHz >= 600 && peakHz <= 3500;

  return {
    rmsDb,
    peakHz,
    tonalRatio: Math.round(tonalRatio * 100) / 100,
    speechRatio,
    isCandidate,
  };
}

/**
 * Stateful sliding-window evaluator so brief speech, coughs, or claps do not false-trigger.
 */
export function createSirenTracker({
  windowSize = 14,
  minActiveFrames = 10,
  minSweepHz = 140,
  steadyHighAlarmHz = 1450,
} = {}) {
  const history = [];

  return {
    push(frame) {
      history.push(frame);
      if (history.length > windowSize) {
        history.shift();
      }

      const active = history.filter((f) => f.isCandidate);
      if (active.length < minActiveFrames) {
        return { detected: false, peakHz: frame.peakHz, sweepHz: 0, mode: 'idle' };
      }

      let minHz = Infinity;
      let maxHz = 0;
      let sumHz = 0;
      for (const item of active) {
        if (item.peakHz < minHz) minHz = item.peakHz;
        if (item.peakHz > maxHz) maxHz = item.peakHz;
        sumHz += item.peakHz;
      }

      const sweepHz = maxHz - minHz;
      const avgHz = Math.round(sumHz / active.length);
      const isSweepSiren = sweepHz >= minSweepHz;
      const isHighAlarm = avgHz >= steadyHighAlarmHz;

      if (isSweepSiren || isHighAlarm) {
        return {
          detected: true,
          peakHz: avgHz,
          sweepHz,
          mode: isSweepSiren ? 'sweep' : 'high-tone',
        };
      }

      return { detected: false, peakHz: avgHz, sweepHz, mode: 'tonal-hold' };
    },
    reset() {
      history.length = 0;
    },
  };
}

export async function startSirenMicMonitor({ onSiren, onFrame, onAnalysisState } = {}) {
  const tracker = createSirenTracker();
  const analyserHandle = await openMicAnalyser({
    fftSize: 2048,
    intervalMs: 150,
    highpassHz: 180,
    lowpassHz: 4500,
    noiseSuppression: false,
    onAnalysisState,
    onFrame: ({ timeBuf, freqBuf, sampleRate, fftSize }) => {
      const frame = analyzeSirenFrame({ timeBuf, freqBuf, sampleRate, fftSize });
      const decision = tracker.push(frame);
      onFrame?.(frame, decision);
      if (decision.detected) {
        onSiren?.(decision);
      }
    },
  });

  if (!analyserHandle) return null;

  return {
    stream: analyserHandle.stream,
    get analysisActive() {
      return analyserHandle.analysisActive;
    },
    reset: () => tracker.reset(),
    stop: analyserHandle.stop,
  };
}
