/**
 * Pure on-device frame quality and image sizing utilities for Mode 2 document scanning.
 */

export function resizeDimensions(width, height, maxSide = 1400) {
  if (!width || !height || width <= 0 || height <= 0) {
    return { width: 0, height: 0 };
  }
  const longest = Math.max(width, height);
  if (longest <= maxSide) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = maxSide / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Assess brightness, contrast, and p90 edge sharpness from an RGBA pixel buffer.
 */
export function assessFrameQuality(rgba, width, height) {
  if (!rgba || width < 16 || height < 16) {
    return {
      status: 'unready',
      ready: false,
      brightness: 0,
      contrast: 0,
      sharpness: 0,
      message: 'Menyiapkan pratinjau kamera.',
    };
  }

  const x0 = Math.max(1, Math.floor(width * 0.15));
  const x1 = Math.min(width - 2, Math.floor(width * 0.85));
  const y0 = Math.max(1, Math.floor(height * 0.15));
  const y1 = Math.min(height - 2, Math.floor(height * 0.85));
  const stride = Math.max(1, Math.floor(Math.min(x1 - x0, y1 - y0) / 72));

  const lumAt = (x, y) => {
    const idx = (y * width + x) * 4;
    return 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
  };

  let sum = 0;
  let sumSq = 0;
  let count = 0;
  const edges = [];

  for (let y = y0; y <= y1; y += stride) {
    for (let x = x0; x <= x1; x += stride) {
      const c = lumAt(x, y);
      sum += c;
      sumSq += c * c;
      count++;

      const lap = Math.abs(
        4 * c - lumAt(x - 1, y) - lumAt(x + 1, y) - lumAt(x, y - 1) - lumAt(x, y + 1),
      );
      edges.push(lap);
    }
  }

  if (count === 0) {
    return {
      status: 'unready',
      ready: false,
      brightness: 0,
      contrast: 0,
      sharpness: 0,
      message: 'Menyiapkan pratinjau kamera.',
    };
  }

  const brightness = sum / count;
  const variance = Math.max(0, sumSq / count - brightness * brightness);
  const contrast = Math.sqrt(variance);

  edges.sort((a, b) => a - b);
  const p90Index = Math.min(edges.length - 1, Math.floor(edges.length * 0.9));
  const sharpness = edges[p90Index] || 0;

  if (brightness < 48) {
    return {
      status: 'too-dark',
      ready: false,
      brightness: Math.round(brightness),
      contrast: Math.round(contrast),
      sharpness: Math.round(sharpness),
      message: 'Cahaya terlalu gelap. Arahkan ke tempat terang atau nyalakan lampu.',
    };
  }

  if (brightness > 236 && contrast < 20) {
    return {
      status: 'overexposed',
      ready: false,
      brightness: Math.round(brightness),
      contrast: Math.round(contrast),
      sharpness: Math.round(sharpness),
      message: 'Terlalu silau. Hindari pantulan cahaya langsung pada dokumen.',
    };
  }

  if (contrast < 16) {
    return {
      status: 'no-document',
      ready: false,
      brightness: Math.round(brightness),
      contrast: Math.round(contrast),
      sharpness: Math.round(sharpness),
      message: 'Dokumen belum terdeteksi jelas. Arahkan tulisan ke tengah bingkai.',
    };
  }

  if (sharpness < 36) {
    return {
      status: 'blurry',
      ready: false,
      brightness: Math.round(brightness),
      contrast: Math.round(contrast),
      sharpness: Math.round(sharpness),
      message: 'Gambar masih buram. Tahan kamera sebentar agar fokus.',
    };
  }

  return {
    status: 'ready',
    ready: true,
    brightness: Math.round(brightness),
    contrast: Math.round(contrast),
    sharpness: Math.round(sharpness),
    message: 'Posisi pas dan jelas. Siap memotret.',
  };
}

/**
 * Smooth consecutive ready frames and rate-limit spoken guidance prompts.
 */
export function createGuideTracker({
  requiredSteadyFrames = 2,
  speechCooldownMs = 4500,
} = {}) {
  let steadyCount = 0;
  let lastSpokenStatus = '';
  let lastSpokenAt = 0;

  return {
    reset() {
      steadyCount = 0;
      lastSpokenStatus = '';
      lastSpokenAt = 0;
    },
    step(assessment, now = Date.now()) {
      if (assessment.ready) {
        steadyCount += 1;
      } else {
        steadyCount = 0;
      }

      const shouldAutoCapture = steadyCount >= requiredSteadyFrames;
      const statusChanged = assessment.status !== lastSpokenStatus;
      const cooldownElapsed = now - lastSpokenAt >= speechCooldownMs;
      const shouldSpeak =
        assessment.status !== 'unready' && (statusChanged || cooldownElapsed) && !shouldAutoCapture;

      if (shouldSpeak) {
        lastSpokenStatus = assessment.status;
        lastSpokenAt = now;
      }

      return {
        steadyCount,
        shouldAutoCapture,
        shouldSpeak,
      };
    },
  };
}

export function captureVideoFrameSample(video, sampleCanvas) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;

  const target = resizeDimensions(vw, vh, 320);
  sampleCanvas.width = target.width;
  sampleCanvas.height = target.height;
  const ctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(video, 0, 0, target.width, target.height);
  const imgData = ctx.getImageData(0, 0, target.width, target.height);
  return assessFrameQuality(imgData.data, target.width, target.height);
}

export function captureSourceToJpeg(source, width, height, maxSide = 1400, quality = 0.85) {
  const target = resizeDimensions(width, height, maxSide);
  const canvas = document.createElement('canvas');
  canvas.width = target.width;
  canvas.height = target.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Kanvas browser tidak tersedia.');
  ctx.drawImage(source, 0, 0, target.width, target.height);
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  return {
    dataUrl,
    mimeType: 'image/jpeg',
    width: target.width,
    height: target.height,
  };
}

export async function imageFileToJpeg(file, maxSide = 1400, quality = 0.85) {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('File gambar tidak dapat dibaca.'));
      el.src = objectUrl;
    });
    return captureSourceToJpeg(img, img.naturalWidth, img.naturalHeight, maxSide, quality);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
