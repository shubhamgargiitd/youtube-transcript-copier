const test = require('node:test');
const assert = require('node:assert/strict');

const {
  formatTranscript,
  sanitizeFilename,
  isSupportedYouTubeUrl,
  buildLanguageKey,
  parseLanguageKey,
} = require('../transcript-utils.js');

test('formatTranscript formats plain text as normalized single-spaced prose', () => {
  const segments = [
    { timestamp: '0:00', text: 'Hello   everyone,' },
    { timestamp: '0:03', text: 'welcome to the video.' },
  ];

  assert.equal(
    formatTranscript(segments, false),
    'Hello everyone, welcome to the video.'
  );
});

test('formatTranscript formats timestamped lines when includeTimestamps is true', () => {
  const segments = [
    { timestamp: '0:00', text: 'Intro' },
    { timestamp: '1:05:09', text: 'Deep dive' },
  ];

  assert.equal(
    formatTranscript(segments, true),
    '[0:00] Intro\n[1:05:09] Deep dive'
  );
});

test('formatTranscript handles empty or non-array inputs safely', () => {
  assert.equal(formatTranscript([], false), '');
  assert.equal(formatTranscript([], true), '');
  assert.equal(formatTranscript(null, false), '');
});

test('sanitizeFilename strips illegal Windows/macOS path characters and bounds length', () => {
  assert.equal(
    sanitizeFilename('How to Code: Fast? <Part 1/2> *Best* "Way" | 2026'),
    'How to Code_ Fast_ _Part 1_2_ _Best_ _Way_ _ 2026'
  );
  assert.equal(sanitizeFilename(''), 'transcript');
  assert.equal(sanitizeFilename('   '), 'transcript');
  assert.equal(sanitizeFilename('a'.repeat(120)).length, 80);
});

test('isSupportedYouTubeUrl validates YouTube hosts and rejects other URLs', () => {
  assert.equal(isSupportedYouTubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), true);
  assert.equal(isSupportedYouTubeUrl('https://youtube.com/shorts/abcdefghijk'), true);
  assert.equal(isSupportedYouTubeUrl('https://m.youtube.com/watch?v=dQw4w9WgXcQ'), true);

  assert.equal(isSupportedYouTubeUrl('https://www.google.com/'), false);
  assert.equal(isSupportedYouTubeUrl('chrome://extensions/'), false);
  assert.equal(isSupportedYouTubeUrl('file:///C:/test.html'), false);
  assert.equal(isSupportedYouTubeUrl('not a url'), false);
  assert.equal(isSupportedYouTubeUrl(''), false);
});

test('buildLanguageKey and parseLanguageKey round-trip native and translated options', () => {
  const nativeKey = buildLanguageKey({ languageCode: 'hi', vssId: 'a.hi', isTranslated: false });
  assert.equal(nativeKey, 'native:hi:a.hi');
  assert.deepEqual(parseLanguageKey(nativeKey), {
    languageCode: 'hi',
    vssId: 'a.hi',
    isTranslated: false,
  });

  const transKey = buildLanguageKey({ languageCode: 'en', isTranslated: true });
  assert.equal(transKey, 'tlang:en');
  assert.deepEqual(parseLanguageKey(transKey), {
    languageCode: 'en',
    vssId: '',
    isTranslated: true,
  });

  assert.equal(parseLanguageKey('invalid'), null);
  assert.equal(buildLanguageKey(null), '');
});
