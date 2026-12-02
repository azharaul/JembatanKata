import { createSpeechController } from './speech.js';
import { initMode2 } from './vision/mode2-controller.js';

const STORAGE_KEY = 'jembatankata_prefs_v1';

const DEAF_DEMOS = {
  clinic: {
    original:
      'Silakan melakukan verifikasi kepesertaan terlebih dahulu, kemudian mengambil nomor antrean untuk pemeriksaan di poliklinik penyakit dalam. Mohon siapkan kartu identitas dan kartu BPJS.',
    simple:
      'Periksa KTP dan kartu BPJS Anda. Ambil nomor antrean untuk berobat di Poli Penyakit Dalam.',
    unclear: true,
  },
  station: {
    original:
      'Perhatian kepada seluruh penumpang kereta api tujuan Yogyakarta, keberangkatan yang semula dijadwalkan pukul 14.20 mengalami keterlambatan sekitar lima belas menit. Penumpang dipersilakan menunggu di peron tiga.',
    simple:
      'Kereta ke Yogyakarta terlambat sekitar 15 menit. Kereta berangkat dari peron 3. Mohon menunggu.',
    unclear: false,
  },
};

function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}

function savePrefs(patch) {
  try {
    const next = { ...loadPrefs(), ...patch };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors in private browsing.
  }
}

function vibrate(pattern) {
  try {
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
    navigator.vibrate?.(pattern);
  } catch {
    // Ignore unsupported vibration.
  }
}

function initApp() {
  const trustModeLabel = document.getElementById('trustModeLabel');
  const speech = createSpeechController();

  const updateTrustMode = (mode) => {
    if (!trustModeLabel) return;
    trustModeLabel.textContent =
      mode === 'ai'
        ? 'Gemini AI aktif (pemrosesan tanpa simpan)'
        : 'Mode lokal siap (pemindai Gemini tersedia)';
  };

  // Settings dialog
  const settingsDialog = document.getElementById('settingsDialog');
  const openSettingsBtn = document.getElementById('openSettingsBtn');
  const closeSettingsBtn = document.getElementById('closeSettingsBtn');

  openSettingsBtn?.addEventListener('click', () => {
    if (typeof settingsDialog?.showModal === 'function') {
      settingsDialog.showModal();
    } else {
      settingsDialog?.setAttribute('open', '');
    }
  });

  closeSettingsBtn?.addEventListener('click', () => {
    if (typeof settingsDialog?.close === 'function') {
      settingsDialog.close();
    } else {
      settingsDialog?.removeAttribute('open');
    }
    openSettingsBtn?.focus();
  });

  settingsDialog?.addEventListener('click', (e) => {
    if (e.target === settingsDialog && typeof settingsDialog.close === 'function') {
      settingsDialog.close();
    }
  });

  // Accessibility Preferences: text size, high contrast, speech rate
  const prefs = loadPrefs();
  const applyTextSize = (size) => {
    document.body.classList.remove('large', 'xlarge');
    if (size === 'large' || size === 'xlarge') {
      document.body.classList.add(size);
    }
    document.querySelectorAll('[data-size]').forEach((btn) => {
      const active = btn.dataset.size === size;
      btn.setAttribute('aria-pressed', String(active));
    });
  };

  const applyContrast = (high) => {
    document.body.classList.toggle('high-contrast', Boolean(high));
    const btn = document.getElementById('contrastBtn');
    if (btn) {
      btn.setAttribute('aria-pressed', String(Boolean(high)));
      btn.textContent = high ? 'Nonaktifkan kontras tinggi' : 'Aktifkan kontras tinggi';
    }
  };

  const applyRate = (rate) => {
    speech.setRate(rate);
    document.querySelectorAll('[data-rate]').forEach((btn) => {
      const active = Number(btn.dataset.rate) === Number(rate);
      btn.setAttribute('aria-pressed', String(active));
    });
  };

  applyTextSize(prefs.textSize || 'normal');
  applyContrast(Boolean(prefs.highContrast));
  applyRate(prefs.speechRate || 1);

  document.querySelectorAll('[data-size]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const size = btn.dataset.size || 'normal';
      applyTextSize(size);
      savePrefs({ textSize: size });
    });
  });

  document.getElementById('contrastBtn')?.addEventListener('click', () => {
    const next = !document.body.classList.contains('high-contrast');
    applyContrast(next);
    savePrefs({ highContrast: next });
  });

  document.querySelectorAll('[data-rate]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rate = Number(btn.dataset.rate || 1);
      applyRate(rate);
      savePrefs({ speechRate: rate });
      speech.speak('Kecepatan suara diperbarui.');
    });
  });

  // Navigation & URL hash state
  const modeIds = ['vision', 'deaf', 'alerts'];
  const homeSection = document.getElementById('home');
  const backHomeBtn = document.getElementById('backHomeBtn');
  const panels = modeIds.map((id) => document.getElementById(id)).filter(Boolean);
  const prefersReduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let mode2 = null;

  const showMode = (id, { updateHash = true, focus = true } = {}) => {
    const validId = modeIds.includes(id) ? id : null;
    if (homeSection) homeSection.hidden = Boolean(validId);
    if (backHomeBtn) backHomeBtn.hidden = !validId;
    if (validId !== 'vision') mode2?.stop();
    panels.forEach((p) => {
      p.hidden = p.id !== validId;
    });

    if (updateHash) {
      const nextHash = validId ? `#${validId}` : '#home';
      if (window.location.hash !== nextHash) {
        history.replaceState(null, '', nextHash);
      }
    }

    if (focus) {
      if (!validId) {
        window.scrollTo({ top: 0, behavior: prefersReduced() ? 'auto' : 'smooth' });
        document.getElementById('welcome')?.focus({ preventScroll: true });
      } else {
        const panel = document.getElementById(validId);
        panel?.scrollIntoView({ behavior: prefersReduced() ? 'auto' : 'smooth', block: 'start' });
        panel?.querySelector('h2')?.focus({ preventScroll: true });
      }
    }
  };

  document.querySelectorAll('[data-open]').forEach((btn) => {
    btn.addEventListener('click', () => showMode(btn.dataset.open));
  });
  document.querySelectorAll('[data-home]').forEach((btn) => {
    btn.addEventListener('click', () => showMode(null));
  });

  // Keyboard shortcuts for fast switching
  document.addEventListener('keydown', (e) => {
    if (e.altKey && e.key === '1') {
      e.preventDefault();
      showMode('vision');
    } else if (e.altKey && e.key === '2') {
      e.preventDefault();
      showMode('deaf');
    } else if (e.altKey && e.key === '3') {
      e.preventDefault();
      showMode('alerts');
    } else if (e.key === 'Escape' && !settingsDialog?.open && homeSection?.hidden) {
      showMode(null);
    }
  });

  const initialHash = window.location.hash.replace('#', '');
  if (modeIds.includes(initialHash)) {
    showMode(initialHash, { updateHash: false, focus: false });
  } else {
    showMode(null, { updateHash: false, focus: false });
  }

  // Mode 2 (now option 01): Gemini Vision OCR & Guided Document Scanner
  mode2 = initMode2({
    speech,
    onAiUsed: () => updateTrustMode('ai'),
    onLocalUsed: () => updateTrustMode('local'),
  });

  // Mode 1 (option 02): Deaf / Hard-of-hearing assistant
  const recognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
  const transcriptEl = document.getElementById('transcript');
  const comparisonEl = document.getElementById('comparison');
  const originalTextEl = document.getElementById('originalText');
  const simpleTextEl = document.getElementById('simpleText');
  const unclearBadge = document.getElementById('unclearBadge');
  const micStatus = document.getElementById('micStatus');
  const micDot = document.getElementById('micDot');
  const listenBtn = document.getElementById('listenBtn');
  const stopListenBtn = document.getElementById('stopListen');
  const noiseToggle = document.getElementById('noiseToggle');
  const simplifyToggle = document.getElementById('simplifyToggle');
  const isolationEl = document.getElementById('isolation');
  const replyText = document.getElementById('replyText');
  const speakStatus = document.getElementById('speakStatus');

  let recognition = null;
  if (recognitionCtor) {
    recognition = new recognitionCtor();
    recognition.lang = 'id-ID';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      transcriptEl.textContent = [...event.results].map((r) => r[0].transcript).join(' ');
      comparisonEl.hidden = true;
      unclearBadge.hidden = true;
    };
    recognition.onerror = (event) => {
      micStatus.textContent =
        event.error === 'not-allowed'
          ? 'Izin mikrofon ditolak. Gunakan contoh percakapan.'
          : `Transkripsi berhenti: ${event.error}`;
      micDot?.classList.remove('on');
      stopListenBtn.disabled = true;
    };
    recognition.onend = () => {
      micStatus.textContent = 'Mikrofon belum aktif';
      micDot?.classList.remove('on');
      stopListenBtn.disabled = true;
    };
  }

  listenBtn?.addEventListener('click', () => {
    if (!recognition) {
      micStatus.textContent = 'Web Speech API tidak didukung browser ini. Gunakan contoh.';
      return;
    }
    try {
      recognition.start();
      stopListenBtn.disabled = false;
      micStatus.textContent = 'Mendengarkan dalam Bahasa Indonesia';
      micDot?.classList.add('on');
    } catch {
      micStatus.textContent = 'Mikrofon sedang aktif atau tidak tersedia.';
    }
  });

  stopListenBtn?.addEventListener('click', () => recognition?.stop());

  document.querySelectorAll('[data-sim]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const demo = DEAF_DEMOS[btn.dataset.sim];
      if (!demo) return;
      transcriptEl.textContent = demo.original;
      originalTextEl.textContent = demo.original;
      simpleTextEl.textContent = demo.simple;
      comparisonEl.hidden = !simplifyToggle.checked;
      unclearBadge.hidden = !demo.unclear;
      micStatus.textContent = 'Contoh percakapan aktif. Mikrofon tidak digunakan.';
      isolationEl.textContent = noiseToggle.checked
        ? 'Isolasi suara petugas aktif (simulasi).'
        : 'Isolasi suara petugas nonaktif.';
      transcriptEl.focus({ preventScroll: true });
    });
  });

  noiseToggle?.addEventListener('change', (e) => {
    isolationEl.textContent = e.target.checked
      ? 'Isolasi suara petugas aktif (simulasi).'
      : 'Isolasi suara petugas nonaktif.';
  });

  simplifyToggle?.addEventListener('change', (e) => {
    comparisonEl.hidden = !e.target.checked || !originalTextEl.textContent;
  });

  document.querySelectorAll('[data-phrase]').forEach((btn) => {
    btn.addEventListener('click', () => {
      replyText.value = btn.dataset.phrase || '';
      replyText.removeAttribute('aria-invalid');
    });
  });

  document.getElementById('speakReply')?.addEventListener('click', async () => {
    const text = replyText.value.trim();
    if (!text) {
      replyText.setAttribute('aria-invalid', 'true');
      speakStatus.textContent = 'Tulis atau pilih frasa balasan terlebih dahulu.';
      replyText.focus();
      return;
    }
    replyText.removeAttribute('aria-invalid');
    speakStatus.textContent = 'Menyiapkan suara Bahasa Indonesia...';
    const ok = await speech.speak(text);
    speakStatus.textContent = ok
      ? 'Membacakan balasan dalam Bahasa Indonesia.'
      : 'Suara Bahasa Indonesia tidak tersedia saat offline tanpa paket suara perangkat.';
  });

  document.getElementById('rotateBtn')?.addEventListener('click', (e) => {
    const rotated = !document.body.classList.contains('rotated');
    document.body.classList.toggle('rotated', rotated);
    e.currentTarget.setAttribute('aria-pressed', String(rotated));
    e.currentTarget.textContent = rotated ? 'Kembalikan layar' : 'Putar layar 180 derajat';
  });

  // Mode 3: Queue & Siren alerts
  const queueInput = document.getElementById('queueInput');
  const alertScreen = document.getElementById('alertScreen');
  const focusAlert = () => {
    alertScreen.scrollIntoView({ behavior: prefersReduced() ? 'auto' : 'smooth', block: 'center' });
    alertScreen.focus({ preventScroll: true });
  };

  document.getElementById('queueDemo')?.addEventListener('click', () => {
    const number = queueInput.value.trim().toUpperCase() || 'A-024';
    alertScreen.classList.remove('is-urgent');
    alertScreen.classList.add('is-called');
    alertScreen.replaceChildren();
    const h3 = document.createElement('h3');
    h3.textContent = 'Nomor antrean Anda dipanggil';
    const p = document.createElement('p');
    p.textContent = 'Silakan menuju loket pelayanan sekarang.';
    const num = document.createElement('div');
    num.className = 'queue-number';
    num.textContent = number;
    alertScreen.append(h3, p, num);
    focusAlert();
    vibrate([180, 100, 180, 100, 350]);
    speech.speak(`Nomor antrean ${number}, silakan menuju loket pelayanan.`);
  });

  document.getElementById('sirenDemo')?.addEventListener('click', () => {
    alertScreen.classList.remove('is-called');
    alertScreen.classList.add('is-urgent');
    alertScreen.replaceChildren();
    const h3 = document.createElement('h3');
    h3.textContent = 'Peringatan darurat';
    const p = document.createElement('p');
    p.textContent = 'Simulasi sirine aktif. Ikuti arahan petugas menuju jalur evakuasi terdekat.';
    alertScreen.append(h3, p);
    focusAlert();
    vibrate([500, 200, 500, 200, 900]);
    speech.speak('Peringatan darurat. Ikuti arahan petugas dan menuju jalur evakuasi terdekat.');
  });

  document.getElementById('clearAlert')?.addEventListener('click', () => {
    alertScreen.classList.remove('is-urgent', 'is-called');
    alertScreen.replaceChildren();
    const h3 = document.createElement('h3');
    h3.textContent = 'Siap memantau';
    const p = document.createElement('p');
    p.textContent = 'Panggilan antrean atau peringatan sirine akan tampil di sini.';
    alertScreen.append(h3, p);
    vibrate(0);
    speech.stop();
  });

  window.addEventListener('pagehide', () => {
    recognition?.stop();
    mode2.stop();
    speech.stop();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}
