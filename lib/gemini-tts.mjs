import { GoogleGenAI } from '@google/genai';

export const DEFAULT_TTS_MODEL_CANDIDATES = [
  'gemini-3.8-flash-lite-tts',
  'gemini-3.8-flash-tts',
];

export const ALLOWED_TTS_VOICES = new Set([
  'Kore',
  'Aoede',
  'Puck',
  'Charon',
  'Fenrir',
  'Leda',
  'Orus',
  'Zephyr',
]);

export const MAX_TTS_TEXT_LENGTH = 3000;

export function parseTtsRequest(body) {
  if (!body || typeof body !== 'object') {
    return {
      ok: false,
      status: 400,
      errorCode: 'INVALID_BODY',
      message: 'Permintaan suara tidak valid.',
    };
  }

  const rawText = typeof body.text === 'string' ? body.text.replace(/\s+/g, ' ').trim() : '';
  if (!rawText) {
    return {
      ok: false,
      status: 400,
      errorCode: 'EMPTY_TEXT',
      message: 'Teks yang akan dibacakan masih kosong.',
    };
  }

  if (rawText.length > MAX_TTS_TEXT_LENGTH) {
    return {
      ok: false,
      status: 413,
      errorCode: 'TEXT_TOO_LONG',
      message: `Teks terlalu panjang (maksimal ${MAX_TTS_TEXT_LENGTH} karakter).`,
    };
  }

  const requestedVoice = typeof body.voice === 'string' ? body.voice.trim() : 'Kore';
  const voice = ALLOWED_TTS_VOICES.has(requestedVoice) ? requestedVoice : 'Kore';

  return {
    ok: true,
    data: {
      text: rawText,
      voice,
    },
  };
}

function shouldFallbackTtsModel(err, model) {
  const status = Number(err?.status ?? err?.statusCode ?? err?.code);
  const msg = String(err?.message || '').toLowerCase();
  if (status === 429) {
    const limitedModel = msg.match(/(?:rate limit|quota) exceeded for model\s+['"]?([a-z0-9._-]+)/)?.[1];
    return limitedModel === model.toLowerCase();
  }

  return (
    status === 404 ||
    status === 503 ||
    status === 500 ||
    msg.includes('high demand') ||
    (msg.includes('model') && (msg.includes('not found') || msg.includes('not supported')))
  );
}

/**
 * Synthesize natural Indonesian speech via Gemini 3.8 TTS (v1beta, store: false).
 */
export async function synthesizeIndonesianSpeech(
  { text, voice = 'Kore' },
  {
    apiKey = process.env.GEMINI_API_KEY,
    model = process.env.GEMINI_TTS_MODEL,
    clientFactory = (key) =>
      new GoogleGenAI({
        apiKey: key,
        httpOptions: { apiVersion: 'v1beta' },
      }),
  } = {},
) {
  if (!apiKey || !apiKey.trim()) {
    return {
      ok: false,
      status: 503,
      errorCode: 'MISSING_API_KEY',
      message: 'Kunci Gemini API belum diatur untuk suara AI.',
    };
  }

  const ai = clientFactory(apiKey.trim());
  const candidates = [
    ...new Set([model, ...DEFAULT_TTS_MODEL_CANDIDATES].filter(Boolean)),
  ];

  let lastError = null;
  for (const candidateModel of candidates) {
    try {
      const interaction = await ai.interactions.create(
        {
          model: candidateModel,
          store: false,
          input: [
            {
              type: 'user_input',
              content: [
                {
                  type: 'text',
                  text,
                  annotations: [
                    {
                      type: 'speech_metadata',
                      style:
                        'clear, calm, natural Indonesian native speaker with standard Indonesian pronunciation',
                    },
                  ],
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [{ voice, language: 'id-ID' }],
          },
        },
        {
          timeout_ms: 15000,
          retries: { strategy: 'none' },
        },
      );

      const audio = interaction?.output_audio;
      if (!audio?.data) {
        return {
          ok: false,
          status: 502,
          errorCode: 'EMPTY_AUDIO',
          message: 'Gemini TTS tidak mengembalikan audio.',
        };
      }

      return {
        ok: true,
        status: 200,
        model: candidateModel,
        mimeType: audio.mime_type || 'audio/wav',
        audioBuffer: Buffer.from(audio.data, 'base64'),
      };
    } catch (err) {
      lastError = err;
      if (shouldFallbackTtsModel(err, candidateModel)) {
        continue;
      }
      break;
    }
  }

  const errStatus = Number(lastError?.status || lastError?.statusCode || 500);
  if (errStatus === 429) {
    return {
      ok: false,
      status: 429,
      errorCode: 'GEMINI_RATE_LIMIT',
      message: 'Batas permintaan suara Gemini penuh. Tunggu sebentar.',
    };
  }

  return {
    ok: false,
    status: 502,
    errorCode: 'TTS_FAILED',
    message: 'Gagal membuat suara Bahasa Indonesia dari Gemini API.',
  };
}
