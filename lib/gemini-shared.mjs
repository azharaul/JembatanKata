export function getModelCandidates(preferredModel, defaults) {
  const ordered = preferredModel ? [preferredModel, ...defaults] : [...defaults];
  return [...new Set(ordered.filter(Boolean))];
}

export function shouldFallbackModel(err) {
  const status = Number(err?.status ?? err?.statusCode ?? err?.code);
  const msg = String(err?.message || '').toLowerCase();
  return (
    status === 404 ||
    status === 503 ||
    status === 500 ||
    msg.includes('high demand') ||
    (msg.includes('model') && (msg.includes('not found') || msg.includes('not supported')))
  );
}

export function mapGeminiError(err, defaultCode, defaultMessage) {
  const errStatus = Number(err?.status || err?.statusCode || 500);
  if (errStatus === 401 || errStatus === 403) {
    return {
      ok: false,
      status: 502,
      errorCode: 'GEMINI_AUTH_ERROR',
      message: 'GEMINI_API_KEY ditolak atau tidak memiliki izin. Periksa kunci API Gemini Anda.',
    };
  }
  if (errStatus === 429) {
    return {
      ok: false,
      status: 429,
      errorCode: 'GEMINI_RATE_LIMIT',
      message: 'Batas permintaan Gemini API sedang penuh. Tunggu sebentar lalu coba lagi.',
    };
  }
  return {
    ok: false,
    status: 502,
    errorCode: defaultCode,
    message: defaultMessage,
  };
}
