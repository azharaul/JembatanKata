import { GoogleGenAI } from '@google/genai';

export const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
]);

export const MAX_BASE64_LENGTH = 4_200_000;

export const DEFAULT_MODEL_CANDIDATES = [
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
];

export const SYSTEM_INSTRUCTION = [
  'Anda adalah JembatanKata AI, asisten pembaca dokumen ruang publik di Indonesia untuk penyandang tunanetra, low-vision, dan tunarungu.',
  'Tugas Anda adalah membaca isi dokumen pada gambar dan menyajikannya ulang dengan bahasa Indonesia yang sangat jelas, tenang, ringkas, dan mudah dipahami saat didengarkan melalui pembaca layar atau dibaca cepat.',
  'Aturan ketepatan wajib:',
  '1. Baca HANYA teks dan angka yang benar-benar terlihat pada gambar. JANGAN PERNAH menebak, mengarang, atau melengkapi tanggal, jam, nomor loket, nomor antrean, nama dokter, dosis obat, atau nominal biaya jika bagian itu buram, terpotong, atau tertutup.',
  '2. Jika bagian penting buram atau terpotong, atur clarity ke "partial" (atau "unreadable" bila hampir semua teks tak terbaca), jelaskan bagian yang perlu difoto ulang di field warning, dan sarankan mengonfirmasi ke petugas.',
  '3. Tulis summary dalam 2 sampai 4 kalimat aktif yang langsung menyebut jenis dokumen, tujuan/tindakan utama, waktu/tempat jika ada, dan hal yang perlu disiapkan.',
  '4. Jelaskan istilah medis atau birokrasi yang rumit secara singkat dengan bahasa sehari-hari.',
  '5. Isi keyDetails hanya dengan poin nyata yang tertulis di dokumen (misalnya: Tanggal, Jam, Lokasi atau Loket, Nomor Antrean, Syarat Dokumen, Tindakan). Jika tidak ada, kosongkan array.',
].join('\n');

export const DOCUMENT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    readable: {
      type: 'boolean',
      description: 'True jika dokumen dapat dibaca sebagian atau seluruhnya, false jika tidak terbaca.',
    },
    clarity: {
      type: 'string',
      enum: ['clear', 'partial', 'unreadable'],
      description: 'Tingkat keterbacaan dokumen: clear, partial, atau unreadable.',
    },
    docType: {
      type: 'string',
      description: 'Jenis dokumen dalam bahasa Indonesia singkat, misalnya Surat Kontrol Rumah Sakit.',
    },
    summary: {
      type: 'string',
      description: 'Ringkasan jelas berbahasa Indonesia untuk dibacakan dengan suara.',
    },
    keyDetails: {
      type: 'array',
      description: 'Daftar poin penting yang benar-benar tertera pada dokumen.',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          value: { type: 'string' },
        },
        required: ['label', 'value'],
      },
    },
    warning: {
      type: 'string',
      description: 'Peringatan jika ada bagian buram, terpotong, atau perlu konfirmasi petugas. Kosongkan jika jelas.',
    },
    fullText: {
      type: 'string',
      description: 'Transkripsi teks lengkap yang terlihat pada dokumen apa adanya.',
    },
  },
  required: ['readable', 'clarity', 'docType', 'summary', 'keyDetails', 'warning', 'fullText'],
};

/**
 * Strip optional data URL prefix and validate incoming scan payload.
 * @param {unknown} body
 */
export function parseAnalyzeRequest(body) {
  if (!body || typeof body !== 'object') {
    return {
      ok: false,
      status: 400,
      errorCode: 'INVALID_BODY',
      message: 'Permintaan tidak valid. Kirim gambar dokumen dalam format JSON.',
    };
  }

  const rawImage = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
  let mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
  let base64 = rawImage;

  const dataUrlMatch = /^data:([^;]+);base64,(.+)$/is.exec(rawImage);
  if (dataUrlMatch) {
    if (!mimeType) mimeType = dataUrlMatch[1].trim().toLowerCase();
    base64 = dataUrlMatch[2].replace(/\s+/g, '');
  } else {
    base64 = rawImage.replace(/\s+/g, '');
  }

  if (!mimeType) mimeType = 'image/jpeg';

  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    return {
      ok: false,
      status: 400,
      errorCode: 'UNSUPPORTED_MIME',
      message: 'Format gambar harus JPEG, PNG, WebP, atau HEIC.',
    };
  }

  if (!base64 || base64.length < 64) {
    return {
      ok: false,
      status: 400,
      errorCode: 'EMPTY_IMAGE',
      message: 'Gambar dokumen kosong. Ambil foto atau pilih gambar terlebih dahulu.',
    };
  }

  if (base64.length > MAX_BASE64_LENGTH) {
    return {
      ok: false,
      status: 413,
      errorCode: 'IMAGE_TOO_LARGE',
      message: 'Ukuran gambar terlalu besar. Gunakan foto di bawah 3 MB.',
    };
  }

  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4 !== 0) {
    return {
      ok: false,
      status: 400,
      errorCode: 'INVALID_BASE64',
      message: 'Data gambar tidak valid dan tidak dapat diproses.',
    };
  }

  const detailLevel = body.detailLevel === 'detail' ? 'detail' : 'simple';

  return {
    ok: true,
    data: {
      imageBase64: base64,
      mimeType,
      detailLevel,
    },
  };
}

function getModelCandidates(preferredModel) {
  const ordered = preferredModel
    ? [preferredModel, ...DEFAULT_MODEL_CANDIDATES]
    : [...DEFAULT_MODEL_CANDIDATES];
  return [...new Set(ordered.filter(Boolean))];
}

function shouldFallbackModel(err) {
  const status = Number(err?.status ?? err?.statusCode ?? err?.code);
  const msg = String(err?.message || '').toLowerCase();
  return (
    status === 404 ||
    status === 503 ||
    status === 500 ||
    (msg.includes('model') && (msg.includes('not found') || msg.includes('not supported'))) ||
    msg.includes('high demand')
  );
}

function normalizeModelOutput(parsed) {
  const clarityValues = new Set(['clear', 'partial', 'unreadable']);
  const clarity = clarityValues.has(parsed?.clarity)
    ? parsed.clarity
    : parsed?.readable === false
      ? 'unreadable'
      : 'clear';

  const keyDetails = Array.isArray(parsed?.keyDetails)
    ? parsed.keyDetails
        .filter((item) => item && typeof item.label === 'string' && typeof item.value === 'string')
        .map((item) => ({ label: item.label.trim(), value: item.value.trim() }))
        .filter((item) => item.label && item.value)
    : [];

  return {
    readable: Boolean(parsed?.readable ?? clarity !== 'unreadable'),
    clarity,
    docType: String(parsed?.docType || 'Dokumen').trim(),
    summary: String(parsed?.summary || '').trim(),
    keyDetails,
    warning: String(parsed?.warning || '').trim(),
    fullText: String(parsed?.fullText || '').trim(),
  };
}

/**
 * Analyze a document image using the Gemini Interactions API with store: false.
 */
export async function analyzeDocumentWithGemini(
  { imageBase64, mimeType, detailLevel = 'simple' },
  {
    apiKey = process.env.GEMINI_API_KEY,
    model = process.env.GEMINI_MODEL,
    clientFactory = (key) => new GoogleGenAI({ apiKey: key }),
  } = {},
) {
  if (!apiKey || !apiKey.trim()) {
    return {
      ok: false,
      status: 503,
      errorCode: 'MISSING_API_KEY',
      message:
        'Kunci Gemini API (GEMINI_API_KEY) belum diatur di server. Tambahkan ke .env.local atau pengaturan Vercel, atau gunakan Contoh Dokumen untuk mencoba offline.',
    };
  }

  const ai = clientFactory(apiKey.trim());
  const promptText =
    detailLevel === 'detail'
      ? 'Baca dokumen pada gambar ini dengan teliti. Berikan ringkasan jelas, semua poin penting yang terbaca, serta transkripsi teks lengkapnya sesuai aturan.'
      : 'Pindai dokumen pada gambar ini untuk dibacakan ke pengguna. Berikan ringkasan inti dalam bahasa Indonesia yang sederhana, poin tindakan utama, dan teks lengkap yang terlihat.';

  const candidates = getModelCandidates(model);
  let lastError = null;

  for (const candidateModel of candidates) {
    try {
      const interaction = await ai.interactions.create(
        {
          model: candidateModel,
          store: false,
          system_instruction: SYSTEM_INSTRUCTION,
          input: [
            {
              type: 'user_input',
              content: [
                {
                  type: 'image',
                  data: imageBase64,
                  mime_type: mimeType,
                },
                {
                  type: 'text',
                  text: promptText,
                },
              ],
            },
          ],
          generation_config: {
            temperature: 0.1,
          },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: DOCUMENT_JSON_SCHEMA,
          },
        },
        {
          timeout_ms: 12000,
          retries: { strategy: 'none' },
        },
      );

      const rawText = typeof interaction?.output_text === 'string' ? interaction.output_text.trim() : '';
      if (!rawText) {
        return {
          ok: false,
          status: 502,
          errorCode: 'EMPTY_RESPONSE',
          message: 'Gemini tidak mengembalikan hasil pembacaan. Coba foto ulang dokumen dengan cahaya lebih baik.',
        };
      }

      let parsed;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return {
          ok: false,
          status: 502,
          errorCode: 'INVALID_AI_JSON',
          message: 'Format jawaban AI tidak lengkap. Silakan coba pindai ulang.',
        };
      }

      return {
        ok: true,
        status: 200,
        model: candidateModel,
        result: normalizeModelOutput(parsed),
      };
    } catch (err) {
      lastError = err;
      if (shouldFallbackModel(err)) {
        continue;
      }
      break;
    }
  }

  const errStatus = Number(lastError?.status || lastError?.statusCode || 500);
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
      message: 'Batas permintaan Gemini API sedang penuh. Tunggu sebentar lalu coba pindai lagi.',
    };
  }

  return {
    ok: false,
    status: 502,
    errorCode: 'GEMINI_REQUEST_FAILED',
    message: 'Gagal memproses gambar di Gemini API. Periksa koneksi internet lalu coba lagi.',
  };
}
