import { createPostJsonHandler } from '../lib/http-json.mjs';
import { parseTtsRequest, synthesizeIndonesianSpeech } from '../lib/gemini-tts.mjs';

export default createPostJsonHandler({
  methodMessage: 'Gunakan metode POST untuk sintesis suara.',
  maxBytes: 64_000,
  rateLimit: { bucket: 'tts', max: 25, windowMs: 60_000 },
  parseRequest: parseTtsRequest,
  execute: synthesizeIndonesianSpeech,
  onSuccess: (res, tts) => {
    res.statusCode = 200;
    res.setHeader('Content-Type', tts.mimeType);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-TTS-Model', tts.model);
    res.end(tts.audioBuffer);
  },
});
