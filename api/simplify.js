import { createPostJsonHandler } from '../lib/http-json.mjs';
import { parseSimplifyRequest, simplifySpeechWithGemini } from '../lib/gemini-simplify.mjs';

export default createPostJsonHandler({
  methodMessage: 'Gunakan metode POST untuk menyederhanakan ucapan.',
  maxBytes: 64_000,
  rateLimit: { bucket: 'simplify', max: 45, windowMs: 60_000 },
  parseRequest: parseSimplifyRequest,
  execute: simplifySpeechWithGemini,
});
