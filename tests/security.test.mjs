import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRateLimiter,
  getClientIp,
  parseAllowedOrigins,
  validateRequestOrigin,
} from '../lib/request-guard.mjs';

test('getClientIp prefers x-real-ip, normalizes ::ffff:, and falls back safely', () => {
  assert.equal(getClientIp({ headers: { 'x-real-ip': '203.0.113.5' } }), '203.0.113.5');
  assert.equal(
    getClientIp({ headers: { 'x-forwarded-for': '::ffff:198.51.100.2, 10.0.0.1' } }),
    '198.51.100.2',
  );
  assert.equal(getClientIp({ headers: {}, socket: { remoteAddress: '::ffff:127.0.0.1' } }), '127.0.0.1');
  assert.equal(getClientIp({ headers: {} }), 'unknown');
});

test('validateRequestOrigin permits same-host and allowlisted origins while rejecting cross-site origins', () => {
  assert.equal(
    validateRequestOrigin({
      headers: { host: 'jembatankata.vercel.app', origin: 'https://jembatankata.vercel.app' },
    }).ok,
    true,
  );

  const crossSite = validateRequestOrigin({
    headers: { host: 'jembatankata.vercel.app', origin: 'https://evil.example' },
  });
  assert.equal(crossSite.ok, false);
  assert.equal(crossSite.status, 403);
  assert.equal(crossSite.errorCode, 'ORIGIN_NOT_ALLOWED');

  const nullOrigin = validateRequestOrigin({
    headers: { host: 'jembatankata.vercel.app', origin: 'null' },
  });
  assert.equal(nullOrigin.ok, false);
  assert.equal(nullOrigin.status, 403);

  const fetchCrossSite = validateRequestOrigin({
    headers: { host: 'jembatankata.vercel.app', 'sec-fetch-site': 'cross-site' },
  });
  assert.equal(fetchCrossSite.ok, false);
  assert.equal(fetchCrossSite.status, 403);

  const allowlisted = validateRequestOrigin(
    {
      headers: { host: 'jembatankata.vercel.app', origin: 'https://preview.example.com' },
    },
    { allowedOrigins: parseAllowedOrigins('https://preview.example.com') },
  );
  assert.equal(allowlisted.ok, true);

  const enforcedMissing = validateRequestOrigin(
    { headers: { host: 'jembatankata.vercel.app' } },
    { requireOrigin: true },
  );
  assert.equal(enforcedMissing.ok, false);
});

test('createRateLimiter enforces per-route and global caps and resets after window expires', () => {
  let currentMs = 1_000_000;
  const limiter = createRateLimiter({
    windowMs: 60_000,
    now: () => currentMs,
  });

  const first = limiter.consume({ key: '192.0.2.1', bucket: 'tts', max: 2, globalMax: 3 });
  const second = limiter.consume({ key: '192.0.2.1', bucket: 'tts', max: 2, globalMax: 3 });
  const third = limiter.consume({ key: '192.0.2.1', bucket: 'tts', max: 2, globalMax: 3 });

  assert.equal(first.allowed, true);
  assert.equal(first.remaining, 1);
  assert.equal(second.allowed, true);
  assert.equal(second.remaining, 0);
  assert.equal(third.allowed, false);
  assert.equal(third.scope, 'route');
  assert.ok(third.retryAfterSeconds >= 1);

  const otherRouteOk = limiter.consume({ key: '192.0.2.1', bucket: 'simplify', max: 10, globalMax: 3 });
  const otherRouteGlobalBlock = limiter.consume({
    key: '192.0.2.1',
    bucket: 'simplify',
    max: 10,
    globalMax: 3,
  });
  assert.equal(otherRouteOk.allowed, true);
  assert.equal(otherRouteGlobalBlock.allowed, false);
  assert.equal(otherRouteGlobalBlock.scope, 'global');

  const otherIp = limiter.consume({ key: '192.0.2.2', bucket: 'tts', max: 2, globalMax: 3 });
  assert.equal(otherIp.allowed, true);

  currentMs += 60_000;
  const afterWindow = limiter.consume({ key: '192.0.2.1', bucket: 'tts', max: 2, globalMax: 3 });
  assert.equal(afterWindow.allowed, true);
  assert.equal(afterWindow.remaining, 1);
});
