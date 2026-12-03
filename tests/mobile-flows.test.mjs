import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { initMode3 } from '../src/alerts/mode3-controller.js';
import { initMode1 } from '../src/deaf/mode1-controller.js';
import { initMode2 } from '../src/vision/mode2-controller.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

function setGlobal(t, name, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  });
}

function setupDom(t) {
  class Element {
    attributes = new Map();
    classList = { add() {}, remove() {} };
    dataset = {};
    hidden = false;
    textContent = '';
    value = '';

    addEventListener(type, callback) {
      if (type === 'close') this.closeHandler = callback;
      else this[type] = callback;
    }
    setAttribute(name, value) { this.attributes.set(name, value); }
    removeAttribute(name) { this.attributes.delete(name); }
    focus() { document.activeElement = this; }
    showModal() { this.open = true; }
    close() { this.open = false; this.closeHandler?.(); }
    contains() { return false; }
    scrollIntoView() {}
    append() {}
    replaceChildren() {}
  }
  const elements = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, new Element()]));
  const node = (id) => elements.get(id);
  const phrases = [...html.matchAll(/data-phrase="([^"]+)"/g)].map(([, phrase]) => {
    const element = new Element();
    element.dataset.phrase = phrase;
    return element;
  });
  setGlobal(t, 'document', {
    getElementById: node,
    createElement: (tag) => tag === 'canvas' ? {
      getContext: () => ({ drawImage() {} }),
      toDataURL: () => 'data:image/jpeg;base64,example',
    } : new Element(),
    addEventListener() {},
    querySelectorAll: (selector) => selector === '[data-phrase]' ? phrases : [],
  });
  return { node, phrases };
}

test('a rejected file clears the previous scan and gives focus to the error and retry flow', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { node } = setupDom(t);
  const spoken = [];
  initMode2({ speech: { speak: (text) => spoken.push(text), stop() {} } });
  node('autoReadToggle').checked = false;
  node('scanDemo').click();
  t.mock.timers.tick(600);
  assert.match(node('ocrOriginalText').textContent, /SURAT KETERANGAN KONTROL/);
  assert.equal(node('readOriginal').disabled, false);

  node('docFileInput').change({ target: { files: [{ type: 'application/pdf' }] } });
  assert.equal(node('ocrOriginalText').textContent, '');
  assert.equal(node('summaryText').textContent, '');
  assert.equal(node('readOriginal').disabled, true);
  assert.equal(node('copyOcrBtn').disabled, true);
  assert.equal(node('scanResultContent').hidden, true);
  assert.equal(document.activeElement, node('summaryHeading'));
  assert.equal(node('summaryHeading').attributes.get('aria-describedby'), 'scanErrorBanner');
  assert.equal(node('rescan').textContent, 'Coba lagi');
  await node('readOriginal').click();
  assert.deepEqual(spoken, []);
  node('rescan').click();
  assert.equal(document.activeElement, node('cameraBtn'));
});

test('leaving the scanner aborts an in-flight request and ignores a late result', async (t) => {
  const { node } = setupDom(t);
  const track = { stop: t.mock.fn() };
  setGlobal(t, 'navigator', {
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) },
  });
  let respond;
  let signal;
  setGlobal(t, 'fetch', (_url, options) => {
    signal = options.signal;
    return new Promise((resolve) => { respond = resolve; });
  });
  const speech = { speak: t.mock.fn(), stop() {} };
  const mode = initMode2({ speech });
  node('camera').videoWidth = 640;
  node('camera').videoHeight = 480;
  await node('cameraBtn').click();
  assert.equal(document.activeElement, node('captureScanBtn'));
  const scan = node('captureScanBtn').click();
  mode.stop();
  assert.equal(track.stop.mock.callCount(), 1);
  assert.equal(signal.aborted, true);
  respond({ ok: true, json: async () => ({ ok: true, result: { docType: 'Surat', summary: 'Teks lama' } }) });
  await scan;
  assert.equal(node('visionResultPlate').hidden, true);
  assert.equal(speech.speak.mock.callCount(), 0);
});

test('a quick reply can be shown as text without invoking speech', (t) => {
  const { node, phrases } = setupDom(t);
  setGlobal(t, 'window', {});
  const speak = t.mock.fn();
  initMode1({ speech: { speak } });
  node('showReply').click();
  assert.equal(document.activeElement, node('replyText'));
  phrases[0].click();
  node('showReply').click();
  assert.equal(node('replyDialog').open, true);
  assert.equal(document.activeElement, node('replyDialogTitle'));
  assert.equal(node('displayedReply').textContent, phrases[0].dataset.phrase);
  assert.equal(speak.mock.callCount(), 0);
  node('replyDialog').close();
  assert.equal(document.activeElement, node('showReply'));
  assert.equal(node('displayedReply').textContent, '');
});

test('queue recognition connectivity is independent of local siren analysis', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const { node } = setupDom(t);
  const browser = new EventTarget();
  browser.AudioContext = class {
    state = 'running';
    sampleRate = 48000;
    createMediaStreamSource() { return { connect() {} }; }
    createBiquadFilter() { return { frequency: {}, connect() {} }; }
    createAnalyser() {
      return {
        frequencyBinCount: 1024,
        getFloatTimeDomainData: (buffer) => buffer.fill(0.1),
        getByteFrequencyData: (buffer) => buffer.fill(20, 25, 65),
      };
    }
    close() { return Promise.resolve(); }
  };
  setGlobal(t, 'window', browser);
  const audioTrack = new EventTarget();
  audioTrack.stop = t.mock.fn();
  const media = {
    onLine: true,
    mediaDevices: { getUserMedia: async () => ({
      getTracks: () => [audioTrack],
      getAudioTracks: () => [audioTrack],
    }) },
  };
  setGlobal(t, 'navigator', media);
  setGlobal(t, 'FileReader', class {
    readAsDataURL() {
      this.result = 'data:audio/webm;base64,example';
      this.onloadend();
    }
  });
  const fetch = t.mock.fn(async () => ({ ok: false, status: 503, json: async () => ({ ok: false }) }));
  setGlobal(t, 'fetch', fetch);
  let recorder;
  setGlobal(t, 'MediaRecorder', class {
    start() { this.state = 'recording'; recorder = this; }
    stop() { this.state = 'inactive'; this.onstop?.(); }
  });
  const mode = initMode3({});
  try {
    await node('alertListenBtn').click();
    assert.match(node('alertMonitorStatus').textContent, /Menunggu panggilan/);
    assert.equal(node('sirenMonitorText').textContent, 'Aktif di perangkat.');
    media.onLine = false;
    browser.dispatchEvent(new Event('offline'));
    assert.match(node('alertMonitorStatus').textContent, /Terputus/);
    assert.equal(node('sirenMonitorText').textContent, 'Aktif di perangkat.');
    media.onLine = true;
    browser.dispatchEvent(new Event('online'));
    assert.match(node('alertMonitorStatus').textContent, /Menunggu panggilan/);
    recorder.ondataavailable({ data: new Blob([new Uint8Array(512)]) });
    t.mock.timers.tick(4500);
    await new Promise(setImmediate);
    assert.equal(fetch.mock.callCount(), 1);
    assert.match(node('alertMonitorStatus').textContent, /Transkripsi gagal/);
    assert.equal(node('sirenMonitorText').textContent, 'Aktif di perangkat.');
    node('stopAlertListenBtn').click();
    assert.equal(node('alertMonitorStatus').textContent, 'Dihentikan.');
    assert.equal(node('sirenMonitorText').textContent, 'Dihentikan.');
  } finally {
    mode.stop();
  }
});
