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
    captureArea: document.getElementById('visionCaptureArea'),
    resultPlate: document.getElementById('visionResultPlate'),
    resultContent: document.getElementById('scanResultContent'),
    summaryHeading: document.getElementById('summaryHeading'),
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
    visionGreetingToggle: document.getElementById('visionGreetingToggle'),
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
    ocrDetails: document.getElementById('ocrDetails'),
    replaySummary: document.getElementById('replaySummary'),
    pauseSpeech: document.getElementById('pauseSpeech'),
    readOriginal: document.getElementById('readOriginal'),
    copyOcrBtn: document.getElementById('copyOcrBtn'),
    rescan: document.getElementById('rescan'),
  };

  if (!el.panel) return { stop: () => {} };

  const PLACEHOLDER_PREVIEW_SRC =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='640' height='480'%3E%3Crect width='100%25' height='100%25' fill='%23161b26'/%3E%3C/svg%3E";

  const sampleCanvas = document.createElement('canvas');
  const guideTracker = createGuideTracker({ requiredSteadyFrames: 2, speechCooldownMs: 4500 });

  let cameraStream = null;
  let openingCamera = false;
  let guideTimer = null;
  let demoTimer = null;
  let scanVersion = 0;
  let scanRequest = null;
  let isScanning = false;
  let activeSummary = '';
  let activeOriginalText = '';
  let lastSummarySpeechText = '';

  const setQualityState = (tone, message) => {
    el.qualityPlate.dataset.quality = tone;
    if (el.qualityText.textContent !== message) el.qualityText.textContent = message;
  };

  const setBusy = (busy) => {
    isScanning = busy;
    el.captureScanBtn.disabled = busy || !cameraStream;
    el.cameraBtn.disabled = busy || openingCamera;
    el.docFileInput.disabled = busy;
    el.scanDemo.disabled = busy;
    el.captureScanBtn.setAttribute('aria-busy', String(busy));
    el.scanDemo.setAttribute('aria-busy', String(busy));
  };

  const cancelScan = () => {
    scanVersion += 1;
    clearTimeout(demoTimer);
    demoTimer = null;
    scanRequest?.abort();
    scanRequest = null;
    if (openingCamera || isScanning) {
      openingCamera = false;
      setBusy(false);
    }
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
    el.captureArea.classList.remove('is-camera-active');
    el.camera.srcObject = null;
    el.camera.hidden = true;
    el.scannerBox.classList.remove('is-active');
    el.cameraBtn.textContent = 'Pindai dengan kamera';
    el.cameraBtn.classList.add('btn--primary');
    el.captureScanBtn.hidden = true;
    el.captureScanBtn.disabled = true;
    el.qualityPlate.hidden = true;
    if (el.capturedPreview.hidden) {
      el.scannerBox.hidden = true;
      el.scannerOverlay.hidden = false;
      el.cameraHint.textContent = 'Tempatkan dokumen di dalam bingkai';
      el.cameraSubhint.textContent = 'Kamera akan memotret otomatis saat gambar tajam.';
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

  const resetResult = () => {
    clearErrorAndWarning();
    activeSummary = '';
    activeOriginalText = '';
    lastSummarySpeechText = '';
    el.resultContent.hidden = true;
    el.summaryText.textContent = '';
    el.ocrOriginalText.textContent = '';
    el.ocrDetails.open = false;
    el.ocrDetails.hidden = true;
    el.docTypeBadge.hidden = true;
    el.clarityBadge.hidden = true;
    renderKeyDetails([]);
    for (const control of [el.replaySummary, el.pauseSpeech, el.readOriginal, el.copyOcrBtn]) {
      control.disabled = true;
    }
  };

  const resetPreview = () => {
    el.capturedPreview.hidden = true;
    el.capturedPreview.src = PLACEHOLDER_PREVIEW_SRC;
    el.scannerBox.hidden = true;
  };

  const beginScan = () => {
    cancelScan();
    stopCamera();
    speech.stop();
    resetPreview();
    resetResult();
    el.resultPlate.hidden = true;
    el.captureArea.hidden = false;
    el.scanStatus.textContent = 'Menyiapkan pemindaian.';
    if (el.panel.contains(document.activeElement)) el.scanStatus.focus({ preventScroll: true });
    setBusy(true);
    return scanVersion;
  };

  const showResultView = () => {
    el.resultPlate.hidden = false;
    el.captureArea.hidden = true;
    el.summaryHeading.focus();
  };

  const showCaptureView = () => {
    el.resultPlate.hidden = true;
    el.captureArea.hidden = false;
    el.cameraBtn.focus();
  };

  const showScanError = (message) => {
    resetResult();
    resetPreview();
    el.scanStatus.textContent = '';
    el.scanErrorBanner.textContent = message;
    el.scanErrorBanner.hidden = false;
    el.summaryHeading.textContent = 'Dokumen belum berhasil dipindai';
    el.summaryHeading.setAttribute('aria-describedby', 'scanErrorBanner');
    el.rescan.textContent = 'Coba lagi';
    showResultView();
  };

  const renderDocumentResult = (doc, { sample = false } = {}) => {
    clearErrorAndWarning();
    el.docTypeBadge.textContent = doc.docType || 'Dokumen';
    el.docTypeBadge.hidden = false;
    el.summaryHeading.textContent = sample ? 'Ringkasan contoh dokumen' : 'Ringkasan dokumen';
    el.summaryHeading.removeAttribute('aria-describedby');
    el.rescan.textContent = 'Pindai dokumen lain';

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

    activeSummary = String(doc.summary || '').trim();
    el.summaryText.textContent = activeSummary || 'Ringkasan tidak tersedia. Coba foto ulang jika teks kurang jelas.';
    renderKeyDetails(doc.keyDetails);

    activeOriginalText = String(doc.fullText || '').trim();
    el.ocrOriginalText.textContent = activeOriginalText;
    el.ocrDetails.hidden = !activeOriginalText;
    el.readOriginal.disabled = !activeOriginalText;
    el.copyOcrBtn.disabled = !activeSummary && !activeOriginalText;
    el.resultContent.hidden = false;
    el.scanStatus.textContent = '';

    showResultView();

    const spokenPrefix = doc.warning ? `Perhatian. ${doc.warning}. ` : '';
    lastSummarySpeechText = activeSummary ? `${spokenPrefix}${el.docTypeBadge.textContent}. ${activeSummary}` : '';
    el.replaySummary.disabled = !lastSummarySpeechText;
    el.pauseSpeech.disabled = !lastSummarySpeechText && !activeOriginalText;

    if (lastSummarySpeechText && el.autoReadToggle?.checked !== false) {
      speech.speak(lastSummarySpeechText);
    }
  };

  const showPreviewDataUrl = (dataUrl) => {
    el.scannerBox.hidden = false;
    el.capturedPreview.src = dataUrl;
    el.capturedPreview.hidden = false;
    el.scannerOverlay.hidden = true;
  };

  const analyzeImagePayload = async ({ dataUrl, mimeType }, version) => {
    const request = new AbortController();
    const deadline = setTimeout(() => request.abort(), 30_000);
    scanRequest = request;
    el.scanStatus.textContent = 'Sedang membaca dokumen dengan Gemini AI.';
    try {
      const response = await fetch('/api/analyze-document', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: request.signal,
        body: JSON.stringify({
          imageBase64: dataUrl,
          mimeType,
          detailLevel: el.detailModeToggle?.checked ? 'detail' : 'simple',
        }),
      });

      const payload = await response.json().catch(() => null);
      if (version !== scanVersion) return;
      if (!response.ok || !payload?.ok || !payload.result) {
        showScanError(payload?.message || 'Dokumen gagal dibaca. Pilih Coba lagi untuk mengambil foto baru.');
        return;
      }

      vibrate([70, 50, 70]);
      onAiUsed?.();
      renderDocumentResult(payload.result);
    } catch {
      if (version === scanVersion) {
        showScanError(request.signal.aborted
          ? 'Pemindaian terlalu lama. Pilih Coba lagi untuk memindai ulang.'
          : 'Koneksi terputus. Periksa internet, lalu pilih Coba lagi.');
      }
    } finally {
      clearTimeout(deadline);
      if (version === scanVersion) {
        scanRequest = null;
        setBusy(false);
      }
    }
  };

  const captureFromCameraAndAnalyze = async () => {
    if (!cameraStream || isScanning) return;
    if (!el.camera.videoWidth || !el.camera.videoHeight) {
      el.scanStatus.textContent = 'Kamera masih memuat gambar. Tunggu sebentar.';
      return;
    }

    let shot;
    try {
      shot = captureSourceToJpeg(el.camera, el.camera.videoWidth, el.camera.videoHeight, 1400, 0.85);
    } catch {
      beginScan();
      showScanError('Foto gagal diambil. Pilih Coba lagi untuk membuka kembali kamera.');
      setBusy(false);
      return;
    }
    const version = beginScan();
    showPreviewDataUrl(shot.dataUrl);
    await analyzeImagePayload(shot, version);
  };

  const handleImageFile = async (file) => {
    if (!file || isScanning) return;
    const version = beginScan();
    if (!file.type.startsWith('image/')) {
      showScanError('Berkas yang dipilih bukan gambar. Pilih Coba lagi, lalu pilih foto JPG, PNG, atau WebP.');
      setBusy(false);
      return;
    }
    try {
      el.scanStatus.textContent = 'Menyiapkan gambar dokumen...';
      const shot = await imageFileToJpeg(file, 1400, 0.85);
      if (version !== scanVersion) return;
      showPreviewDataUrl(shot.dataUrl);
      await analyzeImagePayload(shot, version);
    } catch (err) {
      if (version === scanVersion) {
        showScanError(err.message || 'Gambar gagal diproses. Pilih Coba lagi untuk memilih foto lain.');
        setBusy(false);
      }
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
      if (step.shouldAutoCapture && el.autoCaptureToggle?.checked !== false) {
        await captureFromCameraAndAnalyze();
        return;
      }

      const useVoice = el.voiceGuideToggle?.checked !== false;
      if (!useVoice) el.qualityPlate.setAttribute('aria-live', 'polite');
      if (step.shouldSpeak && useVoice) {
        const stream = cameraStream;
        const spoken = await speech.speak(assessment.message, { interrupt: false, preferAi: false });
        if (cameraStream !== stream || !stream) return;
        el.qualityPlate.setAttribute('aria-live', spoken ? 'off' : 'polite');
      }
      setQualityState(tone, assessment.message);
    }, 700);
  };

  el.cameraBtn.addEventListener('click', async () => {
    if (isScanning || openingCamera) return;
    clearErrorAndWarning();
    if (cameraStream) {
      stopCamera();
      el.scanStatus.textContent = 'Kamera dimatikan.';
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      const msg = 'Kamera langsung tidak didukung di browser ini. Gunakan tombol Pilih foto dokumen.';
      el.scanStatus.textContent = msg;
      return;
    }

    resetPreview();
    const version = ++scanVersion;
    openingCamera = true;
    el.cameraBtn.disabled = true;
    el.scanStatus.textContent = 'Menunggu izin kamera.';
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } },
        audio: false,
      });
      if (version !== scanVersion) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      cameraStream = stream;
      el.captureArea.classList.add('is-camera-active');
      el.scannerBox.hidden = false;
      el.scannerBox.classList.add('is-active');
      el.camera.srcObject = cameraStream;
      el.camera.hidden = false;
      el.scannerOverlay.hidden = true;
      el.cameraBtn.textContent = 'Matikan kamera';
      el.cameraBtn.classList.remove('btn--primary');
      el.captureScanBtn.hidden = false;
      el.captureScanBtn.disabled = false;
      el.qualityPlate.setAttribute('aria-live', el.voiceGuideToggle?.checked !== false ? 'off' : 'polite');
      setQualityState('idle', 'Kamera aktif. Arahkan dokumen ke bingkai.');
      el.scanStatus.textContent = '';
      el.qualityPlate.hidden = false;
      el.captureScanBtn.focus({ preventScroll: true });
      el.qualityPlate.scrollIntoView({ block: 'start' });
      startQualityLoop();
    } catch {
      if (version !== scanVersion) return;
      stopCamera();
      el.scanStatus.textContent = 'Kamera tidak dapat diakses. Izinkan kamera atau pilih foto dokumen.';
    } finally {
      if (version === scanVersion) {
        openingCamera = false;
        el.cameraBtn.disabled = isScanning;
        if (!cameraStream) el.cameraBtn.focus();
      }
    }
  });

  el.scannerBox.addEventListener('click', () => {
    if (cameraStream && !isScanning) captureFromCameraAndAnalyze();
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
    const version = beginScan();
    onLocalUsed?.();
    const selected = SAMPLE_DOCS[el.sampleSelect.value] || SAMPLE_DOCS.appointment;
    demoTimer = setTimeout(() => {
      if (version !== scanVersion) return;
      demoTimer = null;
      setBusy(false);
      vibrate([70, 50, 70]);
      renderDocumentResult(selected, { sample: true });
    }, 600);
  });

  el.replaySummary.addEventListener('click', async () => {
    if (!lastSummarySpeechText) return;
    const version = scanVersion;
    el.scanStatus.textContent = 'Menyiapkan suara Bahasa Indonesia...';
    const ok = await speech.speak(lastSummarySpeechText);
    if (version !== scanVersion) return;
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
    if (!activeOriginalText) return;
    const version = scanVersion;
    el.scanStatus.textContent = 'Menyiapkan suara teks lengkap...';
    const ok = await speech.speak(activeOriginalText);
    if (version !== scanVersion) return;
    el.scanStatus.textContent = ok
      ? 'Membacakan teks lengkap dokumen.'
      : 'Suara Bahasa Indonesia belum tersedia. Periksa koneksi internet.';
  });

  el.copyOcrBtn.addEventListener('click', async () => {
    const text = [activeSummary, activeOriginalText].filter(Boolean).join('\n\n');
    if (!text) return;
    if (!navigator.clipboard?.writeText) {
      el.scanStatus.textContent = 'Salin otomatis tidak didukung browser ini.';
      return;
    }
    const version = scanVersion;
    try {
      await navigator.clipboard.writeText(text);
      if (version === scanVersion) el.scanStatus.textContent = 'Hasil dokumen disalin ke papan klip.';
    } catch {
      if (version === scanVersion) el.scanStatus.textContent = 'Gagal menyalin teks.';
    }
  });

  el.rescan.addEventListener('click', () => {
    cancelScan();
    stopCamera();
    speech.stop();
    resetResult();
    resetPreview();
    el.scanStatus.textContent = 'Pilih pindai dengan kamera atau pilih foto dari galeri.';
    showCaptureView();
  });

  return {
    onOpen: () => {
      if (el.visionGreetingToggle?.checked) {
        speech.speak(
          'Mode pemindai dokumen aktif. Pilih Pindai dengan kamera atau Pilih foto dokumen.',
          { interrupt: false, preferAi: false },
        );
      }
    },
    stop: () => {
      const working = openingCamera || cameraStream || isScanning;
      cancelScan();
      stopCamera();
      if (!el.panel.hidden) speech.stop();
      if (working) {
        resetPreview();
        el.scanStatus.textContent = 'Pilih pindai dengan kamera atau pilih foto dari galeri.';
      }
    },
  };
}
