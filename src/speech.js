/**
 * Indonesian speech controller: uses Gemini AI TTS (/api/tts) for natural
 * Indonesian pronunciation, with an LRU audio cache and Indonesian-only
 * Web Speech API fallback when offline.
 */

export function pickIndonesianVoice(voices = []) {
  if (!Array.isArray(voices) || voices.length === 0) return null;

  const isIndonesian = (v) => {
    const lang = String(v?.lang || '').toLowerCase().replace('_', '-');
    const name = String(v?.name || '').toLowerCase();
    return (
      lang === 'id-id' ||
      lang.startsWith('id-') ||
      lang === 'id' ||
      name.includes('indonesia') ||
      name.includes('bahasa indonesia') ||
      name.includes('gadis') ||
      name.includes('ardi') ||
      name.includes('damayanti') ||
      name.includes('andika')
    );
  };

  const candidates = voices.filter(isIndonesian);
  if (candidates.length === 0) return null;

  return (
    candidates.find((v) => /natural|online|google/i.test(v.name || '')) ||
    candidates.find((v) => String(v.lang || '').toLowerCase().replace('_', '-') === 'id-id') ||
    candidates[0]
  );
}

export function normalizeSpeechText(text) {
  return String(text || '')
    .replace(/\s*\/\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function createSpeechController({ onStateChange } = {}) {
  let currentRate = 1;
  let requestSeq = 0;
  let pendingAbort = null;
  let activeAudio = null;
  let activeObjectUrl = '';
  let cachedVoices = [];

  // Cache synthesized WAV blobs in memory (max 15 entries) for instant replay.
  const audioCache = new Map();
  const MAX_CACHE_ITEMS = 15;

  const hasBrowserSpeech = () =>
    typeof window !== 'undefined' && 'speechSynthesis' in window;

  const refreshVoices = () => {
    if (!hasBrowserSpeech()) return;
    const list = window.speechSynthesis.getVoices();
    if (Array.isArray(list) && list.length > 0) {
      cachedVoices = list;
    }
  };

  if (hasBrowserSpeech()) {
    refreshVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', refreshVoices);
  }

  const notify = (state, detail = '') => {
    if (typeof onStateChange === 'function') {
      onStateChange(state, detail);
    }
  };

  const releaseActiveAudio = () => {
    if (activeAudio) {
      activeAudio.onplay = null;
      activeAudio.onpause = null;
      activeAudio.onended = null;
      activeAudio.onerror = null;
      activeAudio.pause();
      activeAudio = null;
    }
    if (activeObjectUrl) {
      URL.revokeObjectURL(activeObjectUrl);
      activeObjectUrl = '';
    }
  };

  const stop = () => {
    requestSeq += 1;
    pendingAbort?.abort();
    pendingAbort = null;
    releaseActiveAudio();
    if (hasBrowserSpeech()) {
      window.speechSynthesis.cancel();
    }
    notify('idle');
  };

  const setRate = (rate) => {
    const parsed = Number(rate);
    if (Number.isFinite(parsed) && parsed >= 0.7 && parsed <= 1.5) {
      currentRate = parsed;
      if (activeAudio) {
        activeAudio.playbackRate = currentRate;
      }
    }
  };

  const getRate = () => currentRate;

  const cacheBlob = (key, blob) => {
    if (audioCache.has(key)) {
      audioCache.delete(key);
    } else if (audioCache.size >= MAX_CACHE_ITEMS) {
      const oldestKey = audioCache.keys().next().value;
      if (oldestKey !== undefined) audioCache.delete(oldestKey);
    }
    audioCache.set(key, blob);
  };

  const playAudioBlob = async (blob, seq) => {
    if (seq !== requestSeq) return false;
    releaseActiveAudio();
    const url = URL.createObjectURL(blob);
    activeObjectUrl = url;
    const audio = new Audio(url);
    audio.playbackRate = currentRate;
    audio.preservesPitch = true;
    activeAudio = audio;

    audio.onplay = () => {
      if (seq === requestSeq) notify('speaking');
    };
    audio.onpause = () => {
      if (seq === requestSeq && !audio.ended && audio.currentTime > 0) {
        notify('paused');
      }
    };
    audio.onended = () => {
      if (seq === requestSeq) {
        releaseActiveAudio();
        notify('idle');
      }
    };
    audio.onerror = () => {
      if (seq === requestSeq) {
        releaseActiveAudio();
        notify('error', 'Audio tidak dapat diputar di browser ini.');
      }
    };

    try {
      await audio.play();
      return true;
    } catch {
      releaseActiveAudio();
      return false;
    }
  };

  const speakWithIndonesianBrowserVoice = (text) => {
    if (!hasBrowserSpeech()) return false;
    refreshVoices();
    const voice = pickIndonesianVoice(cachedVoices);
    if (!voice) return false;

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'id-ID';
    utterance.rate = currentRate;
    utterance.voice = voice;
    utterance.onstart = () => notify('speaking');
    utterance.onpause = () => notify('paused');
    utterance.onresume = () => notify('speaking');
    utterance.onend = () => notify('idle');
    utterance.onerror = () => notify('idle');
    window.speechSynthesis.speak(utterance);
    return true;
  };

  const speak = async (text, { interrupt = true, preferAi = true } = {}) => {
    const clean = normalizeSpeechText(text);
    if (!clean) return false;

    if (!interrupt && (activeAudio && !activeAudio.paused)) {
      return false;
    }

    const seq = ++requestSeq;
    pendingAbort?.abort();
    pendingAbort = null;
    releaseActiveAudio();
    if (hasBrowserSpeech()) {
      window.speechSynthesis.cancel();
    }

    if (audioCache.has(clean)) {
      const cached = audioCache.get(clean);
      const played = await playAudioBlob(cached, seq);
      if (played) return true;
    }

    const canFetch = typeof fetch === 'function' && (typeof navigator === 'undefined' || navigator.onLine !== false);
    if (preferAi && canFetch) {
      const controller = new AbortController();
      pendingAbort = controller;
      notify('loading', 'Menyiapkan suara Bahasa Indonesia...');

      try {
        const res = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: clean }),
          signal: controller.signal,
        });

        if (seq !== requestSeq) return false;

        if (res.ok) {
          const blob = await res.blob();
          if (seq !== requestSeq) return false;
          cacheBlob(clean, blob);
          const played = await playAudioBlob(blob, seq);
          if (played) return true;
        }
      } catch (err) {
        if (err?.name === 'AbortError' || seq !== requestSeq) {
          return false;
        }
      } finally {
        if (pendingAbort === controller) {
          pendingAbort = null;
        }
      }
    }

    if (seq !== requestSeq) return false;

    if (speakWithIndonesianBrowserVoice(clean)) {
      return true;
    }

    notify(
      'error',
      'Suara AI tidak terhubung dan perangkat ini belum memiliki suara Bahasa Indonesia bawaan.',
    );
    return false;
  };

  const togglePause = () => {
    if (activeAudio) {
      if (activeAudio.ended) {
        releaseActiveAudio();
        notify('idle');
        return 'idle';
      }
      if (activeAudio.paused) {
        activeAudio.play().catch(() => {});
        notify('speaking');
        return 'resumed';
      }
      activeAudio.pause();
      notify('paused');
      return 'paused';
    }

    if (!hasBrowserSpeech()) return 'unsupported';
    const synth = window.speechSynthesis;
    if (!synth.speaking) return 'idle';
    if (synth.paused) {
      synth.resume();
      notify('speaking');
      return 'resumed';
    }
    synth.pause();
    notify('paused');
    return 'paused';
  };

  return {
    isSupported: () => true,
    setRate,
    getRate,
    speak,
    stop,
    togglePause,
  };
}
