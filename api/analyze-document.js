import { createPostJsonHandler } from '../lib/http-json.mjs';
import { analyzeDocumentWithGemini, parseAnalyzeRequest } from '../lib/gemini-document.mjs';

export default createPostJsonHandler({
  methodMessage: 'Gunakan metode POST untuk memindai dokumen.',
  maxBytes: 4_500_000,
  rateLimit: { bucket: 'analyze-document', max: 12, windowMs: 60_000 },
  parseRequest: parseAnalyzeRequest,
  execute: analyzeDocumentWithGemini,
});
