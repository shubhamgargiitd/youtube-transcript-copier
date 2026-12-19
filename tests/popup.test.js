const test = require('node:test');
const assert = require('node:assert/strict');

const utils = require('../transcript-utils.js');
const { createPopupController } = require('../popup.js');

function createMockElement(tagOrId) {
  const classes = new Set();
  const listeners = new Map();
  const children = [];
  let text = '';
  return {
    id: tagOrId,
    tagName: String(tagOrId).toUpperCase(),
    label: '',
    value: '',
    checked: false,
    disabled: false,
    href: '',
    download: '',
    style: {},
    clicked: false,
    className: '',
    children,
    get textContent() {
      return text;
    },
    set textContent(val) {
      text = String(val ?? '');
      if (text === '') {
        children.length = 0;
      }
    },
    appendChild(child) {
      children.push(child);
      return child;
    },
    classList: {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      toggle: (n, force) => force ? classes.add(n) : classes.delete(n),
      contains: (n) => classes.has(n),
    },
    addEventListener: (event, fn) => listeners.set(event, fn),
    trigger: (event) => listeners.get(event)?.(),
    focus: () => {},
    select: () => {},
    click() {
      this.clicked = true;
    },
    remove: () => {},
  };
}

function setupPopupHarness({
  tab = { id: 1, url: 'https://www.youtube.com/watch?v=test1234567' },
  storedPrefs = { includeTimestamps: false, preferredLanguage: '' },
  sessionState = {},
  executeImpl = null,
  executeResult = {
    videoId: 'test1234567',
    title: 'Test Video: Part 1?',
    trackName: 'Hindi (auto-generated)',
    selectedLanguageKey: 'native:hi:a.hi',
    availableLanguages: [
      {
        key: 'native:hi:a.hi',
        languageCode: 'hi',
        vssId: 'a.hi',
        name: 'Hindi (auto-generated)',
        isTranslated: false,
      },
      {
        key: 'tlang:en',
        languageCode: 'en',
        vssId: '',
        name: 'English',
        isTranslated: true,
      },
    ],
    segments: [
      { text: 'First line', startMs: 0, timestamp: '0:00' },
      { text: 'Second line', startMs: 5000, timestamp: '0:05' },
    ],
  },
  executeThrows = null,
  clipboardBehavior = 'ok', // 'ok' | 'execCommand' | 'fail'
} = {}) {
  const elements = {
    'status-badge': createMockElement('status-badge'),
    'video-info': createMockElement('video-info'),
    'video-title': createMockElement('video-title'),
    'transcript-meta': createMockElement('transcript-meta'),
    'language-row': createMockElement('language-row'),
    'language-select': createMockElement('language-select'),
    'message-box': createMockElement('message-box'),
    'content-area': createMockElement('content-area'),
    ...Object.fromEntries(['format', 'format-row', 'auto', 'source', 'refresh', 'query', 'results', 'count']
      .map(id => [id, createMockElement(id)])),
    'track-label': createMockElement('track-label'),
    'transcript-preview': createMockElement('transcript-preview'),
    'copy-btn': createMockElement('copy-btn'),
    'download-btn': createMockElement('download-btn'),
  };

  elements.source.parentElement = createMockElement('label');
  elements['message-box'].classList.add('hidden');
  elements['video-info'].classList.add('hidden');
  elements['language-row'].classList.add('hidden');
  elements['content-area'].classList.add('hidden');

  const createdLinks = [];
  const storageState = { ...storedPrefs };
  const copiedTexts = [];
  const executeCalls = [];

  const mockDocument = {
    addEventListener: () => {},
    getElementById: (id) => elements[id],
    createElement: (tag) => {
      const el = createMockElement(tag);
      if (tag === 'a') createdLinks.push(el);
      return el;
    },
    body: {
      appendChild: () => {},
    },
    execCommand: (cmd) => {
      if (cmd !== 'copy') return false;
      return clipboardBehavior === 'execCommand';
    },
  };

  const mockChrome = {
    storage: {
      session: {
        get: async () => sessionState,
        set: async patch => Object.assign(sessionState, patch),
      },
      local: {
        get: async () => ({ ...storageState }),
        set: async (patch) => Object.assign(storageState, patch),
      },
    },
    tabs: {
      query: async () => (tab ? [tab] : []),
    },
    scripting: {
      executeScript: async (call) => {
        executeCalls.push(call);
        if (executeThrows) throw executeThrows;
        const result = executeImpl ? await executeImpl(call) : executeResult;
        return [{ result }];
      },
    },
  };

  const mockNavigator = {
    clipboard: {
      writeText: async (text) => {
        if (clipboardBehavior !== 'ok') {
          throw new Error('Clipboard blocked');
        }
        copiedTexts.push(text);
      },
    },
  };

  const revokedUrls = [];
  const mockUrlApi = {
    createObjectURL: () => 'blob:mock-url',
    revokeObjectURL: (u) => revokedUrls.push(u),
  };

  const controller = createPopupController({
    document: mockDocument,
    chrome: mockChrome,
    navigator: mockNavigator,
    utils,
    extractTranscriptFromPage: () => {},
    urlApi: mockUrlApi,
  });

  return {
    controller,
    elements,
    storageState,
    copiedTexts,
    createdLinks,
    revokedUrls,
    executeCalls,
  };
}

test('auto-copies transcript on init, populates language groups, and shows metadata', async () => {
  const { controller, elements, copiedTexts } = setupPopupHarness();
  await controller.init();

  assert.equal(elements['status-badge'].textContent, 'Copied!');
  assert.equal(elements['video-title'].textContent, 'Test Video: Part 1?');
  assert.equal(elements['track-label'].textContent, 'Hindi (auto-generated)');
  assert.equal(elements['transcript-meta'].textContent, '2 segments · 4 words');
  assert.equal(elements['transcript-preview'].value, 'First line Second line');
  assert.equal(elements['content-area'].classList.contains('hidden'), false);
  assert.equal(elements['language-row'].classList.contains('hidden'), false);

  const groups = elements['language-select'].children;
  assert.equal(groups.length, 2);
  assert.equal(groups[0].label, 'Original Captions');
  assert.equal(groups[1].label, 'Auto-Translate');
  assert.equal(elements['language-select'].value, 'native:hi:a.hi');
  assert.deepEqual(copiedTexts, ['First line Second line']);
});

test('changing language dropdown saves preference, fetches new language, and copies it', async () => {
  const { controller, elements, storageState, copiedTexts, executeCalls } = setupPopupHarness({
    executeImpl: (call) => {
      const targetLang = call.args?.[0]?.targetLang;
      if (targetLang?.languageCode === 'en') {
        return {
          videoId: 'test1234567',
          title: 'Test Video: Part 1?',
          trackName: 'English (Translated)',
          selectedLanguageKey: 'tlang:en',
          availableLanguages: [
            {
              key: 'native:hi:a.hi',
              languageCode: 'hi',
              vssId: 'a.hi',
              name: 'Hindi (auto-generated)',
              isTranslated: false,
            },
            {
              key: 'tlang:en',
              languageCode: 'en',
              vssId: '',
              name: 'English',
              isTranslated: true,
            },
          ],
          segments: [{ text: 'Translated hello', startMs: 0, timestamp: '0:00' }],
        };
      }
      return {
        videoId: 'test1234567',
        title: 'Test Video: Part 1?',
        trackName: 'Hindi (auto-generated)',
        selectedLanguageKey: 'native:hi:a.hi',
        availableLanguages: [
          {
            key: 'native:hi:a.hi',
            languageCode: 'hi',
            vssId: 'a.hi',
            name: 'Hindi (auto-generated)',
            isTranslated: false,
          },
          {
            key: 'tlang:en',
            languageCode: 'en',
            vssId: '',
            name: 'English',
            isTranslated: true,
          },
        ],
        segments: [{ text: 'नमस्ते', startMs: 0, timestamp: '0:00' }],
      };
    },
  });

  await controller.init();
  assert.deepEqual(copiedTexts, ['नमस्ते']);

  elements['language-select'].value = 'tlang:en';
  await controller.handleLanguageChange();

  assert.equal(storageState.preferredLanguage, 'en');
  assert.deepEqual(executeCalls.at(-1).args[0], {
    targetLang: { languageCode: 'en', isTranslated: true, vssId: '' },
  });
  assert.equal(elements['track-label'].textContent, 'English (Translated)');
  assert.equal(elements['transcript-preview'].value, 'Translated hello');
  assert.equal(copiedTexts.at(-1), 'Translated hello');
  assert.equal(elements['language-select'].disabled, false);
});

test('keeps language selector visible when a selected language fails to load', async () => {
  const { controller, elements } = setupPopupHarness({
    executeImpl: (call) => {
      if (call.args?.[0]?.targetLang?.languageCode === 'en') {
        return {
          videoId: 'test1234567',
          title: 'Test Video: Part 1?',
          selectedLanguageKey: 'tlang:en',
          availableLanguages: [
            {
              key: 'native:hi:a.hi',
              languageCode: 'hi',
              vssId: 'a.hi',
              name: 'Hindi (auto-generated)',
              isTranslated: false,
            },
            {
              key: 'tlang:en',
              languageCode: 'en',
              vssId: '',
              name: 'English',
              isTranslated: true,
            },
          ],
          error: 'Could not load translated captions for "English".',
        };
      }
      return {
        videoId: 'test1234567',
        title: 'Test Video: Part 1?',
        trackName: 'Hindi (auto-generated)',
        selectedLanguageKey: 'native:hi:a.hi',
        availableLanguages: [
          {
            key: 'native:hi:a.hi',
            languageCode: 'hi',
            vssId: 'a.hi',
            name: 'Hindi (auto-generated)',
            isTranslated: false,
          },
          {
            key: 'tlang:en',
            languageCode: 'en',
            vssId: '',
            name: 'English',
            isTranslated: true,
          },
        ],
        segments: [{ text: 'नमस्ते', startMs: 0, timestamp: '0:00' }],
      };
    },
  });

  await controller.init();
  elements['language-select'].value = 'tlang:en';
  await controller.handleLanguageChange();

  assert.equal(elements['status-badge'].textContent, 'Previous track');
  assert.equal(elements['language-row'].classList.contains('hidden'), false);
  assert.equal(elements['message-box'].classList.contains('hidden'), false);
  assert.equal(elements['content-area'].classList.contains('hidden'), false);
  assert.equal(elements['language-select'].value, 'native:hi:a.hi');
  assert.equal(elements['transcript-preview'].value, 'नमस्ते');
});

test('toggling timestamps persists setting, updates preview, and re-copies', async () => {
  const { controller, elements, storageState, copiedTexts } = setupPopupHarness();
  await controller.init();

  elements.format.value = 'timestamps';
  await controller.handleToggleChange();

  assert.equal(storageState.format, 'timestamps');
  assert.equal(elements['transcript-meta'].textContent, '2 segments · 4 words');
  assert.equal(elements['transcript-preview'].value, '[0:00] First line\n[0:05] Second line');
  assert.equal(copiedTexts.at(-1), '[0:00] First line\n[0:05] Second line');
});

test('falls back to execCommand copy and handles total clipboard failure gracefully', async () => {
  const execHarness = setupPopupHarness({ clipboardBehavior: 'execCommand' });
  await execHarness.controller.init();
  assert.equal(execHarness.elements['status-badge'].textContent, 'Copied!');

  const failHarness = setupPopupHarness({ clipboardBehavior: 'fail' });
  await failHarness.controller.init();
  assert.equal(failHarness.elements['status-badge'].textContent, 'Copy failed');
  assert.equal(failHarness.elements['copy-btn'].textContent, 'Copy Transcript');
});

test('downloads sanitized .txt filename when Save .txt is clicked', async () => {
  const { controller, createdLinks, revokedUrls } = setupPopupHarness();
  await controller.init();

  controller.downloadTranscript();
  assert.equal(createdLinks.length, 1);
  assert.equal(createdLinks[0].download, 'Test Video_ Part 1_.txt');
  assert.equal(createdLinks[0].clicked, true);
  assert.deepEqual(revokedUrls, ['blob:mock-url']);
});

test('shows clean error on non-YouTube tabs and extraction errors', async () => {
  const nonYt = setupPopupHarness({ tab: { id: 2, url: 'https://example.com/' } });
  await nonYt.controller.init();
  assert.equal(nonYt.elements['status-badge'].textContent, 'Unavailable');
  assert.match(nonYt.elements['message-box'].textContent, /Open a YouTube video page/);

  const noCaptions = setupPopupHarness({
    executeResult: {
      title: 'Silent Video',
      error: 'No transcript or captions were found for this video.',
    },
  });
  await noCaptions.controller.init();
  assert.equal(noCaptions.elements['video-title'].textContent, 'Silent Video');
  assert.equal(noCaptions.elements['status-badge'].textContent, 'Unavailable');
});

test('reopening reuses a recent session result, refresh bypasses it, expiration triggers extraction', async () => {
  const sessionState = {};
  const first = setupPopupHarness({ sessionState });
  await first.controller.init();
  assert.equal(first.executeCalls.length, 1);
  const second = setupPopupHarness({ sessionState });
  await second.controller.init();
  assert.equal(second.executeCalls.length, 0);
  assert.deepEqual(second.copiedTexts, first.copiedTexts);
  await second.elements.refresh.trigger('click');
  assert.equal(second.executeCalls.length, 1);
  sessionState.transcriptCache[0].time -= 301000;
  const third = setupPopupHarness({ sessionState });
  await third.controller.init();
  assert.equal(third.executeCalls.length, 1);
});

test('never auto-copies another video after navigation', async () => {
  const sessionState = {};
  const first = setupPopupHarness({ sessionState });
  await first.controller.init();
  const next = setupPopupHarness({ sessionState, tab: { id: 1, url: 'https://www.youtube.com/watch?v=other123456' } });
  await next.controller.init();
  assert.equal(next.executeCalls.length, 1);
  assert.equal(next.copiedTexts.length, 0);
  assert.match(next.elements['message-box'].textContent, /video changed/);
});

test('manual mode honors selection, old timestamp setting and optional source', async () => {
  const { controller, elements, copiedTexts } = setupPopupHarness({
    storedPrefs: { autoCopy: false, includeTimestamps: true, includeSource: true },
  });
  await controller.init();
  assert.equal(elements.format.value, 'timestamps');
  assert.match(elements['transcript-preview'].value, /^Test Video: Part 1\?\nhttps:\/\/www.youtube.com\/watch\?v=test1234567\n\n\[0:00\]/);
  elements.format.value = 'plain';
  await controller.handleToggleChange();
  assert.deepEqual(copiedTexts, []);
  Object.assign(elements['transcript-preview'], { selectionStart: 0, selectionEnd: 4 });
  await controller.copyCurrentTranscript();
  assert.deepEqual(copiedTexts, ['Test']);
});

test('subtitle files omit text headers even when source is enabled', async () => {
  const { controller, elements, copiedTexts, createdLinks } = setupPopupHarness({
    storedPrefs: { format: 'vtt', includeSource: true },
  });
  await controller.init();
  assert.match(copiedTexts[0], /^WEBVTT\n\n00:00:00.000/);
  assert.equal(elements.source.disabled, true);
  controller.downloadTranscript();
  assert.equal(createdLinks[0].download, 'Test Video_ Part 1_.hi.vtt');
});
