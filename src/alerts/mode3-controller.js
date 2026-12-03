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
    queueStatus: document.getElementById('alertMonitorStatus'),
    queueNotice: document.getElementById('queueNotice'),
    alertScreen: document.getElementById('alertScreen'),
    clearAlertBtn: document.getElementById('clearAlert'),
    queueDemoBtn: document.getElementById('queueDemo'),
    sirenDemoBtn: document.getElementById('sirenDemo'),
    heardText: document.getElementById('alertHeardText'),
    sirenMonitorText: document.getElementById('sirenMonitorText'),
  };

  if (!el.panel || !el.alertScreen) return { stop: () => {} };

  const recognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
  const prefersReduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let monitoring = null;
  let recognition = null;
  let restartTimer = null;
  let sirenMonitor = null;
  let fallbackTimer = null;
  let fallbackRecorder = null;
  let usingFallback = false;
  let clipSequence = 0;
  let latestClipStatus = 0;
  let speechFramesInClip = 0;
  let lastQueueAlertAt = 0;
  let lastQueueAlertCode = '';
  let lastSirenAlertAt = 0;

  const getTargetQueue = () => el.queueInput?.value.trim().toUpperCase() || 'A-024';

  const setStatus = (node, message) => {
    if (node && node.textContent !== message) node.textContent = message;
  };

  const setQueueNetworkStatus = () => {
    setStatus(el.queueStatus, navigator.onLine === false
      ? 'Terputus. Periksa antrean di layar loket.'
      : 'Menunggu panggilan untuk ditranskripsi.');
  };

  const setSirenAvailability = (active) => {
    setStatus(el.sirenMonitorText, active
      ? 'Aktif di perangkat.'
      : 'Analisis suara tidak aktif di perangkat ini.');
  };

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
      setStatus(el.queueNotice, '');
      renderQueueCall({ number: match.detectedCode, counterHint: match.counterHint });
      return;
    }

    if (match.near) {
      setStatus(el.queueNotice, `Antrean ${match.detectedCode} terdeteksi dipanggil. Bersiap untuk nomor ${target}.`);
    }
  };

  const stopMonitoring = ({
    queueText = 'Belum dipantau.',
    sirenText = 'Belum dipantau.',
  } = {}) => {
    monitoring?.abort();
    monitoring = null;
    usingFallback = false;
    if (restartTimer) clearTimeout(restartTimer);
    restartTimer = null;
    if (fallbackTimer) clearTimeout(fallbackTimer);
    fallbackTimer = null;

    if (el.listenBtn) {
      el.listenBtn.disabled = false;
      el.listenBtn.classList.add('btn--primary');
    }
    if (el.stopBtn) el.stopBtn.disabled = true;

    if (recognition) {
      const recognizer = recognition;
      recognition = null;
      try {
        recognizer.stop();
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

    setStatus(el.queueStatus, queueText);
    setStatus(el.sirenMonitorText, sirenText);
    setStatus(el.queueNotice, '');
  };

  const transcribeFallbackClip = async (blob, session) => {
    if (session.signal.aborted || blob.size < 256) return;
    if (navigator.onLine === false) {
      setQueueNetworkStatus();
      return;
    }
    const clip = ++clipSequence;
    const report = (message) => {
      if (session.signal.aborted || clip < latestClipStatus || navigator.onLine === false) return;
      latestClipStatus = clip;
      setStatus(el.queueStatus, message);
    };
    try {
      const audioBase64 = await blobToBase64(blob);
      const mimeType = (blob.type || 'audio/webm').split(';')[0].trim();
      const res = await fetch('/api/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioBase64, mimeType }),
        signal: session.signal,
      });
      const payload = await res.json().catch(() => null);
      if (session.signal.aborted || navigator.onLine === false) return;
      if (!res.ok || !payload?.ok) {
        report(res.status === 429
          ? 'Layanan transkripsi sedang penuh. Periksa antrean di layar loket.'
          : 'Transkripsi gagal. Periksa antrean di layar loket.');
        return;
      }
      report('Aktif melalui transkripsi Gemini AI.');
      if (!payload.text) return;
      onAiUsed?.();
      evaluateTranscript(payload.text);
    } catch {
      report('Koneksi transkripsi terputus. Periksa antrean di layar loket.');
    }
  };

  const startFallbackClipCycle = (session) => {
    if (session.signal.aborted) return;
    if (typeof MediaRecorder === 'undefined' || !sirenMonitor?.stream) {
      usingFallback = false;
      setStatus(el.queueStatus, 'Transkripsi tidak tersedia di browser ini. Periksa antrean di layar loket.');
      return;
    }
    if (fallbackTimer) clearTimeout(fallbackTimer);

    const stream = sirenMonitor.stream;
    const preferredMime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'].find((m) =>
      MediaRecorder.isTypeSupported?.(m),
    );
    const chunks = [];
    let recorder;
    try {
      recorder = preferredMime ? new MediaRecorder(stream, { mimeType: preferredMime }) : new MediaRecorder(stream);
      recorder.start();
    } catch {
      usingFallback = false;
      setStatus(el.queueStatus, 'Perekam suara tidak dapat dimulai. Periksa antrean di layar loket.');
      return;
    }

    speechFramesInClip = 0;
    fallbackRecorder = recorder;

    recorder.ondataavailable = (e) => {
      if (!session.signal.aborted && e.data?.size) chunks.push(e.data);
    };

    recorder.onstop = () => {
      if (session.signal.aborted || fallbackRecorder !== recorder) return;
      if (chunks.length && (speechFramesInClip >= 2 || !sirenMonitor.analysisActive)) {
        const mime = recorder.mimeType || chunks[0].type || 'audio/webm';
        transcribeFallbackClip(new Blob(chunks, { type: mime }), session);
      }
      startFallbackClipCycle(session);
    };

    recorder.onerror = () => {
      if (session.signal.aborted || fallbackRecorder !== recorder) return;
      clearTimeout(fallbackTimer);
      fallbackRecorder = null;
      usingFallback = false;
      setStatus(el.queueStatus, 'Perekam suara berhenti. Periksa antrean di layar loket.');
    };
    fallbackTimer = setTimeout(() => {
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
    }, FALLBACK_CHUNK_MS);
  };

  const startFallback = (session) => {
    if (session.signal.aborted) return;
    recognition = null;
    usingFallback = true;
    setQueueNetworkStatus();
    startFallbackClipCycle(session);
  };

  const startQueueMonitor = (session) => {
    if (!recognitionCtor) {
      startFallback(session);
      return;
    }

    let recognizer;
    try {
      recognizer = new recognitionCtor();
    } catch {
      startFallback(session);
      return;
    }
    recognition = recognizer;
    recognizer.lang = 'id-ID';
    recognizer.continuous = true;
    recognizer.interimResults = true;

    const isCurrent = () => !session.signal.aborted && recognition === recognizer;
    const start = () => {
      if (!isCurrent()) return;
      try {
        recognizer.start();
      } catch {
        startFallback(session);
      }
    };
    recognizer.onstart = () => {
      if (isCurrent()) setStatus(el.queueStatus, 'Aktif melalui pengenal suara browser.');
    };
    recognizer.onresult = (event) => {
      if (!isCurrent()) return;
      const results = [...event.results];
      // Evaluate recent results window so previous calls stay responsive.
      const recentSlice = results.slice(-3).map((r) => r[0].transcript).join(' ').trim();
      if (recentSlice) {
        onLocalUsed?.();
        evaluateTranscript(recentSlice);
      }
    };

    recognizer.onerror = (event) => {
      if (!isCurrent()) return;
      if (event.error === 'not-allowed') {
        recognition = null;
        setStatus(el.queueStatus, 'Izin pengenal suara ditolak. Periksa antrean di layar loket.');
      } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
        startFallback(session);
      }
    };

    recognizer.onend = () => {
      if (!isCurrent()) return;
      setStatus(el.queueStatus, 'Menyambungkan ulang pengenal suara.');
      if (restartTimer) clearTimeout(restartTimer);
      restartTimer = setTimeout(start, 350);
    };
    start();
  };

  el.listenBtn?.addEventListener('click', async () => {
    if (monitoring) return;
    const session = new AbortController();
    monitoring = session;
    clipSequence = 0;
    latestClipStatus = 0;
    lastQueueAlertAt = 0;
    lastQueueAlertCode = '';
    lastSirenAlertAt = 0;
    setStatus(el.queueStatus, 'Menunggu izin mikrofon.');
    setStatus(el.sirenMonitorText, 'Menunggu izin mikrofon.');

    if (el.listenBtn) {
      el.listenBtn.disabled = true;
      el.listenBtn.classList.remove('btn--primary');
    }
    if (el.stopBtn) el.stopBtn.disabled = false;
    let monitor;
    try {
      monitor = await startSirenMicMonitor({
        onAnalysisState: (active) => {
          if (!session.signal.aborted) setSirenAvailability(active);
        },
        onFrame: (frame) => {
          if (session.signal.aborted || !usingFallback) return;
          if (frame.rmsDb > -45 && frame.speechRatio >= 0.3) {
            speechFramesInClip += 1;
          }
        },
        onSiren: (decision) => {
          if (session.signal.aborted) return;
          const now = Date.now();
          if (now - lastSirenAlertAt < SIREN_COOLDOWN_MS) return;
          lastSirenAlertAt = now;
          renderSirenAlert({
            detailText: `Terdeteksi sinyal sirine atau alarm di sekitar ${decision.peakHz} Hz. Ikuti arahan petugas menuju jalur evakuasi terdekat.`,
          });
        },
      });
    } catch {
      if (!session.signal.aborted) stopMonitoring({
        queueText: 'Mikrofon tidak dapat diakses. Periksa antrean di layar loket.',
        sirenText: 'Mikrofon tidak dapat diakses.',
      });
      return;
    }

    if (session.signal.aborted) {
      monitor?.stop();
      return;
    }

    if (!monitor?.stream) {
      monitor?.stop();
      stopMonitoring({
        queueText: 'Mikrofon tidak tersedia di browser ini.',
        sirenText: 'Mikrofon tidak tersedia di browser ini.',
      });
      return;
    }

    sirenMonitor = monitor;
    for (const track of monitor.stream.getAudioTracks()) {
      track.addEventListener('ended', () => {
        if (!session.signal.aborted) stopMonitoring({
          queueText: 'Mikrofon terputus. Periksa antrean di layar loket.',
          sirenText: 'Mikrofon terputus.',
        });
      }, { once: true, signal: session.signal });
    }
    setSirenAvailability(monitor.analysisActive);
    setStatus(el.queueStatus, 'Memulai pengenal suara.');
    startQueueMonitor(session);

    const updateQueueConnection = () => {
      if (usingFallback) setQueueNetworkStatus();
    };
    window.addEventListener('online', updateQueueConnection, { signal: session.signal });
    window.addEventListener('offline', updateQueueConnection, { signal: session.signal });
  });

  el.stopBtn?.addEventListener('click', () => {
    stopMonitoring({ queueText: 'Dihentikan.', sirenText: 'Dihentikan.' });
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
