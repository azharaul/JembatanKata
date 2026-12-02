/**
 * On-device Web Audio noise filtering and SNR clarity analysis for Mode 1.
 */

export function computeRmsDb(samples) {
  if (!samples || samples.length === 0) return -100;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  if (rms <= 1e-6) return -100;
  return 20 * Math.log10(rms);
}

/**
 * Compute share of spectral energy inside human speech frequencies (300-3400 Hz).
 */
export function estimateSpeechBandRatio(freqBytes, sampleRate = 48000, fftSize = 1024) {
  if (!freqBytes || freqBytes.length === 0 || !sampleRate || !fftSize) return 0;
  const binHz = sampleRate / fftSize;
  let speechEnergy = 0;
  let totalEnergy = 0;

  for (let i = 0; i < freqBytes.length; i++) {
    const hz = i * binHz;
    if (hz < 60 || hz > 8000) continue;
    const mag = freqBytes[i];
    const power = mag * mag;
    totalEnergy += power;
    if (hz >= 300 && hz <= 3400) {
      speechEnergy += power;
    }
  }

  if (totalEnergy <= 0) return 0;
  return speechEnergy / totalEnergy;
}

export function assessAudioClarity({ rmsDb, speechRatio, noiseFloorDb = -58 }) {
  if (rmsDb < -52) {
    return {
      status: 'silent',
      unclear: false,
      snrDb: 0,
      reason: '',
    };
  }

  const snrDb = Math.round((rmsDb - noiseFloorDb) * 10) / 10;
  if (snrDb < 7 || speechRatio < 0.32) {
    return {
      status: 'noisy',
      unclear: true,
      snrDb,
      reason: 'Suara sekitar bising. Minta petugas mendekat atau bicara lebih pelan.',
    };
  }

  return {
    status: 'clear',
    unclear: false,
    snrDb,
    reason: '',
  };
}

/**
 * Start a non-outputting Web Audio pipeline (highpass 120 Hz + lowpass 3800 Hz)
 * to monitor speech clarity and optionally share microphone stream.
 */
export async function startMicAudioMonitor({ useNoiseFilter = true, onClarity } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) {
    return null;
  }

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      noiseSuppression: Boolean(useNoiseFilter),
      echoCancellation: true,
      autoGainControl: true,
    },
    video: false,
  });

  let ctx = null;
  let timer = null;
  let highPass = null;
  let lowPass = null;
  let noiseFloorDb = -58;

  if (AudioCtx) {
    ctx = new AudioCtx();
    const source = ctx.createMediaStreamSource(stream);
    highPass = ctx.createBiquadFilter();
    highPass.type = 'highpass';
    highPass.frequency.value = useNoiseFilter ? 120 : 20;

    lowPass = ctx.createBiquadFilter();
    lowPass.type = 'lowpass';
    lowPass.frequency.value = useNoiseFilter ? 3800 : 18000;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;

    source.connect(highPass);
    highPass.connect(lowPass);
    lowPass.connect(analyser);

    const timeBuf = new Float32Array(analyser.fftSize);
    const freqBuf = new Uint8Array(analyser.frequencyBinCount);

    timer = setInterval(() => {
      analyser.getFloatTimeDomainData(timeBuf);
      analyser.getByteFrequencyData(freqBuf);
      const rmsDb = computeRmsDb(timeBuf);
      if (rmsDb < noiseFloorDb + 4 && rmsDb > -85) {
        noiseFloorDb = noiseFloorDb * 0.9 + rmsDb * 0.1;
      }
      const speechRatio = estimateSpeechBandRatio(freqBuf, ctx.sampleRate, analyser.fftSize);
      const clarity = assessAudioClarity({ rmsDb, speechRatio, noiseFloorDb });
      onClarity?.(clarity);
    }, 650);
  }

  return {
    stream,
    setNoiseFilter(enabled) {
      if (highPass) highPass.frequency.value = enabled ? 120 : 20;
      if (lowPass) lowPass.frequency.value = enabled ? 3800 : 18000;
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
      stream.getTracks().forEach((t) => t.stop());
      ctx?.close().catch(() => {});
    },
  };
}
