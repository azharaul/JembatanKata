import { createPostJsonHandler } from '../lib/http-json.mjs';
import { parseTranscribeRequest, transcribeAudioWithGemini } from '../lib/gemini-transcribe.mjs';

export default createPostJsonHandler({
  methodMessage: 'Gunakan metode POST untuk mentranskripsikan suara.',
  maxBytes: 4_500_000,
  rateLimit: { bucket: 'transcribe', max: 30, windowMs: 60_000 },
  parseRequest: parseTranscribeRequest,
  execute: transcribeAudioWithGemini,
});
