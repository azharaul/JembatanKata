import { analyzeDocumentWithGemini, parseAnalyzeRequest } from '../lib/gemini-document.mjs';

const MAX_RAW_BODY_BYTES = 4_500_000;

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') {
    return { ok: true, body: req.body };
  }
  if (typeof req.body === 'string') {
    try {
      return { ok: true, body: JSON.parse(req.body) };
    } catch {
      return { ok: false, status: 400, errorCode: 'INVALID_JSON', message: 'Isi permintaan bukan JSON yang valid.' };
    }
  }

  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_RAW_BODY_BYTES) {
      return { ok: false, status: 413, errorCode: 'PAYLOAD_TOO_LARGE', message: 'Ukuran unggahan terlalu besar.' };
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) {
    return { ok: false, status: 400, errorCode: 'EMPTY_BODY', message: 'Isi permintaan kosong.' };
  }
  try {
    return { ok: true, body: JSON.parse(raw) };
  } catch {
    return { ok: false, status: 400, errorCode: 'INVALID_JSON', message: 'Isi permintaan bukan JSON yang valid.' };
  }
}

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, {
      ok: false,
      errorCode: 'METHOD_NOT_ALLOWED',
      message: 'Gunakan metode POST untuk memindai dokumen.',
    });
  }

  const bodyResult = await readJsonBody(req);
  if (!bodyResult.ok) {
    return sendJson(res, bodyResult.status, {
      ok: false,
      errorCode: bodyResult.errorCode,
      message: bodyResult.message,
    });
  }

  const parsed = parseAnalyzeRequest(bodyResult.body);
  if (!parsed.ok) {
    return sendJson(res, parsed.status, {
      ok: false,
      errorCode: parsed.errorCode,
      message: parsed.message,
    });
  }

  const analysis = await analyzeDocumentWithGemini(parsed.data);
  if (!analysis.ok) {
    return sendJson(res, analysis.status, {
      ok: false,
      errorCode: analysis.errorCode,
      message: analysis.message,
    });
  }

  return sendJson(res, 200, {
    ok: true,
    model: analysis.model,
    result: analysis.result,
  });
}
