import { blobToBase64 } from '../audio/noise-monitor.js';
import { startSirenMicMonitor } from '../audio/siren-detector.js';
import { matchQueueAnnouncement } from './queue-matcher.js';

const QUEUE_COOLDOWN_MS = 15_000;
const SIREN_COOLDOWN_MS = 12_000;
const FALLBACK_CHUNK_MS = 4_500;

export function initMode3({ speech, vibrate, onAiUsed, onLocalUsed }) {
  const el = {
    panel: document.getElementById('alerts'),
    queueInput: document.getElementById('queueInput'),
    listenBtn: document.getElementById('alertListenBtn'),
    stopBtn: document.getElementById('stopAlertListenBtn'),
    monitorStatus: document.getElementById('alertMonitorStatus'),
    alertScreen: document.getElementById('alertScreen'),
    clearAlertBtn: document.getElementById('clearAlert'),
    queueDemoBtn: document.getElementById('queueDemo'),
    sirenDemoBtn: document.getElementById('sirenDemo'),
    heardText: document.getElementById('alertHeardText'),
    micDot: document.getElementById('alertMicDot'),
    sirenMonitorText: document.getElementById('sirenMonitorText'),
  };

  if (!el.panel || !el.alertScreen) return { stop: () => {} };

  const recognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
  const prefersReduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let isMonitoring = false;
  let recognition = null;
  let restartTimer = null;
  let sirenMonitor = null;
  let fallbackTimer = null;
  let fallbackRecorder = null;
  let fallbackChunks = [];
  let speechFramesInClip = 0;
  let lastQueueAlertAt = 0;
  let lastQueueAlertCode = '';
  let lastSirenAlertAt = 0;

  const getTargetQueue = () => el.queueInput?.value.trim().toUpperCase() || 'A-024';

  const focusAlertPlate = () => {
    el.alertScreen.scrollIntoView({ behavior: prefersReduced() ? 'auto' : 'smooth', block: 'center' });
    el.alertScreen.focus({ preventScroll: true });
  };

  const renderQueueCall = ({ number, counterHint, isDemo = false }) => {
    el.alertScreen.classList.remove('is-urgent');
    el.alertScreen.classList.add('is-called');
    el.alertScreen.replaceChildren();

    const h3 = document.createElement('h3');
    h3.textContent = isDemo ? 'Nomor antrean Anda dipanggil' : 'Giliran Anda dipanggil!';

    const p = document.createElement('p');
    p.textContent = counterHint
      ? `Silakan segera menuju ${counterHint}.`
      : 'Silakan menuju loket pelayanan sekarang.';

    const num = document.createElement('div');
    num.className = 'queue-number';
    num.textContent = number;

    el.alertScreen.append(h3, p, num);
    if (el.clearAlertBtn) el.clearAlertBtn.hidden = false;

    focusAlertPlate();
    vibrate?.([180, 100, 180, 100, 350]);
    const spokenLocation = counterHint ? `ke ${counterHint}.` : 'menuju loket pelayanan.';
    speech?.speak(`Nomor antrean ${number}, silakan ${spokenLocation}`);
  };

  const renderSirenAlert = ({ detailText, isDemo = false }) => {
    el.alertScreen.classList.remove('is-called');
    el.alertScreen.classList.add('is-urgent');
    el.alertScreen.replaceChildren();

    const h3 = document.createElement('h3');
    h3.textContent = 'Peringatan darurat';

    const p = document.createElement('p');
    p.textContent = isDemo
      ? 'Simulasi sirine aktif. Ikuti arahan petugas menuju jalur evakuasi terdekat.'
      : detailText || 'Terdeteksi suara sirine atau alarm di sekitar Anda. Ikuti arahan petugas menuju jalur evakuasi terdekat.';

    el.alertScreen.append(h3, p);
    if (el.clearAlertBtn) el.clearAlertBtn.hidden = false;

    focusAlertPlate();
    vibrate?.([500, 200, 500, 200, 900]);
    speech?.speak('Peringatan darurat. Terdeteksi sirine. Ikuti arahan petugas menuju jalur evakuasi terdekat.');
  };

  const clearAlertDisplay = () => {
    el.alertScreen.classList.remove('is-urgent', 'is-called');
    el.alertScreen.replaceChildren();
    const h3 = document.createElement('h3');
    h3.textContent = 'Siap memantau';
    const p = document.createElement('p');
    p.textContent = 'Panggilan antrean atau peringatan sirine akan tampil di sini.';
    el.alertScreen.append(h3, p);
    if (el.clearAlertBtn) el.clearAlertBtn.hidden = true;
    vibrate?.(0);
    speech?.stop();
  };

  const evaluateTranscript = (transcript) => {
    const clean = String(transcript || '').trim();
    if (!clean) return;
    if (el.heardText) {
      el.heardText.textContent = `Terdengar: "${clean}"`;
    }

    const target = getTargetQueue();
    const match = matchQueueAnnouncement(clean, target);
    const now = Date.now();

    if (match.matched) {
      if (
        match.detectedCode === lastQueueAlertCode &&
        now - lastQueueAlertAt < QUEUE_COOLDOWN_MS
      ) {
        return;
      }
      lastQueueAlertAt = now;
      lastQueueAlertCode = match.detectedCode;
      if (el.monitorStatus) {
        el.monitorStatus.textContent = `Nomor antrean ${match.detectedCode} terdeteksi dipanggil.`;
      }
      renderQueueCall({ number: match.detectedCode, counterHint: match.counterHint });
      return;
    }

    if (match.near && el.monitorStatus) {
      el.monitorStatus.textContent = `Antrean ${match.detectedCode} dipanggil — bersiap, nomor Anda ${target} sebentar lagi.`;
    }
  };

  const stopMonitoring = ({ statusText } = {}) => {
    isMonitoring = false;
    if (restartTimer) clearTimeout(restartTimer);
    restartTimer = null;
    if (fallbackTimer) clearTimeout(fallbackTimer);
    fallbackTimer = null;

    if (el.listenBtn) {
      el.listenBtn.disabled = false;
      el.listenBtn.classList.add('btn--primary');
    }
    if (el.stopBtn) el.stopBtn.disabled = true;
    el.micDot?.classList.remove('on');

    if (recognition) {
      try {
        recognition.stop();
      } catch {
        // Ignore already-stopped recognition.
      }
    }

    if (fallbackRecorder && fallbackRecorder.state !== 'inactive') {
      try {
        fallbackRecorder.stop();
      } catch {
        // Ignore stop race.
      }
    }
    fallbackRecorder = null;

    if (sirenMonitor) {
      sirenMonitor.stop();
      sirenMonitor = null;
    }

    if (statusText && el.monitorStatus) {
      el.monitorStatus.textContent = statusText;
    }
    if (el.sirenMonitorText) {
      el.sirenMonitorText.textContent = 'Detektor sirine dan antrean siap di perangkat.';
    }
  };

  const transcribeFallbackClip = async (blob) => {
    if (!isMonitoring || !blob || blob.size < 256) return;
    try {
      const audioBase64 = await blobToBase64(blob);
      const mimeType = (blob.type || 'audio/webm').split(';')[0].trim();
      const res = await fetch('/api/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioBase64, mimeType }),
      });
      const payload = await res.json().catch(() => null);
      if (res.ok && payload?.ok && payload.text) {
        onAiUsed?.();
        evaluateTranscript(payload.text);
      }
    } catch {
      // Keep listening even if one network chunk fails.
    }
  };

  const startFallbackClipCycle = () => {
    if (!isMonitoring || !sirenMonitor?.stream || typeof MediaRecorder === 'undefined') return;
    if (fallbackTimer) clearTimeout(fallbackTimer);

    const stream = sirenMonitor.stream;
    const preferredMime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'].find((m) =>
      MediaRecorder.isTypeSupported?.(m),
    );
    const recorder = preferredMime
      ? new MediaRecorder(stream, { mimeType: preferredMime })
      : new MediaRecorder(stream);

    fallbackChunks = [];
    speechFramesInClip = 0;
    fallbackRecorder = recorder;

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) fallbackChunks.push(e.data);
    };

    recorder.onstop = () => {
      const hadSpeech = speechFramesInClip >= 2;
      const mime = recorder.mimeType || 'audio/webm';
      const blob = new Blob(fallbackChunks, { type: mime });
      fallbackChunks = [];
      if (hadSpeech && isMonitoring) {
        transcribeFallbackClip(blob);
      }
      if (isMonitoring) {
        startFallbackClipCycle();
      }
    };

    recorder.start();
    fallbackTimer = setTimeout(() => {
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
    }, FALLBACK_CHUNK_MS);
  };

  if (recognitionCtor) {
    recognition = new recognitionCtor();
    recognition.lang = 'id-ID';
    recognition.continuous = true;
    recognition.interimResults = true;

    recognition.onresult = (event) => {
      const results = [...event.results];
      // Evaluate recent results window so previous calls stay responsive.
      const recentSlice = results.slice(-3).map((r) => r[0].transcript).join(' ').trim();
      if (recentSlice) {
        onLocalUsed?.();
        evaluateTranscript(recentSlice);
      }
    };

    recognition.onerror = (event) => {
      if (!isMonitoring) return;
      if (event.error === 'not-allowed') {
        stopMonitoring({ statusText: 'Izin mikrofon ditolak. Gunakan tombol simulasi untuk uji coba.' });
        return;
      }
      if (event.error === 'network' || event.error === 'service-not-allowed') {
        recognition = null;
        if (el.monitorStatus) {
          el.monitorStatus.textContent =
            'Memantau sirine di perangkat + panggilan suara via Gemini AI...';
        }
        startFallbackClipCycle();
      }
    };

    recognition.onend = () => {
      if (!isMonitoring || !recognition) return;
      if (restartTimer) clearTimeout(restartTimer);
      restartTimer = setTimeout(() => {
        if (!isMonitoring || !recognition) return;
        try {
          recognition.start();
        } catch {
          // Ignore transient start conflict.
        }
      }, 350);
    };
  }

  el.listenBtn?.addEventListener('click', async () => {
    if (isMonitoring) return;
    isMonitoring = true;

    if (el.listenBtn) {
      el.listenBtn.disabled = true;
      el.listenBtn.classList.remove('btn--primary');
    }
    if (el.stopBtn) el.stopBtn.disabled = false;
    el.micDot?.classList.add('on');

    try {
      sirenMonitor = await startSirenMicMonitor({
        onFrame: (frame, decision) => {
          if (frame.rmsDb > -45 && frame.speechRatio >= 0.3) {
            speechFramesInClip += 1;
          }
          if (el.sirenMonitorText) {
            el.sirenMonitorText.textContent = decision.detected
              ? `Sirine terdeteksi (${decision.peakHz} Hz, pola ${decision.mode})!`
              : `Detektor sirine aktif di perangkat (puncak ${frame.peakHz || 0} Hz).`;
          }
        },
        onSiren: (decision) => {
          const now = Date.now();
          if (now - lastSirenAlertAt < SIREN_COOLDOWN_MS) return;
          lastSirenAlertAt = now;
          if (el.monitorStatus) {
            el.monitorStatus.textContent = `Peringatan sirine terdeteksi (${decision.peakHz} Hz)!`;
          }
          renderSirenAlert({
            detailText: `Terdeteksi sinyal sirine atau alarm di sekitar ${decision.peakHz} Hz. Ikuti arahan petugas menuju jalur evakuasi terdekat.`,
          });
        },
      });
    } catch {
      stopMonitoring({
        statusText: 'Mikrofon tidak dapat diakses. Gunakan tombol simulasi uji coba.',
      });
      return;
    }

    if (!sirenMonitor?.stream) {
      stopMonitoring({
        statusText: 'Browser ini belum mendukung akses mikrofon Web Audio.',
      });
      return;
    }

    const target = getTargetQueue();
    if (recognition) {
      try {
        recognition.start();
        if (el.monitorStatus) {
          el.monitorStatus.textContent = `Memantau nomor ${target} dan sirine secara otomatis...`;
        }
        return;
      } catch {
        recognition = null;
      }
    }

    if (el.monitorStatus) {
      el.monitorStatus.textContent = `Memantau sirine di perangkat + nomor ${target} via audio suara...`;
    }
    startFallbackClipCycle();
  });

  el.stopBtn?.addEventListener('click', () => {
    stopMonitoring({ statusText: 'Pemantauan mikrofon dihentikan.' });
  });

  el.queueDemoBtn?.addEventListener('click', () => {
    onLocalUsed?.();
    renderQueueCall({ number: getTargetQueue(), isDemo: true });
  });

  el.sirenDemoBtn?.addEventListener('click', () => {
    onLocalUsed?.();
    renderSirenAlert({ isDemo: true });
  });

  el.clearAlertBtn?.addEventListener('click', () => {
    clearAlertDisplay();
  });

  return {
    stop: () => stopMonitoring(),
  };
}
