import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname, resolve, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import analyzeDocumentHandler from '../api/analyze-document.js';
import ttsHandler from '../api/tts.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

function loadEnvFile(filename) {
  const filePath = join(ROOT, filename);
  if (!existsSync(filePath)) return;
  const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadEnvFile('.env');
loadEnvFile('.env.local');

const PORT = Number(process.env.PORT || 3000);

const server = createServer(async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/api/analyze-document') {
    try {
      await analyzeDocumentHandler(req, res);
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ ok: false, errorCode: 'SERVER_ERROR', message: 'Terjadi kesalahan server lokal.' }));
    }
    return;
  }

  if (urlPath === '/api/tts') {
    try {
      await ttsHandler(req, res);
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ ok: false, errorCode: 'SERVER_ERROR', message: 'Terjadi kesalahan TTS lokal.' }));
    }
    return;
  }

  const relPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const allowedExact = new Set(['index.html', 'manifest.webmanifest', 'sw.js']);
  const allowedPrefix = relPath.startsWith('styles/') || relPath.startsWith('src/');
  const safePath = normalize(join(ROOT, relPath));
  if (!safePath.startsWith(ROOT) || (!allowedExact.has(relPath) && !allowedPrefix)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }

  if (!existsSync(safePath) || statSync(safePath).isDirectory()) {
    res.statusCode = 404;
    res.end('Not Found');
    return;
  }

  const ext = extname(safePath).toLowerCase();
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
  res.end(readFileSync(safePath));
});

server.listen(PORT, '127.0.0.1', () => {
  const hasKey = Boolean(process.env.GEMINI_API_KEY?.trim());
  console.log(`JembatanKata dev server running at http://127.0.0.1:${PORT} (GEMINI_API_KEY: ${hasKey ? 'set' : 'not set'})`);
});
