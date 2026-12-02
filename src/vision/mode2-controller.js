import {
  captureSourceToJpeg,
  captureVideoFrameSample,
  createGuideTracker,
  imageFileToJpeg,
} from './camera-guide.js';

const SAMPLE_DOCS = {
  appointment: {
    docType: 'Surat Jadwal Kontrol Rumah Sakit',
    clarity: 'clear',
    summary:
      'Jadwal kontrol Anda adalah Selasa, 15 Desember 2026, pukul 09.30 di Poli Jantung lantai 2. Datang 30 menit lebih awal dan bawa KTP, kartu BPJS, serta hasil pemeriksaan sebelumnya.',
    keyDetails: [
      { label: 'Hari & Tanggal', value: 'Selasa, 15 Desember 2026' },
      { label: 'Jam Layanan', value: '09.30 WIB (daftar 30 menit sebelumnya)' },
      { label: 'Poliklinik', value: 'Poli Jantung, Lantai 2' },
      { label: 'Dokumen Wajib', value: 'KTP, Kartu BPJS Kesehatan, hasil pemeriksaan penunjang' },
    ],
    warning: '',
    fullText:
      'RUMAH SAKIT UMUM DAERAH: SURAT KETERANGAN KONTROL. Pasien diminta hadir kembali pada hari Selasa, 15 Desember 2026, pukul 09.30 WIB di Poliklinik Jantung, lantai 2. Harap melakukan registrasi di loket rawat jalan paling lambat 30 menit sebelum jadwal. Dokumen yang wajib dibawa: kartu identitas, kartu BPJS Kesehatan, dan hasil pemeriksaan penunjang sebelumnya. Apabila berhalangan hadir, silakan menghubungi bagian pendaftaran untuk penjadwalan ulang.',
  },
  registration: {
    docType: 'Formulir Pendaftaran Loket',
    clarity: 'clear',
    summary:
      'Untuk mendaftar, siapkan nama lengkap sesuai KTP, tanggal lahir, alamat, nomor telepon aktif, dan kartu BPJS bila ada. Setelah diisi lengkap, serahkan formulir dan fotokopi identitas ke petugas loket.',
    keyDetails: [
      { label: 'Data Diisi', value: 'Nama lengkap, tempat tanggal lahir, alamat, nomor telepon, tujuan kunjungan' },
      { label: 'Lampiran', value: 'Fotokopi kartu identitas dan kartu JKN/BPJS bila tersedia' },
      { label: 'Langkah Akhir', value: 'Serahkan formulir ke petugas loket untuk nomor antrean' },
    ],
    warning: '',
    fullText:
      'FORMULIR PENDAFTARAN PENGUNJUNG: Isi data dengan lengkap dan jelas meliputi nama sesuai identitas, tempat dan tanggal lahir, alamat domisili, nomor telepon aktif, tujuan kunjungan, serta nomor peserta Jaminan Kesehatan Nasional apabila tersedia. Lampirkan fotokopi kartu identitas dan kartu peserta. Serahkan formulir kepada petugas loket untuk proses verifikasi dan penerbitan nomor antrean.',
  },
};

function vibrate(pattern) {
  try {
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
    navigator.vibrate?.(pattern);
  } catch {
    // Ignore unsupported vibration hardware.
  }
}

export function initMode2({ speech, onAiUsed, onLocalUsed }) {
  const el = {
    panel: document.getElementById('vision'),
    cameraBtn: document.getElementById('cameraBtn'),
    captureScanBtn: document.getElementById('captureScanBtn'),
    docFileInput: document.getElementById('docFileInput'),
    scannerBox: document.getElementById('scannerBox'),
    camera: document.getElementById('camera'),
    capturedPreview: document.getElementById('capturedPreview'),
    cameraHint: document.getElementById('cameraHint'),
    cameraSubhint: document.getElementById('cameraSubhint'),
    scannerOverlay: document.getElementById('scannerOverlay'),
    qualityPlate: document.getElementById('qualityPlate'),
    qualityText: document.getElementById('qualityText'),
    voiceGuideToggle: document.getElementById('voiceGuideToggle'),
    autoCaptureToggle: document.getElementById('autoCaptureToggle'),
    autoReadToggle: document.getElementById('autoReadToggle'),
    detailModeToggle: document.getElementById('detailModeToggle'),
    sampleSelect: document.getElementById('sampleSelect'),
    scanDemo: document.getElementById('scanDemo'),
    scanStatus: document.getElementById('scanStatus'),
    docTypeBadge: document.getElementById('docTypeBadge'),
    clarityBadge: document.getElementById('clarityBadge'),
    scanWarningBanner: document.getElementById('scanWarningBanner'),
    scanErrorBanner: document.getElementById('scanErrorBanner'),
    summaryText: document.getElementById('summaryText'),
    keyDetailsList: document.getElementById('keyDetailsList'),
    ocrOriginalText: document.getElementById('ocrOriginalText'),
    replaySummary: document.getElementById('replaySummary'),
    pauseSpeech: document.getElementById('pauseSpeech'),
    readOriginal: document.getElementById('readOriginal'),
    copyOcrBtn: document.getElementById('copyOcrBtn'),
    rescan: document.getElementById('rescan'),
  };

  if (!el.panel) return { stop: () => {} };

  const sampleCanvas = document.createElement('canvas');
  const guideTracker = createGuideTracker({ requiredSteadyFrames: 2, speechCooldownMs: 4500 });

  let cameraStream = null;
  let guideTimer = null;
  let demoTimers = [];
  let isScanning = false;
  let activeOriginalText = '';
  let lastSummarySpeechText = '';

  const PLACEHOLDER_PREVIEW_SRC =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='640' height='480'%3E%3Crect width='100%25' height='100%25' fill='%23161b26'/%3E%3C/svg%3E";

  const clearDemoTimers = () => {
    demoTimers.forEach((id) => clearTimeout(id));
    demoTimers = [];
  };

  const setQualityState = (tone, message) => {
    el.qualityPlate.dataset.quality = tone;
    el.qualityText.textContent = message;
  };

  const setBusy = (busy) => {
    isScanning = busy;
    el.captureScanBtn.disabled = busy || !cameraStream;
    el.scanDemo.disabled = busy;
    el.captureScanBtn.setAttribute('aria-busy', String(busy));
    el.scanDemo.setAttribute('aria-busy', String(busy));
  };

  const stopCamera = () => {
    if (guideTimer) {
      clearInterval(guideTimer);
      guideTimer = null;
    }
    guideTracker.reset();
    if (cameraStream) {
      cameraStream.getTracks().forEach((track) => track.stop());
      cameraStream = null;
    }
    el.camera.srcObject = null;
    el.camera.hidden = true;
    el.cameraBtn.textContent = 'Aktifkan kamera';
    el.cameraBtn.setAttribute('aria-pressed', 'false');
    el.captureScanBtn.disabled = true;
    if (el.capturedPreview.hidden) {
      el.scannerOverlay.hidden = false;
      el.cameraHint.textContent = 'Tempatkan dokumen di dalam bingkai';
      el.cameraSubhint.textContent = 'Kamera atau unggah foto dokumen';
    }
  };

  const clearErrorAndWarning = () => {
    el.scanErrorBanner.hidden = true;
    el.scanErrorBanner.textContent = '';
    el.scanWarningBanner.hidden = true;
    el.scanWarningBanner.textContent = '';
  };

  const renderKeyDetails = (details) => {
    el.keyDetailsList.replaceChildren();
    if (!Array.isArray(details) || details.length === 0) {
      el.keyDetailsList.hidden = true;
      return;
    }
    for (const item of details) {
      const row = document.createElement('div');
      row.className = 'detail-list-row';
      const dt = document.createElement('dt');
      dt.textContent = item.label;
      const dd = document.createElement('dd');
      dd.textContent = item.value;
      row.append(dt, dd);
      el.keyDetailsList.append(row);
    }
    el.keyDetailsList.hidden = false;
  };

  const renderDocumentResult = (doc, sourceLabel) => {
    clearErrorAndWarning();
    el.docTypeBadge.textContent = doc.docType || 'Dokumen';

    const clarityMap = {
      clear: { label: 'Terbaca jelas', cls: 'status-chip status-chip--live' },
      partial: { label: 'Sebagian buram', cls: 'status-chip status-chip--warn' },
      unreadable: { label: 'Sulit dibaca', cls: 'status-chip status-chip--warn' },
    };
    const clarityInfo = clarityMap[doc.clarity] || clarityMap.clear;
    el.clarityBadge.textContent = clarityInfo.label;
    el.clarityBadge.className = clarityInfo.cls;
    el.clarityBadge.hidden = false;

    if (doc.warning) {
      el.scanWarningBanner.textContent = doc.warning;
      el.scanWarningBanner.hidden = false;
    }

    el.summaryText.textContent =
      doc.summary || 'Dokumen tidak menghasilkan ringkasan. Coba foto ulang di tempat lebih terang.';
    renderKeyDetails(doc.keyDetails);

    activeOriginalText = doc.fullText || doc.summary || '';
    el.ocrOriginalText.textContent = activeOriginalText || 'Belum ada transkripsi teks.';
    el.scanStatus.textContent = sourceLabel;

    const spokenPrefix = doc.warning ? `Perhatian. ${doc.warning}. ` : '';
    lastSummarySpeechText = `${spokenPrefix}${doc.docType}. ${el.summaryText.textContent}`;

    if (el.autoReadToggle.checked) {
      speech.speak(lastSummarySpeechText);
    }
  };

  const showPreviewDataUrl = (dataUrl) => {
    el.capturedPreview.src = dataUrl;
    el.capturedPreview.hidden = false;
    el.scannerOverlay.hidden = true;
  };

  const analyzeImagePayload = async ({ dataUrl, mimeType }, sourceLabel) => {
    if (isScanning) return;
    clearDemoTimers();
    clearErrorAndWarning();
    setBusy(true);
    setQualityState('idle', 'Mengirim gambar ke Gemini AI untuk dibaca...');
    el.scanStatus.textContent = 'Sedang menganalisis isi dokumen dengan Gemini AI...';

    if (el.voiceGuideToggle.checked) {
      speech.speak('Memotret selesai. Sedang membaca isi dokumen.', { interrupt: true, preferAi: false });
    }

    try {
      const response = await fetch('/api/analyze-document', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: dataUrl,
          mimeType,
          detailLevel: el.detailModeToggle.checked ? 'detail' : 'simple',
        }),
      });

      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        const msg =
          payload?.message ||
          'Gagal menganalisis dokumen di server Gemini API. Coba lagi atau gunakan contoh dokumen.';
        el.scanErrorBanner.textContent = msg;
        el.scanErrorBanner.hidden = false;
        setQualityState('error', msg);
        el.scanStatus.textContent = 'Pemindaian gagal. Periksa pesan panduan di hasil.';
        if (el.autoReadToggle.checked) {
          speech.speak(msg);
        }
        return;
      }

      vibrate([70, 50, 70]);
      onAiUsed?.();
      const result = payload.result;
      setQualityState(
        result.clarity === 'clear' ? 'ready' : 'warning',
        result.clarity === 'clear'
          ? `Dokumen terbaca jelas oleh Gemini (${payload.model}).`
          : result.warning || 'Sebagian teks buram. Periksa ulang atau foto lebih dekat.',
      );
      renderDocumentResult(result, `${sourceLabel} (${payload.model})`);
    } catch {
      const offlineMsg =
        'Koneksi ke server Gemini API terputus. Periksa internet Anda atau gunakan Contoh Dokumen untuk demo offline.';
      el.scanErrorBanner.textContent = offlineMsg;
      el.scanErrorBanner.hidden = false;
      setQualityState('error', offlineMsg);
      el.scanStatus.textContent = 'Tidak terhubung ke server.';
      if (el.autoReadToggle.checked) {
        speech.speak(offlineMsg);
      }
    } finally {
      setBusy(false);
    }
  };

  const captureFromCameraAndAnalyze = async () => {
    if (!cameraStream || isScanning) return;
    if (!el.camera.videoWidth || !el.camera.videoHeight) {
      el.scanStatus.textContent = 'Kamera masih memuat gambar. Tunggu sebentar.';
      return;
    }

    const shot = captureSourceToJpeg(
      el.camera,
      el.camera.videoWidth,
      el.camera.videoHeight,
      1400,
      0.85,
    );
    stopCamera();
    showPreviewDataUrl(shot.dataUrl);
    await analyzeImagePayload(shot, 'Hasil pindai kamera via Gemini AI');
  };

  const handleImageFile = async (file) => {
    if (!file || isScanning) return;
    if (!file.type.startsWith('image/')) {
      el.scanErrorBanner.textContent = 'File yang dipilih bukan gambar. Pilih foto dokumen JPG, PNG, atau WebP.';
      el.scanErrorBanner.hidden = false;
      return;
    }
    stopCamera();
    try {
      el.scanStatus.textContent = 'Menyiapkan gambar dokumen...';
      const shot = await imageFileToJpeg(file, 1400, 0.85);
      showPreviewDataUrl(shot.dataUrl);
      await analyzeImagePayload(shot, 'Hasil pindai foto via Gemini AI');
    } catch (err) {
      el.scanErrorBanner.textContent = err.message || 'Gambar gagal diproses.';
      el.scanErrorBanner.hidden = false;
    }
  };

  const startQualityLoop = () => {
    if (guideTimer) clearInterval(guideTimer);
    guideTracker.reset();

    guideTimer = setInterval(async () => {
      if (!cameraStream || isScanning) return;
      const assessment = captureVideoFrameSample(el.camera, sampleCanvas);
      if (!assessment) return;

      const step = guideTracker.step(assessment, Date.now());
      const tone = assessment.ready
        ? 'ready'
        : assessment.status === 'too-dark' || assessment.status === 'overexposed'
          ? 'warning'
          : 'idle';
      setQualityState(tone, assessment.message);

      if (step.shouldAutoCapture && el.autoCaptureToggle.checked) {
        setQualityState('ready', 'Posisi pas dan tajam. Memotret otomatis...');
        await captureFromCameraAndAnalyze();
        return;
      }

      if (step.shouldSpeak && el.voiceGuideToggle.checked) {
        speech.speak(assessment.message, { interrupt: false, preferAi: false });
      }
    }, 700);
  };

  el.cameraBtn.addEventListener('click', async () => {
    clearDemoTimers();
    clearErrorAndWarning();
    if (cameraStream) {
      stopCamera();
      setQualityState('idle', 'Kamera dimatikan.');
      el.scanStatus.textContent = 'Kamera dimatikan.';
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      const msg = 'Kamera tidak didukung di browser ini. Anda bisa mengunggah foto dokumen atau memakai contoh.';
      setQualityState('error', msg);
      el.scanStatus.textContent = msg;
      return;
    }

    try {
      el.capturedPreview.hidden = true;
      el.capturedPreview.src = PLACEHOLDER_PREVIEW_SRC;
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } },
        audio: false,
      });
      el.camera.srcObject = cameraStream;
      el.camera.hidden = false;
      el.scannerOverlay.hidden = true;
      el.cameraBtn.textContent = 'Matikan kamera';
      el.cameraBtn.setAttribute('aria-pressed', 'true');
      el.captureScanBtn.disabled = false;
      setQualityState('idle', 'Kamera aktif. Arahkan dokumen ke tengah bingkai.');
      el.scanStatus.textContent = 'Kamera aktif. Tekan Potret dan pindai kapan saja, atau tunggu potret otomatis.';
      if (el.voiceGuideToggle.checked) {
        speech.speak('Kamera aktif. Arahkan kamera ke dokumen.', { interrupt: true, preferAi: false });
      }
      startQualityLoop();
    } catch {
      const msg = 'Kamera tidak dapat diakses. Berikan izin kamera di browser atau unggah foto dokumen.';
      setQualityState('error', msg);
      el.scanStatus.textContent = msg;
      if (el.voiceGuideToggle.checked) speech.speak(msg, { preferAi: false });
    }
  });

  el.captureScanBtn.addEventListener('click', captureFromCameraAndAnalyze);

  el.docFileInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleImageFile(file);
    e.target.value = '';
  });

  el.scannerBox.addEventListener('dragover', (e) => {
    e.preventDefault();
    el.scannerBox.classList.add('is-dragover');
  });
  el.scannerBox.addEventListener('dragleave', () => {
    el.scannerBox.classList.remove('is-dragover');
  });
  el.scannerBox.addEventListener('drop', (e) => {
    e.preventDefault();
    el.scannerBox.classList.remove('is-dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) handleImageFile(file);
  });

  document.addEventListener('paste', (e) => {
    if (el.panel.hidden) return;
    const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
    const file = item?.getAsFile();
    if (file) handleImageFile(file);
  });

  el.scanDemo.addEventListener('click', () => {
    if (isScanning) return;
    clearDemoTimers();
    clearErrorAndWarning();
    stopCamera();
    onLocalUsed?.();
    const selected = SAMPLE_DOCS[el.sampleSelect.value] || SAMPLE_DOCS.appointment;
    el.summaryText.textContent = `Memindai contoh ${selected.docType}...`;
    el.scanStatus.textContent = 'Menjalankan simulasi pemindaian offline...';
    setQualityState('idle', 'Simulasi contoh dokumen tanpa koneksi server.');
    if (el.autoReadToggle.checked) {
      speech.speak('Menjalankan contoh pemindaian dokumen.');
    }

    demoTimers.push(
      setTimeout(() => {
        vibrate([70, 50, 70]);
        setQualityState('ready', 'Contoh dokumen selesai dibaca secara lokal.');
        renderDocumentResult(selected, 'Hasil contoh dokumen offline');
      }, 900),
    );
  });

  el.replaySummary.addEventListener('click', async () => {
    el.scanStatus.textContent = 'Menyiapkan suara Bahasa Indonesia...';
    const textToRead = lastSummarySpeechText || el.summaryText.textContent;
    const ok = await speech.speak(textToRead);
    el.scanStatus.textContent = ok
      ? 'Membacakan ringkasan dalam Bahasa Indonesia.'
      : 'Suara Bahasa Indonesia belum tersedia. Periksa koneksi internet.';
  });

  el.pauseSpeech.addEventListener('click', () => {
    const state = speech.togglePause();
    if (state === 'idle') {
      el.scanStatus.textContent = 'Belum ada bacaan yang sedang diputar.';
    } else if (state === 'paused') {
      el.scanStatus.textContent = 'Bacaan dijeda.';
    } else if (state === 'resumed') {
      el.scanStatus.textContent = 'Melanjutkan bacaan suara.';
    }
  });

  el.readOriginal.addEventListener('click', async () => {
    const fallback = SAMPLE_DOCS[el.sampleSelect.value]?.fullText || '';
    const text = activeOriginalText || fallback;
    if (!text) {
      el.scanStatus.textContent = 'Belum ada teks lengkap untuk dibacakan.';
      return;
    }
    el.scanStatus.textContent = 'Menyiapkan suara teks lengkap...';
    const ok = await speech.speak(text);
    el.scanStatus.textContent = ok
      ? 'Membacakan teks lengkap dokumen.'
      : 'Suara Bahasa Indonesia belum tersedia. Periksa koneksi internet.';
  });

  el.copyOcrBtn.addEventListener('click', async () => {
    const text = [el.summaryText.textContent, activeOriginalText].filter(Boolean).join('\n\n');
    if (!text || !navigator.clipboard?.writeText) {
      el.scanStatus.textContent = 'Salin otomatis tidak didukung browser ini.';
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      el.scanStatus.textContent = 'Ringkasan dan teks dokumen disalin ke papan klip.';
    } catch {
      el.scanStatus.textContent = 'Gagal menyalin teks.';
    }
  });

  el.rescan.addEventListener('click', () => {
    clearDemoTimers();
    clearErrorAndWarning();
    speech.stop();
    activeOriginalText = '';
    lastSummarySpeechText = '';
    el.capturedPreview.hidden = true;
    el.capturedPreview.src = PLACEHOLDER_PREVIEW_SRC;
    el.scannerOverlay.hidden = false;
    el.docTypeBadge.textContent = 'Siap memindai';
    el.clarityBadge.hidden = true;
    el.keyDetailsList.hidden = true;
    el.keyDetailsList.replaceChildren();
    el.summaryText.textContent =
      'Aktifkan kamera, unggah foto dokumen, atau pilih contoh di samping untuk mulai memindai.';
    el.ocrOriginalText.textContent = 'Belum ada teks yang dipindai.';
    el.scanStatus.textContent = 'Siap memindai dokumen baru.';
    setQualityState('idle', 'Pilih kamera, unggah foto, atau contoh dokumen.');
  });

  return {
    stop: () => {
      clearDemoTimers();
      stopCamera();
    },
  };
}
