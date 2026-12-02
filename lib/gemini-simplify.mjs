import { GoogleGenAI } from '@google/genai';
import { getModelCandidates, mapGeminiError, shouldFallbackModel } from './gemini-shared.mjs';

export const DEFAULT_SIMPLIFY_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
];

export const MAX_SIMPLIFY_TEXT_LENGTH = 2500;

export const SIMPLIFY_SYSTEM_INSTRUCTION = [
  'Anda adalah asisten penerjemah bahasa sederhana untuk penyandang tunarungu dan sulit mendengar di loket pelayanan publik Indonesia (rumah sakit, stasiun, kantor layanan).',
  'Tugas Anda menyederhanakan transkrip ucapan petugas menjadi kalimat Bahasa Indonesia yang sangat pendek, jelas, aktif, dan bebas istilah medis/birokrasi rumit.',
  'Aturan wajib:',
  '1. Pertahankan semua fakta penting (lokasi, nomor loket, poli, jam, dokumen yang diminta). JANGAN PERNAH mengarang atau menambah fakta yang tidak disebut dalam ucapan.',
  '2. Tulis simpleText maksimal 2 kalimat pendek yang langsung menjawab apa yang harus dilakukan pengguna.',
  '3. Isi actionPoints dengan 0 sampai 3 langkah singkat jika ada tindakan konkret.',
  '4. Atur unclear ke true hanya bila transkrip tampak terpotong, acak karena kebisingan, atau maksudnya tidak dapat dipastikan; jelaskan singkat pada unclearReason.',
].join('\n');

export const SIMPLIFY_JSON_SCHEMA = {
  type: 'object',
  properties: {
    simpleText: {
      type: 'string',
      description: 'Versi ringkas ucapan petugas dalam 1-2 kalimat bahasa Indonesia sederhana.',
    },
    actionPoints: {
      type: 'array',
      description: 'Daftar langkah singkat yang perlu dilakukan pengguna (maksimal 3 poin).',
      items: { type: 'string' },
    },
    unclear: {
      type: 'boolean',
      description: 'True jika ucapan tampak terpotong atau terlalu rancu untuk dipastikan.',
    },
    unclearReason: {
      type: 'string',
      description: 'Alasan singkat jika unclear bernilai true, kosong jika jelas.',
    },
  },
  required: ['simpleText', 'actionPoints', 'unclear', 'unclearReason'],
};

export function parseSimplifyRequest(body) {
  if (!body || typeof body !== 'object') {
    return {
      ok: false,
      status: 400,
      errorCode: 'INVALID_BODY',
      message: 'Permintaan penyederhanaan teks tidak valid.',
    };
  }

  const text = typeof body.text === 'string' ? body.text.replace(/\s+/g, ' ').trim() : '';
  if (!text) {
    return {
      ok: false,
      status: 400,
      errorCode: 'EMPTY_TEXT',
      message: 'Belum ada teks ucapan untuk disederhanakan.',
    };
  }

  if (text.length > MAX_SIMPLIFY_TEXT_LENGTH) {
    return {
      ok: false,
      status: 413,
      errorCode: 'TEXT_TOO_LONG',
      message: `Teks ucapan terlalu panjang (maksimal ${MAX_SIMPLIFY_TEXT_LENGTH} karakter).`,
    };
  }

  return {
    ok: true,
    data: { text },
  };
}

export async function simplifySpeechWithGemini(
  { text },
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
      message: 'Kunci Gemini API belum diatur di server.',
    };
  }

  const ai = clientFactory(apiKey.trim());
  const candidates = getModelCandidates(model, DEFAULT_SIMPLIFY_MODELS);
  let lastError = null;

  for (const candidateModel of candidates) {
    try {
      const interaction = await ai.interactions.create(
        {
          model: candidateModel,
          store: false,
          system_instruction: SIMPLIFY_SYSTEM_INSTRUCTION,
          input: [
            {
              type: 'user_input',
              content: [
                {
                  type: 'text',
                  text: `Sederhanakan ucapan petugas berikut tanpa mengubah maknanya:\n"${text}"`,
                },
              ],
            },
          ],
          generation_config: { temperature: 0.1 },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: SIMPLIFY_JSON_SCHEMA,
          },
        },
        {
          timeout_ms: 10000,
          retries: { strategy: 'none' },
        },
      );

      const rawText = typeof interaction?.output_text === 'string' ? interaction.output_text.trim() : '';
      if (!rawText) {
        return {
          ok: false,
          status: 502,
          errorCode: 'EMPTY_RESPONSE',
          message: 'Gemini tidak mengembalikan versi ringkas.',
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
          message: 'Format hasil penyederhanaan tidak valid.',
        };
      }

      const actionPoints = Array.isArray(parsed?.actionPoints)
        ? parsed.actionPoints
            .filter((item) => typeof item === 'string' && item.trim())
            .map((item) => item.trim())
            .slice(0, 3)
        : [];

      return {
        ok: true,
        status: 200,
        model: candidateModel,
        result: {
          simpleText: String(parsed?.simpleText || text).trim(),
          actionPoints,
          unclear: Boolean(parsed?.unclear),
          unclearReason: String(parsed?.unclearReason || '').trim(),
        },
      };
    } catch (err) {
      lastError = err;
      if (shouldFallbackModel(err)) continue;
      break;
    }
  }

  return mapGeminiError(
    lastError,
    'GEMINI_SIMPLIFY_FAILED',
    'Gagal menyederhanakan ucapan melalui Gemini API.',
  );
}
