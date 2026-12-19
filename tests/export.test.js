const test = require('node:test');
const assert = require('node:assert/strict');
const { formatTranscript, findMatches, videoIdFromUrl } = require('../transcript-utils.js');

const segments = [
  { timestamp: '0:01', startMs: 1234, durationMs: 2222, text: 'One [a] & two' },
  { timestamp: '0:03', startMs: 3000, durationMs: 1200, text: 'Three.' },
  { timestamp: '1:02:03', startMs: 3723000, text: 'Four' },
];

test('paragraphs separate distant captions and keep nearby text together', () => {
  assert.equal(formatTranscript(segments, 'paragraphs'), 'One [a] & two Three.\n\nFour');
});

test('SubRip uses real durations, clips overlaps and estimates missing ends', () => {
  assert.equal(formatTranscript(segments, 'srt'),
    '1\n00:00:01,234 --> 00:00:03,000\nOne [a] &amp; two\n\n' +
    '2\n00:00:03,000 --> 00:00:04,200\nThree.\n\n' +
    '3\n01:02:03,000 --> 01:02:07,000\nFour\n');
});

test('WebVTT merges simultaneous captions and escapes markup', () => {
  assert.equal(formatTranscript([{startMs: 0, text: '<test>'}, {startMs: 0, text: 'Hi'}], 'vtt'),
    'WEBVTT\n\n00:00:00.000 --> 00:00:04.000\n&lt;test&gt; Hi\n');
});

test('Markdown links go to the right video and time', () => {
  const md = formatTranscript(segments, 'md', 'abcDEF12345');
  assert.ok(md.includes('[1:02:03](https://www.youtube.com/watch?v=abcDEF12345&t=3723s) Four'));
  assert.ok(md.includes('One \\[a\\]'));
});

test('literal search ignores case, supports punctuation and spans captions', () => {
  assert.equal(findMatches(segments, '[A]')[0].segment, segments[0]);
  assert.equal(findMatches(segments, 'TWO  three.')[0].segment, segments[0]);
  assert.equal(findMatches(segments, 'three')[0].segment, segments[1]);
  assert.equal(findMatches(segments, '.*').length, 0);
  assert.equal(findMatches(segments, '   ').length, 0);
});

test('video identifiers isolate watch, Shorts, live and embed results', () => {
  for (const path of ['watch?v=', 'shorts/', 'live/', 'embed/']) {
    assert.equal(videoIdFromUrl('https://www.youtube.com/' + path + 'abcDEF12345'), 'abcDEF12345');
  }
  assert.equal(videoIdFromUrl('https://example.org/watch?v=abcDEF12345'), null);
});
