import { createSpeechController } from './speech.js';
import { initMode2 } from './vision/mode2-controller.js';
import { initMode1 } from './deaf/mode1-controller.js';

const STORAGE_KEY = 'jembatankata_prefs_v1';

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
        : 'Mode lokal siap (AI Gemini tersedia)';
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
  let mode1 = null;

  const showMode = (id, { updateHash = true, focus = true } = {}) => {
    const validId = modeIds.includes(id) ? id : null;
    if (homeSection) homeSection.hidden = Boolean(validId);
    if (backHomeBtn) backHomeBtn.hidden = !validId;
    if (validId !== 'vision') mode2?.stop();
    if (validId !== 'deaf') mode1?.stop();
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

  mode2 = initMode2({
    speech,
    onAiUsed: () => updateTrustMode('ai'),
    onLocalUsed: () => updateTrustMode('local'),
  });

  mode1 = initMode1({
    speech,
    onAiUsed: () => updateTrustMode('ai'),
    onLocalUsed: () => updateTrustMode('local'),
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
    mode1?.stop();
    mode2?.stop();
    speech.stop();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}
