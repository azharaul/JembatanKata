const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_ROUTE_MAX = 30;
const DEFAULT_GLOBAL_MAX = 90;
const DEFAULT_MAX_KEYS = 2_000;

export function normalizeIp(raw) {
  if (typeof raw !== 'string') return 'unknown';
  const first = raw.split(',')[0].trim();
  if (!first) return 'unknown';
  return first.startsWith('::ffff:') ? first.slice(7) : first;
}

export function getClientIp(req) {
  const headers = req?.headers || {};
  const candidate =
    headers['x-real-ip'] ||
    headers['x-forwarded-for'] ||
    headers['x-vercel-forwarded-for'] ||
    req?.socket?.remoteAddress ||
    'unknown';
  return normalizeIp(String(candidate));
}

export function parseAllowedOrigins(envValue = process.env.ALLOWED_ORIGINS || '') {
  const allowed = new Set();
  for (const part of String(envValue).split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    try {
      allowed.add(new URL(trimmed).origin.toLowerCase());
    } catch {
      // Ignore malformed origin entries.
    }
  }
  return allowed;
}

export function getRequestHost(req) {
  const headers = req?.headers || {};
  const forwarded = headers['x-forwarded-host'];
  const raw = typeof forwarded === 'string' && forwarded.trim()
    ? forwarded.split(',')[0].trim()
    : String(headers.host || '').trim();
  return raw.toLowerCase();
}

function getForwardedProto(req) {
  const raw = req?.headers?.['x-forwarded-proto'];
  if (typeof raw !== 'string' || !raw.trim()) return '';
  return raw.split(',')[0].trim().toLowerCase();
}

function isUrlAllowedForRequest(rawUrl, reqHost, reqProto, allowedOrigins) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  const originLower = parsed.origin.toLowerCase();
  if (allowedOrigins.has(originLower)) {
    return true;
  }
  if (!reqHost || parsed.host.toLowerCase() !== reqHost) {
    return false;
  }
  if (reqProto === 'https' && parsed.protocol !== 'https:') {
    return false;
  }
  return true;
}

export function validateRequestOrigin(req, options = {}) {
  const headers = req?.headers || {};
  const allowedOrigins = options.allowedOrigins || parseAllowedOrigins();
  const requireOrigin = Boolean(options.requireOrigin ?? process.env.ENFORCE_ORIGIN === 'true');
  const reqHost = getRequestHost(req);
  const reqProto = getForwardedProto(req);

  const origin = typeof headers.origin === 'string' ? headers.origin.trim() : '';
  if (origin) {
    if (origin === 'null' || !isUrlAllowedForRequest(origin, reqHost, reqProto, allowedOrigins)) {
      return {
        ok: false,
        status: 403,
        errorCode: 'ORIGIN_NOT_ALLOWED',
        message: 'Permintaan ditolak karena domain asal tidak diizinkan.',
      };
    }
    return { ok: true };
  }

  const fetchSite = typeof headers['sec-fetch-site'] === 'string'
    ? headers['sec-fetch-site'].trim().toLowerCase()
    : '';
  if (fetchSite === 'cross-site') {
    return {
      ok: false,
      status: 403,
      errorCode: 'ORIGIN_NOT_ALLOWED',
      message: 'Permintaan lintas situs tidak diizinkan.',
    };
  }

  const referer = typeof headers.referer === 'string' ? headers.referer.trim() : '';
  if (referer) {
    if (!isUrlAllowedForRequest(referer, reqHost, reqProto, allowedOrigins)) {
      return {
        ok: false,
        status: 403,
        errorCode: 'ORIGIN_NOT_ALLOWED',
        message: 'Permintaan ditolak karena rujukan domain tidak cocok.',
      };
    }
    return { ok: true };
  }

  if (requireOrigin) {
    return {
      ok: false,
      status: 403,
      errorCode: 'ORIGIN_NOT_ALLOWED',
      message: 'Header asal (Origin) wajib disertakan.',
    };
  }

  return { ok: true };
}

export function createRateLimiter({
  windowMs: defaultWindowMs = DEFAULT_WINDOW_MS,
  max: defaultMax = DEFAULT_ROUTE_MAX,
  globalMax: defaultGlobalMax = DEFAULT_GLOBAL_MAX,
  maxKeys = DEFAULT_MAX_KEYS,
  now = Date.now,
} = {}) {
  const buckets = new Map();

  const prune = (ts) => {
    for (const [k, entry] of buckets) {
      if (ts >= entry.resetAt) {
        buckets.delete(k);
      }
    }
    if (buckets.size >= maxKeys) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey !== undefined) {
        buckets.delete(oldestKey);
      }
    }
  };

  const readActiveEntry = (mapKey, ts, windowMs) => {
    const entry = buckets.get(mapKey);
    if (!entry || ts >= entry.resetAt) {
      return { count: 0, resetAt: ts + windowMs };
    }
    return entry;
  };

  function consume({
    key = 'unknown',
    bucket = 'api',
    max = defaultMax,
    windowMs = defaultWindowMs,
    globalMax = defaultGlobalMax,
  } = {}) {
    const ts = now();
    if (buckets.size >= maxKeys) {
      prune(ts);
    }

    const routeKey = `${bucket}:${key}`;
    const globalKey = `__global__:${key}`;
    const routeEntry = readActiveEntry(routeKey, ts, windowMs);
    const globalEntry = globalMax > 0 ? readActiveEntry(globalKey, ts, windowMs) : null;

    const routeExceeded = routeEntry.count >= max;
    const globalExceeded = Boolean(globalEntry && globalEntry.count >= globalMax);

    if (routeExceeded || globalExceeded) {
      const blockingEntry = routeExceeded ? routeEntry : globalEntry;
      const limit = routeExceeded ? max : globalMax;
      const retryAfterSeconds = Math.max(1, Math.ceil((blockingEntry.resetAt - ts) / 1000));
      return {
        allowed: false,
        scope: routeExceeded ? 'route' : 'global',
        limit,
        remaining: 0,
        resetSeconds: retryAfterSeconds,
        retryAfterSeconds,
      };
    }

    routeEntry.count += 1;
    buckets.set(routeKey, routeEntry);

    if (globalEntry) {
      globalEntry.count += 1;
      buckets.set(globalKey, globalEntry);
    }

    const routeRemaining = Math.max(0, max - routeEntry.count);
    const globalRemaining = globalEntry ? Math.max(0, globalMax - globalEntry.count) : routeRemaining;
    const resetSeconds = Math.max(1, Math.ceil((routeEntry.resetAt - ts) / 1000));

    return {
      allowed: true,
      scope: 'route',
      limit: max,
      remaining: Math.min(routeRemaining, globalRemaining),
      resetSeconds,
      retryAfterSeconds: 0,
    };
  }

  return { consume, size: () => buckets.size };
}

export const defaultRateLimiter = createRateLimiter();
