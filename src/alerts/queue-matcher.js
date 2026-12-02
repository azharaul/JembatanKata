/**
 * Indonesian queue number parser and live transcript matcher for Mode 3.
 */

const UNIT_WORDS = {
  nol: 0,
  kosong: 0,
  satu: 1,
  se: 1,
  dua: 2,
  tiga: 3,
  empat: 4,
  lima: 5,
  enam: 6,
  tujuh: 7,
  delapan: 8,
  sembilan: 9,
};

const TEEN_TENS = {
  sepuluh: 10,
  sebelas: 11,
  seratus: 100,
};

export function parseQueueCode(raw) {
  const cleaned = String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (!cleaned) return null;

  const match = /^([A-Z]{1,3})?(\d{1,4})$/.exec(cleaned);
  if (!match) return null;

  const prefix = match[1] || '';
  const digits = match[2];
  const numberValue = Number.parseInt(digits, 10);
  return {
    raw: prefix ? `${prefix}-${digits}` : digits,
    prefix,
    digits,
    numberValue,
  };
}

function parseSpokenNumberCluster(words) {
  let i = 0;
  // Detect digit-by-digit reading like "kosong dua empat" -> "024"
  if (
    words.length >= 2 &&
    words.every((w) => w in UNIT_WORDS && w !== 'se')
  ) {
    return words.map((w) => String(UNIT_WORDS[w])).join('');
  }

  let total = 0;
  let current = 0;
  while (i < words.length) {
    const w = words[i];
    if (w in TEEN_TENS) {
      current += TEEN_TENS[w];
    } else if (w in UNIT_WORDS && w !== 'se') {
      current += UNIT_WORDS[w];
    } else if (w === 'belas') {
      current = (current || 1) + 10;
    } else if (w === 'puluh') {
      current = (current || 1) * 10;
    } else if (w === 'ratus') {
      total += (current || 1) * 100;
      current = 0;
    }
    i += 1;
  }
  return String(total + current);
}

const NUMBER_WORD_SET = new Set([
  ...Object.keys(UNIT_WORDS).filter((k) => k !== 'se'),
  ...Object.keys(TEEN_TENS),
  'belas',
  'puluh',
  'ratus',
]);

/**
 * Normalize Indonesian speech transcripts so spelled-out numbers ("kosong dua empat",
 * "dua puluh empat") become standard digits alongside explicit tokens.
 */
export function normalizeTranscriptNumbers(text) {
  const raw = String(text || '')
    .toLowerCase()
    .replace(/\bhuruf\s+([a-z])\b/g, '$1');

  const tokens = raw
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const out = [];
  let i = 0;
  while (i < tokens.length) {
    if (NUMBER_WORD_SET.has(tokens[i])) {
      const cluster = [];
      while (i < tokens.length && NUMBER_WORD_SET.has(tokens[i])) {
        cluster.push(tokens[i]);
        i += 1;
      }
      out.push(parseSpokenNumberCluster(cluster));
      continue;
    }
    out.push(tokens[i]);
    i += 1;
  }

  return out.join(' ');
}

/**
 * Extract normalized queue-like codes (`A-024`, `B-12`) mentioned in transcript text.
 */
export function extractCalledCodes(transcript) {
  const normalized = normalizeTranscriptNumbers(transcript);
  const found = [];
  const seen = new Set();

  const pushCode = (prefix, digits, contextWord) => {
    const parsed = parseQueueCode(`${prefix || ''}${digits}`);
    if (!parsed) return;
    const key = `${parsed.prefix}:${parsed.numberValue}`;
    if (seen.has(key)) return;
    seen.add(key);
    found.push({
      ...parsed,
      hasContext: Boolean(contextWord),
    });
  };

  // Match letter prefix (1-2 chars) + number e.g. "a 024", "cs-05", ignoring prepositions
  const ignoredWords = new Set(['ke', 'di', 'ya', 'si', 'om', 'bu']);
  const prefixedRe = /\b([a-z]{1,2})[\s-]*(\d{1,4})\b/gi;
  for (const m of normalized.matchAll(prefixedRe)) {
    if (ignoredWords.has(m[1])) continue;
    if (m[1] === 'no') {
      pushCode('', m[2], true);
      continue;
    }
    pushCode(m[1], m[2], true);
  }

  // Match explicit queue context before bare numbers e.g. "antrean nomor 24"
  const contextNumRe = /\b(antrean|antrian|nomor|nomer|panggilan|urut)(?:\s+(?:antrean|antrian|nomor|nomer))?\s+(\d{1,4})\b/gi;
  for (const m of normalized.matchAll(contextNumRe)) {
    pushCode('', m[2], true);
  }

  return found;
}

export function extractCounterHint(transcript) {
  const m =
    /\b(loket|poli|klinik|ruang|pintu|peron|konter|cs)\s+(?:(\d{1,3}[a-z]?)|([a-z]{2,}(?:\s+(?!sekarang\b|silakan\b|harap\b|mohon\b|ke\b|di\b)[a-z]{2,})?))/i.exec(
      normalizeTranscriptNumbers(transcript),
    );
  if (!m) return '';
  const head = `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()}`;
  const value = (m[2] || m[3] || '')
    .split(/\s+/)
    .map((w) => (/^\d+[a-z]?$/i.test(w) ? w.toUpperCase() : `${w[0].toUpperCase()}${w.slice(1)}`))
    .join(' ');
  return `${head} ${value}`.trim();
}

/**
 * Match a user's queue target against a speech transcript.
 */
export function matchQueueAnnouncement(transcript, targetRaw) {
  const target = parseQueueCode(targetRaw);
  if (!target) {
    return { matched: false, near: false, detectedCode: '', counterHint: '' };
  }

  const calledCodes = extractCalledCodes(transcript);
  const counterHint = extractCounterHint(transcript);
  if (calledCodes.length === 0) {
    return { matched: false, near: false, detectedCode: '', counterHint };
  }

  for (const code of calledCodes) {
    const exactPrefixAndNumber =
      code.prefix === target.prefix && code.numberValue === target.numberValue;
    const omittedPrefixWithContext =
      !code.prefix && code.hasContext && code.numberValue === target.numberValue;

    if (exactPrefixAndNumber || omittedPrefixWithContext) {
      return {
        matched: true,
        near: false,
        detectedCode: code.prefix ? code.raw : target.raw,
        counterHint,
      };
    }
  }

  for (const code of calledCodes) {
    const compatiblePrefix = !target.prefix || !code.prefix || code.prefix === target.prefix;
    const diff = target.numberValue - code.numberValue;
    if (compatiblePrefix && diff > 0 && diff <= 5) {
      return {
        matched: false,
        near: true,
        detectedCode: code.raw,
        counterHint,
      };
    }
  }

  return {
    matched: false,
    near: false,
    detectedCode: calledCodes[calledCodes.length - 1].raw,
    counterHint,
  };
}
