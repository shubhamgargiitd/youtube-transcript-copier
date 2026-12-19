const test = require('node:test');
const assert = require('node:assert/strict');

const { extractTranscriptFromPage } = require('../page-extractor.js');

/**
 * Runs extractTranscriptFromPage under controlled window/document/performance/fetch globals.
 */
async function runExtractor({
  href = 'https://www.youtube.com/watch?v=abcDEF12345',
  title = 'Sample Video - YouTube',
  lang = 'en',
  ytcfg = null,
  ytInitialPlayerResponse = null,
  selectors = {},
  byId = {},
  performanceEntries = [],
  fetchImpl = async () => ({ ok: false, text: async () => '', json: async () => ({}) }),
  options = {},
} = {}) {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevFetch = globalThis.fetch;
  const prevPerf = globalThis.performance;

  globalThis.window = {
    location: { href },
    ytcfg,
    ytInitialPlayerResponse,
  };

  globalThis.document = {
    title,
    documentElement: { lang },
    querySelector: (sel) => selectors[sel] ?? null,
    querySelectorAll: () => [],
    getElementById: (id) => byId[id] ?? null,
  };

  globalThis.performance = {
    getEntriesByType: (type) => (type === 'resource' ? performanceEntries : []),
  };

  globalThis.fetch = fetchImpl;

  try {
    return await extractTranscriptFromPage(options);
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.fetch = prevFetch;
    globalThis.performance = prevPerf;
  }
}

test('returns an error on non-video YouTube pages', async () => {
  const res = await runExtractor({
    href: 'https://www.youtube.com/',
  });
  assert.match(res.error, /Open a YouTube video page/i);
});

test('uses ANDROID player API when web captionTracks have exp=xpe without pot token', async () => {
  const res = await runExtractor({
    href: 'https://www.youtube.com/watch?v=_IM-YT1xfUc',
    ytcfg: { data_: { INNERTUBE_API_KEY: 'test-key' } },
    byId: {
      movie_player: {
        getPlayerResponse: () => ({
          videoDetails: { videoId: '_IM-YT1xfUc' },
          captions: {
            playerCaptionsTracklistRenderer: {
              captionTracks: [
                {
                  languageCode: 'hi',
                  vssId: 'a.hi',
                  kind: 'asr',
                  isTranslatable: true,
                  name: { simpleText: 'Hindi (auto-generated)' },
                  baseUrl: 'https://www.youtube.com/api/timedtext?v=_IM-YT1xfUc&lang=hi&exp=xpe',
                },
              ],
              translationLanguages: [
                { languageCode: 'en', languageName: { simpleText: 'English' } },
                { languageCode: 'es', languageName: { simpleText: 'Spanish' } },
              ],
            },
          },
        }),
      },
    },
    fetchImpl: async (url, init) => {
      if (url.includes('/youtubei/v1/player')) {
        const body = JSON.parse(init.body);
        assert.equal(body.context.client.clientName, 'ANDROID');
        return {
          ok: true,
          json: async () => ({
            captions: {
              playerCaptionsTracklistRenderer: {
                captionTracks: [
                  {
                    languageCode: 'hi',
                    vssId: 'a.hi',
                    kind: 'asr',
                    baseUrl: 'https://www.youtube.com/api/timedtext?v=_IM-YT1xfUc&lang=hi&android=1',
                  },
                ],
              },
            },
          }),
        };
      }
      if (url.includes('android=1')) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              events: [{ tStartMs: 0, segs: [{ utf8: 'नमस्ते' }, { utf8: ' दोस्तों' }] }],
            }),
        };
      }
      return { ok: false, text: async () => '' };
    },
  });

  assert.equal(res.videoId, '_IM-YT1xfUc');
  assert.equal(res.trackName, 'Hindi (auto-generated)');
  assert.equal(res.selectedLanguageKey, 'native:hi:a.hi');
  assert.equal(res.availableLanguages.length, 3);
  assert.deepEqual(res.segments, [{ text: 'नमस्ते दोस्तों', startMs: 0, timestamp: '0:00' }]);
});

test('auto-detects active translated player track and uses live pot URL from performance', async () => {
  const res = await runExtractor({
    href: 'https://www.youtube.com/watch?v=vidTrans123',
    byId: {
      movie_player: {
        getOption: (mod, key) =>
          mod === 'captions' && key === 'track'
            ? {
                languageCode: 'hi',
                vssId: 'a.hi',
                translationLanguage: { languageCode: 'en', languageName: 'English' },
              }
            : null,
        getPlayerResponse: () => ({
          videoDetails: { videoId: 'vidTrans123' },
          captions: {
            playerCaptionsTracklistRenderer: {
              captionTracks: [
                {
                  languageCode: 'hi',
                  vssId: 'a.hi',
                  kind: 'asr',
                  isTranslatable: true,
                  name: { simpleText: 'Hindi (auto-generated)' },
                  baseUrl: 'https://www.youtube.com/api/timedtext?v=vidTrans123&lang=hi&exp=xpe',
                },
              ],
              translationLanguages: [
                { languageCode: 'en', languageName: { simpleText: 'English' } },
              ],
            },
          },
        }),
      },
    },
    performanceEntries: [
      {
        name: 'https://www.youtube.com/api/timedtext?v=vidTrans123&lang=hi&tlang=en&pot=LIVE_POT_123&fmt=srv3',
      },
    ],
    fetchImpl: async (url) => {
      assert.ok(url.includes('pot=LIVE_POT_123'));
      assert.ok(url.includes('tlang=en'));
      return {
        ok: true,
        text: async () =>
          JSON.stringify({
            events: [{ tStartMs: 2500, segs: [{ utf8: 'Hey everyone' }] }],
          }),
      };
    },
  });

  assert.equal(res.trackName, 'English (Translated)');
  assert.equal(res.selectedLanguageKey, 'tlang:en');
  assert.deepEqual(res.segments, [{ text: 'Hey everyone', startMs: 2500, timestamp: '0:02' }]);
});

test('triggers CC button briefly to harvest pot when requesting an explicit translation', async () => {
  let ccPressed = false;
  let setTrackArgs = null;
  const perfEntries = [];

  const res = await runExtractor({
    href: 'https://www.youtube.com/watch?v=harvestVid1',
    options: {
      targetLang: { languageCode: 'es', isTranslated: true, vssId: '' },
    },
    performanceEntries: perfEntries,
    selectors: {
      '.ytp-subtitles-button': {
        getAttribute: (attr) => (attr === 'aria-pressed' ? String(ccPressed) : null),
        click: () => {
          ccPressed = !ccPressed;
          if (ccPressed) {
            perfEntries.push({
              name: 'https://www.youtube.com/api/timedtext?v=harvestVid1&lang=en&pot=MINTED_POT',
            });
          }
        },
      },
    },
    byId: {
      movie_player: {
        getOption: () => null,
        setOption: (_mod, _key, val) => {
          setTrackArgs = val;
        },
        getPlayerResponse: () => ({
          videoDetails: { videoId: 'harvestVid1' },
          captions: {
            playerCaptionsTracklistRenderer: {
              captionTracks: [
                {
                  languageCode: 'en',
                  vssId: '.en',
                  isTranslatable: true,
                  name: { simpleText: 'English' },
                  baseUrl: 'https://www.youtube.com/api/timedtext?v=harvestVid1&lang=en&exp=xpe',
                },
              ],
              translationLanguages: [
                { languageCode: 'es', languageName: { simpleText: 'Spanish' } },
              ],
            },
          },
        }),
      },
    },
    fetchImpl: async (url) => {
      if (url.includes('pot=MINTED_POT') && url.includes('tlang=es')) {
        return {
          ok: true,
          text: async () => '<timedtext><p t="3661000" d="1000"><s>Hola &amp; bienvenidos</s></p></timedtext>',
        };
      }
      return { ok: false, text: async () => '' };
    },
  });

  assert.equal(ccPressed, false, 'Should restore CC button to unpressed afterward');
  assert.equal(setTrackArgs.translationLanguage.languageCode, 'es');
  assert.equal(res.trackName, 'Spanish (Translated)');
  assert.deepEqual(res.segments, [
    { text: 'Hola & bienvenidos', startMs: 3661000, durationMs: 1000, timestamp: '1:01:01' },
  ]);
});

test('reads modern engagement-panel-searchable-transcript DOM with transcript-segment-view-model', async () => {
  const panelEl = {
    getAttribute: (attr) =>
      attr === 'visibility' ? 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED' : null,
    querySelectorAll: (sel) => {
      if (sel === 'transcript-segment-view-model') {
        return [
          {
            querySelector: (s) =>
              s.includes('Timestamp')
                ? { textContent: '0:00' }
                : { textContent: 'हे एवरीवन वेलकम बैक' },
          },
          {
            querySelector: (s) =>
              s.includes('Timestamp')
                ? { textContent: '0:07' }
                : { textContent: "chrome's एक्सटेंशन" },
          },
        ];
      }
      return [];
    },
  };

  const res = await runExtractor({
    href: 'https://www.youtube.com/watch?v=domModern12',
    selectors: {
      'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"]':
        panelEl,
    },
  });

  assert.deepEqual(res.segments, [
    { text: 'हे एवरीवन वेलकम बैक', startMs: 0, timestamp: '0:00' },
    { text: "chrome's एक्सटेंशन", startMs: 7000, timestamp: '0:07' },
  ]);
});

test('opens legacy DOM transcript panel when closed, extracts segments, and closes it afterward', async () => {
  let panelOpened = false;
  let panelClosed = false;

  const panelEl = {
    getAttribute: () => 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN',
    querySelectorAll: (sel) => {
      if (sel === 'ytd-transcript-segment-renderer' && panelOpened) {
        return [
          {
            querySelector: (s) =>
              s === '.segment-timestamp'
                ? { textContent: '0:04' }
                : { textContent: 'Legacy DOM segment &amp; more' },
          },
        ];
      }
      return [];
    },
  };

  const res = await runExtractor({
    href: 'https://www.youtube.com/watch?v=domLegacy12',
    selectors: {
      'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-transcript"]':
        panelEl,
      'ytd-video-description-transcript-section-renderer button': {
        click: () => {
          panelOpened = true;
        },
      },
      'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"] #visibility-button button, ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-transcript"] #visibility-button button':
        {
          click: () => {
            panelClosed = true;
          },
        },
    },
  });

  assert.equal(panelOpened, true);
  assert.equal(panelClosed, true);
  assert.deepEqual(res.segments, [
    { text: 'Legacy DOM segment & more', startMs: 4000, timestamp: '0:04' },
  ]);
});

test('parses srv1 XML captionTracks and ignores stale movie_player responses after SPA navigation', async () => {
  const res = await runExtractor({
    href: 'https://www.youtube.com/shorts/newShort123',
    selectors: {
      'ytd-reel-video-renderer[is-active] h2.title': { textContent: 'New Short' },
    },
    byId: {
      movie_player: {
        getPlayerResponse: () => ({
          videoDetails: { videoId: 'oldVideo999' },
          captions: {
            playerCaptionsTracklistRenderer: {
              captionTracks: [
                {
                  languageCode: 'en',
                  baseUrl: 'https://www.youtube.com/api/timedtext?v=oldVideo999',
                },
              ],
            },
          },
        }),
      },
    },
    fetchImpl: async (url) => {
      if (url.includes('/watch?v=newShort123')) {
        return {
          ok: true,
          text: async () =>
            `..."captionTracks":[{"languageCode":"en","vssId":".en","name":{"simpleText":"English"},"baseUrl":"https://www.youtube.com/api/timedtext?v=newShort123&lang=en"}]...`,
        };
      }
      if (url.includes('v=newShort123') && url.includes('&fmt=json3')) {
        return { ok: true, text: async () => '' };
      }
      if (url.includes('v=newShort123')) {
        return {
          ok: true,
          text: async () =>
            '<transcript><text start="1.5" dur="2.0">It&#39;s &amp; <i>works</i> &#x2192; ok</text></transcript>',
        };
      }
      return { ok: false, text: async () => '' };
    },
  });

  assert.equal(res.videoId, 'newShort123');
  assert.equal(res.title, 'New Short');
  assert.deepEqual(res.segments, [
    { text: "It's & works → ok", startMs: 1500, durationMs: 2000, timestamp: '0:01' },
  ]);
});

test('returns translation-specific error when explicit translation fails while preserving availableLanguages', async () => {
  const res = await runExtractor({
    href: 'https://www.youtube.com/watch?v=failTrans12',
    options: { targetLang: { languageCode: 'fr', isTranslated: true, vssId: '' } },
    byId: {
      movie_player: {
        getPlayerResponse: () => ({
          videoDetails: { videoId: 'failTrans12' },
          captions: {
            playerCaptionsTracklistRenderer: {
              captionTracks: [
                {
                  languageCode: 'en',
                  vssId: '.en',
                  isTranslatable: true,
                  name: { simpleText: 'English' },
                  baseUrl: 'https://www.youtube.com/api/timedtext?v=failTrans12&lang=en&exp=xpe',
                },
              ],
              translationLanguages: [
                { languageCode: 'fr', languageName: { simpleText: 'French' } },
              ],
            },
          },
        }),
      },
    },
  });

  assert.match(res.error, /Could not load translated captions for "French"/);
  assert.equal(res.availableLanguages.length, 2);
});
