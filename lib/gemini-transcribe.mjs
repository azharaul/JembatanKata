import { GoogleGenAI } from '@google/genai';
import { getModelCandidates, mapGeminiError, shouldFallbackModel } from './gemini-shared.mjs';

export const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/wav',
  'audio/mp3',
  'audio/mpeg',
  'audio/m4a',
  'audio/opus',
  'audio/aac',
  'audio/flac',
]);

export const MAX_AUDIO_BASE64_LENGTH = 4_200_000;

export const DEFAULT_TRANSCRIBE_MODELS = [
  'gemini-3.5-transcribe',
  'gemini-3.5-flash-lite',
];

export function parseTranscribeRequest(body) {
  if (!body || typeof body !== 'object') {
    return {
      ok: false,
      status: 400,
      errorCode: 'INVALID_BODY',
      message: 'Permintaan transkripsi audio tidak valid.',
    };
  }

  const rawAudio = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
  let mimeType = typeof body.mimeType === 'string' ? body.mimeType.split(';')[0].trim().toLowerCase() : '';
  let base64 = rawAudio;

  const dataUrlMatch = /^data:([^;,]+)(?:;[^,]+)*,(.+)$/is.exec(rawAudio);
  if (dataUrlMatch) {
    if (!mimeType) mimeType = dataUrlMatch[1].trim().toLowerCase();
    base64 = dataUrlMatch[2].replace(/\s+/g, '');
  } else {
    base64 = rawAudio.replace(/\s+/g, '');
  }

  if (!mimeType) mimeType = 'audio/webm';

  if (!ALLOWED_AUDIO_MIME_TYPES.has(mimeType)) {
    return {
      ok: false,
      status: 400,
      errorCode: 'UNSUPPORTED_AUDIO_MIME',
      message: 'Format audio tidak didukung.',
    };
  }

  if (!base64 || base64.length < 32) {
    return {
      ok: false,
      status: 400,
      errorCode: 'EMPTY_AUDIO',
      message: 'Rekaman suara kosong.',
    };
  }

  if (base64.length > MAX_AUDIO_BASE64_LENGTH) {
    return {
      ok: false,
      status: 413,
      errorCode: 'AUDIO_TOO_LARGE',
      message: 'Durasi rekaman terlalu panjang untuk sekali kirim.',
    };
  }

  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4 !== 0) {
    return {
      ok: false,
      status: 400,
      errorCode: 'INVALID_BASE64',
      message: 'Data audio tidak valid.',
    };
  }

  return {
    ok: true,
    data: { audioBase64: base64, mimeType },
  };
}

export async function transcribeAudioWithGemini(
  { audioBase64, mimeType },
  {
    apiKey = process.env.GEMINI_API_KEY,
    model = process.env.GEMINI_TRANSCRIBE_MODEL,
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
      message: 'Kunci Gemini API belum diatur di server.',
    };
  }

  const ai = clientFactory(apiKey.trim());
  const candidates = getModelCandidates(model, DEFAULT_TRANSCRIBE_MODELS);
  let lastError = null;

  for (const candidateModel of candidates) {
    try {
      const isDedicatedTranscribe = candidateModel.includes('transcribe');
      const content = isDedicatedTranscribe
        ? [{ type: 'audio', data: audioBase64, mime_type: mimeType }]
        : [
            { type: 'audio', data: audioBase64, mime_type: mimeType },
            {
              type: 'text',
              text: 'Transkripsikan ucapan Bahasa Indonesia pada audio ini secara apa adanya tanpa komentar tambahan.',
            },
          ];

      const params = {
        model: candidateModel,
        store: false,
        input: [{ type: 'user_input', content }],
      };

      if (isDedicatedTranscribe) {
        params.generation_config = {
          transcription_config: {
            language_codes: ['id-ID'],
          },
        };
      }

      const interaction = await ai.interactions.create(params, {
        timeout_ms: 15000,
        retries: { strategy: 'none' },
      });

      const text = typeof interaction?.output_text === 'string' ? interaction.output_text.trim() : '';
      return {
        ok: true,
        status: 200,
        model: candidateModel,
        text,
      };
    } catch (err) {
      lastError = err;
      if (shouldFallbackModel(err)) continue;
      break;
    }
  }

  return mapGeminiError(
    lastError,
    'GEMINI_TRANSCRIBE_FAILED',
    'Gagal mentranskripsikan suara melalui Gemini API.',
  );
}
