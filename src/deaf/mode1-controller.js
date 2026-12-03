import { blobToBase64, startMicAudioMonitor } from '../audio/noise-monitor.js';

const DEAF_DEMOS = {
  clinic: {
    original:
      'Silakan melakukan verifikasi kepesertaan terlebih dahulu, kemudian mengambil nomor antrean untuk pemeriksaan di poliklinik penyakit dalam. Mohon siapkan kartu identitas dan kartu BPJS.',
    simple: 'Periksa KTP dan kartu BPJS Anda, lalu ambil nomor antrean untuk Poli Penyakit Dalam.',
    actionPoints: ['Siapkan KTP dan kartu BPJS', 'Ambil nomor antrean Poli Penyakit Dalam'],
    unclear: true,
    unclearReason: 'Contoh kondisi suara kurang jelas: pastikan ulang nomor loket ke petugas.',
  },
  station: {
    original:
      'Perhatian kepada seluruh penumpang kereta api tujuan Yogyakarta, keberangkatan yang semula dijadwalkan pukul 14.20 mengalami keterlambatan sekitar lima belas menit. Penumpang dipersilakan menunggu di peron tiga.',
    simple: 'Kereta ke Yogyakarta terlambat sekitar 15 menit dan berangkat dari peron 3.',
    actionPoints: ['Tunggu di peron 3', 'Perkiraan terlambat 15 menit'],
    unclear: false,
    unclearReason: '',
  },
};

export function initMode1({ speech, onAiUsed, onLocalUsed }) {
  const el = {
    panel: document.getElementById('deaf'),
    transcript: document.getElementById('transcript'),
    comparison: document.getElementById('comparison'),
    originalText: document.getElementById('originalText'),
    simpleText: document.getElementById('simpleText'),
    actionPointsList: document.getElementById('actionPointsList'),
    simplifyStatus: document.getElementById('simplifyStatus'),
    unclearBadge: document.getElementById('unclearBadge'),
    micStatus: document.getElementById('micStatus'),
    micDot: document.getElementById('micDot'),
    listenBtn: document.getElementById('listenBtn'),
    stopListenBtn: document.getElementById('stopListen'),
    noiseToggle: document.getElementById('noiseToggle'),
    simplifyToggle: document.getElementById('simplifyToggle'),
    isolation: document.getElementById('isolation'),
    replyText: document.getElementById('replyText'),
    speakReply: document.getElementById('speakReply'),
    showReply: document.getElementById('showReply'),
    replyDialog: document.getElementById('replyDialog'),
    replyDialogTitle: document.getElementById('replyDialogTitle'),
    displayedReply: document.getElementById('displayedReply'),
    speakStatus: document.getElementById('speakStatus'),
  };

  if (!el.panel) return { stop: () => {} };

  const recognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;

  let recognition = null;
  let audioMonitor = null;
  let mediaRecorder = null;
  let recordedChunks = [];
  let isListening = false;
  let simplifyTimer = null;
  let simplifyAbort = null;
  let lastSimplifiedSource = '';
  let noiseUnclear = false;
  let confidenceUnclear = false;
  let aiUnclearReason = '';

  const updateUnclearBanner = () => {
    const active = noiseUnclear || confidenceUnclear || Boolean(aiUnclearReason);
    el.unclearBadge.hidden = !active;
    if (!active) return;

    if (aiUnclearReason) {
      el.unclearBadge.textContent = aiUnclearReason;
    } else if (noiseUnclear) {
      el.unclearBadge.textContent =
        'Suara sekitar bising. Minta petugas mendekat atau bicara sedikit lebih pelan.';
    } else {
      el.unclearBadge.textContent = 'Ucapan terdengar kurang jelas. Minta petugas mengulang perlahan.';
    }
  };

  const renderActionPoints = (points) => {
    if (!el.actionPointsList) return;
    el.actionPointsList.replaceChildren();
    if (!Array.isArray(points) || points.length === 0) {
      el.actionPointsList.hidden = true;
      return;
    }
    for (const point of points) {
      const li = document.createElement('li');
      li.textContent = point;
      el.actionPointsList.append(li);
    }
    el.actionPointsList.hidden = false;
  };

  const renderSimplification = ({ original, simple, actionPoints, statusText }) => {
    el.originalText.textContent = original;
    el.simpleText.textContent = simple;
    renderActionPoints(actionPoints);
    if (el.simplifyStatus) {
      el.simplifyStatus.textContent = statusText || '';
    }
    el.comparison.hidden = !el.simplifyToggle.checked || !original;
  };

  const runAiSimplify = async (rawText) => {
    const clean = String(rawText || '').trim();
    if (!clean || !el.simplifyToggle.checked || clean === lastSimplifiedSource) return;

    simplifyAbort?.abort();
    simplifyAbort = new AbortController();
    el.originalText.textContent = clean;
    el.comparison.hidden = false;
    el.simpleText.textContent = 'Menyederhanakan ucapan petugas dengan Gemini AI...';
    renderActionPoints([]);
    if (el.simplifyStatus) {
      el.simplifyStatus.textContent = 'Memproses versi ringkas...';
    }

    try {
      const res = await fetch('/api/simplify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: clean }),
        signal: simplifyAbort.signal,
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.ok) {
        el.simpleText.textContent = clean;
        if (el.simplifyStatus) {
          el.simplifyStatus.textContent =
            payload?.message || 'Menampilkan ucapan asli (penyederhanaan AI tidak tersedia).';
        }
        return;
      }

      lastSimplifiedSource = clean;
      onAiUsed?.();
      const result = payload.result;
      aiUnclearReason = result.unclear
        ? result.unclearReason || 'Ucapan belum lengkap. Minta petugas mengulang perlahan.'
        : '';
      updateUnclearBanner();
      renderSimplification({
        original: clean,
        simple: result.simpleText,
        actionPoints: result.actionPoints,
        statusText: `Diringkas otomatis oleh Gemini AI (${payload.model}).`,
      });
    } catch (err) {
      if (err?.name === 'AbortError') return;
      el.simpleText.textContent = clean;
      if (el.simplifyStatus) {
        el.simplifyStatus.textContent = 'Menampilkan ucapan asli karena server AI tidak terhubung.';
      }
    }
  };

  const scheduleSimplify = (text, delayMs = 850) => {
    if (simplifyTimer) clearTimeout(simplifyTimer);
    simplifyTimer = setTimeout(() => {
      runAiSimplify(text);
    }, delayMs);
  };

  const transcribeRecordedBlob = async (blob) => {
    if (!blob || blob.size < 256) {
      el.micStatus.textContent = 'Tidak ada suara yang terekam.';
      return;
    }

    el.micStatus.textContent = 'Mengenali ucapan Bahasa Indonesia dengan Gemini AI...';
    try {
      const audioBase64 = await blobToBase64(blob);
      const mimeType = (blob.type || 'audio/webm').split(';')[0].trim();
      const res = await fetch('/api/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioBase64, mimeType }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.ok) {
        el.micStatus.textContent =
          payload?.message || 'Transkripsi suara gagal. Periksa koneksi internet.';
        return;
      }

      onAiUsed?.();
      const text = String(payload.text || '').trim();
      if (!text) {
        el.micStatus.textContent = 'Suara belum terdengar jelas. Silakan coba lagi.';
        aiUnclearReason = 'Ucapan tidak tertangkap jelas. Minta petugas mengulang lebih dekat.';
        updateUnclearBanner();
        return;
      }

      el.transcript.textContent = text;
      el.micStatus.textContent = `Transkrip selesai (${payload.model}).`;
      if (el.simplifyToggle.checked) {
        await runAiSimplify(text);
      }
    } catch {
      el.micStatus.textContent = 'Koneksi terputus saat mentranskripsikan suara.';
    }
  };

  const stopListening = () => {
    isListening = false;
    el.listenBtn.disabled = false;
    el.listenBtn.classList.add('btn--primary');
    el.stopListenBtn.disabled = true;
    el.micDot?.classList.remove('on');

    if (recognition) {
      try {
        recognition.stop();
      } catch {
        // Ignore already-stopped recognition.
      }
    }

    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      mediaRecorder.stop();
    } else if (audioMonitor) {
      audioMonitor.stop();
      audioMonitor = null;
    }

    if (el.noiseToggle.checked) {
      el.isolation.textContent = 'Peredam bising Web Audio siap saat mikrofon aktif.';
    }
  };

  const startMonitorIfAllowed = async () => {
    try {
      audioMonitor = await startMicAudioMonitor({
        useNoiseFilter: el.noiseToggle.checked,
        onClarity: (clarity) => {
          noiseUnclear = clarity.unclear;
          updateUnclearBanner();
          if (el.noiseToggle.checked) {
            el.isolation.textContent =
              clarity.status === 'noisy'
                ? `Filter bising aktif, suara sekitar masih ramai (SNR ${clarity.snrDb} dB).`
                : 'Peredam bising Web Audio aktif (300-3400 Hz).';
          }
        },
      });
    } catch {
      audioMonitor = null;
    }
  };

  const startFallbackRecorder = async () => {
    await startMonitorIfAllowed();
    if (!audioMonitor?.stream || typeof MediaRecorder === 'undefined') {
      el.micStatus.textContent = 'Mikrofon atau perekam audio tidak tersedia di browser ini.';
      stopListening();
      return;
    }

    recordedChunks = [];
    const preferredMime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'].find((m) =>
      MediaRecorder.isTypeSupported?.(m),
    );
    mediaRecorder = preferredMime
      ? new MediaRecorder(audioMonitor.stream, { mimeType: preferredMime })
      : new MediaRecorder(audioMonitor.stream);

    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) recordedChunks.push(e.data);
    };
    mediaRecorder.onstop = async () => {
      const mime = mediaRecorder?.mimeType || 'audio/webm';
      const blob = new Blob(recordedChunks, { type: mime });
      recordedChunks = [];
      audioMonitor?.stop();
      audioMonitor = null;
      mediaRecorder = null;
      await transcribeRecordedBlob(blob);
    };

    mediaRecorder.start();
    el.micStatus.textContent = 'Merekam suara petugas... Tekan Hentikan mikrofon saat selesai.';
  };

  if (recognitionCtor) {
    recognition = new recognitionCtor();
    recognition.lang = 'id-ID';
    recognition.continuous = true;
    recognition.interimResults = true;

    recognition.onresult = (event) => {
      const results = [...event.results];
      const fullText = results.map((r) => r[0].transcript).join(' ').trim();
      const latest = results[results.length - 1];
      const confidence = latest?.[0]?.confidence;
      confidenceUnclear = Boolean(latest?.isFinal && confidence > 0 && confidence < 0.65);

      el.transcript.textContent = fullText || 'Mendengarkan...';
      updateUnclearBanner();

      if (latest?.isFinal && fullText && el.simplifyToggle.checked) {
        scheduleSimplify(fullText, 750);
      }
    };

    recognition.onerror = async (event) => {
      if (event.error === 'not-allowed') {
        el.micStatus.textContent = 'Izin mikrofon ditolak. Gunakan contoh percakapan di bawah.';
        stopListening();
        return;
      }
      if (event.error === 'network' || event.error === 'service-not-allowed') {
        // Switch automatically to Gemini Audio Transcribe fallback when browser STT service fails.
        recognition = null;
        await startFallbackRecorder();
        return;
      }
      el.micStatus.textContent = `Transkripsi berhenti: ${event.error}`;
      stopListening();
    };

    recognition.onend = () => {
      if (!isListening) {
        el.micDot?.classList.remove('on');
        el.stopListenBtn.disabled = true;
        el.listenBtn.disabled = false;
        el.listenBtn.classList.add('btn--primary');
      }
    };
  }

  el.listenBtn.addEventListener('click', async () => {
    if (isListening) return;
    isListening = true;
    noiseUnclear = false;
    confidenceUnclear = false;
    aiUnclearReason = '';
    lastSimplifiedSource = '';
    updateUnclearBanner();

    el.listenBtn.disabled = true;
    el.listenBtn.classList.remove('btn--primary');
    el.stopListenBtn.disabled = false;
    el.micDot?.classList.add('on');

    if (recognition) {
      try {
        await startMonitorIfAllowed();
        recognition.start();
        el.micStatus.textContent = 'Mendengarkan suara petugas dalam Bahasa Indonesia...';
      } catch {
        el.micStatus.textContent = 'Beralih ke mode rekaman Gemini AI...';
        await startFallbackRecorder();
      }
    } else {
      await startFallbackRecorder();
    }
  });

  el.stopListenBtn.addEventListener('click', () => {
    stopListening();
    if (!mediaRecorder) {
      el.micStatus.textContent = 'Mikrofon dihentikan.';
    }
  });

  document.querySelectorAll('[data-sim]').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopListening();
      onLocalUsed?.();
      const demo = DEAF_DEMOS[btn.dataset.sim];
      if (!demo) return;
      noiseUnclear = false;
      confidenceUnclear = false;
      aiUnclearReason = demo.unclear ? demo.unclearReason : '';
      lastSimplifiedSource = demo.original;
      el.transcript.textContent = demo.original;
      updateUnclearBanner();
      renderSimplification({
        original: demo.original,
        simple: demo.simple,
        actionPoints: demo.actionPoints,
        statusText: 'Contoh percakapan offline.',
      });
      el.micStatus.textContent = 'Contoh percakapan aktif. Mikrofon tidak digunakan.';
      el.transcript.focus({ preventScroll: true });
    });
  });

  el.noiseToggle.addEventListener('change', (e) => {
    const enabled = e.target.checked;
    audioMonitor?.setNoiseFilter(enabled);
    el.isolation.textContent = enabled
      ? 'Peredam bising Web Audio aktif (300-3400 Hz).'
      : 'Peredam bising nonaktif.';
  });

  el.simplifyToggle.addEventListener('change', (e) => {
    if (!e.target.checked) {
      el.comparison.hidden = true;
      return;
    }
    const current = el.transcript.textContent.trim();
    if (
      current &&
      current !== 'Teks ucapan petugas akan tampil besar di sini.' &&
      current !== lastSimplifiedSource
    ) {
      runAiSimplify(current);
    } else if (el.originalText.textContent) {
      el.comparison.hidden = false;
    }
  });

  document.querySelectorAll('[data-phrase]').forEach((btn) => {
    btn.addEventListener('click', () => {
      el.replyText.value = btn.dataset.phrase || '';
      el.replyText.removeAttribute('aria-invalid');
      el.speakStatus.textContent = '';
    });
  });

  el.replyText.addEventListener('input', () => {
    el.replyText.removeAttribute('aria-invalid');
    el.speakStatus.textContent = '';
  });

  const getReply = () => {
    const text = el.replyText.value.trim();
    if (!text) {
      el.replyText.setAttribute('aria-invalid', 'true');
      el.speakStatus.textContent = 'Tulis atau pilih frasa balasan terlebih dahulu.';
      el.replyText.focus();
      return '';
    }
    el.replyText.removeAttribute('aria-invalid');
    return text;
  };

  el.showReply.addEventListener('click', () => {
    const text = getReply();
    if (!text || el.replyDialog.open) return;
    el.speakStatus.textContent = '';
    el.displayedReply.textContent = text;
    el.replyDialog.showModal();
    el.replyDialogTitle.focus();
  });

  el.replyDialog.addEventListener('close', () => {
    el.displayedReply.textContent = '';
    if (!el.panel.hidden) el.showReply.focus();
  });

  el.speakReply.addEventListener('click', async () => {
    const text = getReply();
    if (!text) return;
    el.speakStatus.textContent = 'Menyiapkan suara Bahasa Indonesia...';
    const ok = await speech.speak(text);
    el.speakStatus.textContent = ok
      ? 'Membacakan balasan dalam Bahasa Indonesia.'
      : 'Suara tidak tersedia. Anda bisa memilih Tampilkan ke petugas.';
  });

  return {
    stop: () => {
      if (simplifyTimer) clearTimeout(simplifyTimer);
      simplifyAbort?.abort();
      stopListening();
      if (el.replyDialog.open) el.replyDialog.close();
    },
  };
}
