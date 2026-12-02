import {
  defaultRateLimiter,
  getClientIp,
  validateRequestOrigin,
} from './request-guard.mjs';

export function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

export async function readJsonBody(req, maxBytes = 4_500_000) {
  if (req.body && typeof req.body === 'object') {
    return { ok: true, body: req.body };
  }
  if (typeof req.body === 'string') {
    try {
      return { ok: true, body: JSON.parse(req.body) };
    } catch {
      return {
        ok: false,
        status: 400,
        errorCode: 'INVALID_JSON',
        message: 'Isi permintaan bukan JSON yang valid.',
      };
    }
  }

  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      return {
        ok: false,
        status: 413,
        errorCode: 'PAYLOAD_TOO_LARGE',
        message: 'Ukuran unggahan terlalu besar.',
      };
    }
    chunks.push(chunk);
  }

  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) {
    return {
      ok: false,
      status: 400,
      errorCode: 'EMPTY_BODY',
      message: 'Isi permintaan kosong.',
    };
  }

  try {
    return { ok: true, body: JSON.parse(raw) };
  } catch {
    return {
      ok: false,
      status: 400,
      errorCode: 'INVALID_JSON',
      message: 'Isi permintaan bukan JSON yang valid.',
    };
  }
}

export function createPostJsonHandler({
  methodMessage = 'Gunakan metode POST.',
  maxBytes = 4_500_000,
  rateLimit = {},
  rateLimiter = defaultRateLimiter,
  originOptions,
  parseRequest,
  execute,
  onSuccess,
}) {
  return async function handler(req, res) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return sendJson(res, 405, {
        ok: false,
        errorCode: 'METHOD_NOT_ALLOWED',
        message: methodMessage,
      });
    }

    const originCheck = validateRequestOrigin(req, originOptions);
    if (!originCheck.ok) {
      return sendJson(res, originCheck.status, {
        ok: false,
        errorCode: originCheck.errorCode,
        message: originCheck.message,
      });
    }

    const limitResult = rateLimiter.consume({
      key: getClientIp(req),
      bucket: rateLimit.bucket || 'api',
      max: rateLimit.max,
      windowMs: rateLimit.windowMs,
      globalMax: rateLimit.globalMax,
    });
    res.setHeader('X-RateLimit-Limit', String(limitResult.limit));
    res.setHeader('X-RateLimit-Remaining', String(limitResult.remaining));
    res.setHeader('X-RateLimit-Reset', String(limitResult.resetSeconds));

    if (!limitResult.allowed) {
      res.setHeader('Retry-After', String(limitResult.retryAfterSeconds));
      return sendJson(res, 429, {
        ok: false,
        errorCode: 'RATE_LIMITED',
        message: `Terlalu banyak permintaan. Tunggu ${limitResult.retryAfterSeconds} detik lalu coba lagi.`,
        retryAfterSeconds: limitResult.retryAfterSeconds,
      });
    }

    const bodyResult = await readJsonBody(req, maxBytes);
    if (!bodyResult.ok) {
      return sendJson(res, bodyResult.status, {
        ok: false,
        errorCode: bodyResult.errorCode,
        message: bodyResult.message,
      });
    }

    const parsed = parseRequest(bodyResult.body);
    if (!parsed.ok) {
      return sendJson(res, parsed.status, {
        ok: false,
        errorCode: parsed.errorCode,
        message: parsed.message,
      });
    }

    const outcome = await execute(parsed.data);
    if (!outcome.ok) {
      return sendJson(res, outcome.status, {
        ok: false,
        errorCode: outcome.errorCode,
        message: outcome.message,
      });
    }

    if (typeof onSuccess === 'function') {
      return onSuccess(res, outcome);
    }

    return sendJson(res, 200, { ok: true, ...outcome });
  };
}
