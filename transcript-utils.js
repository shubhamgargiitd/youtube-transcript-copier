(function (root) {
  'use strict';

  function videoLink(id, startMs) {
    const url = 'https://www.youtube.com/watch?v=' + encodeURIComponent(id);
    return startMs == null ? url : url + '&t=' + Math.floor(startMs / 1000) + 's';
  }

  function subtitleTime(ms, vtt) {
    const two = n => String(Math.floor(n)).padStart(2, '0');
    return [two(ms / 3600000), two(ms / 60000 % 60), two(ms / 1000 % 60)].join(':') +
      (vtt ? '.' : ',') + String(ms % 1000).padStart(3, '0');
  }

  function subtitles(segments, vtt) {
    const cues = [];
    for (const segment of segments) {
      const start = Math.max(0, Math.round(segment.startMs) || 0);
      const previous = cues.at(-1);
      if (previous && previous.start === start) {
        previous.text += ' ' + segment.text;
      } else {
        cues.push({ start, text: segment.text, duration: segment.durationMs });
      }
    }
    const body = cues.map(({ start, text, duration }, i) => {
      const next = cues[i + 1]?.start;
      const end = Math.min(next ?? Infinity, start + (duration > 0 ? duration : 4000));
      const line = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return (vtt ? '' : (i + 1) + '\n') + subtitleTime(start, vtt) + ' --> ' +
        subtitleTime(Math.max(start + 1, end), vtt) + '\n' + line;
    });
    return (vtt ? 'WEBVTT\n\n' : '') + body.join('\n\n') + '\n';
  }

  function formatTranscript(segments, format, videoId) {
    if (!Array.isArray(segments) || !segments.length) return '';
    if (format === 'srt' || format === 'vtt') return subtitles(segments, format === 'vtt');
    if (format === 'md') {
      return segments.map(seg => '[' + seg.timestamp + '](' + videoLink(videoId, seg.startMs) +
        ') ' + seg.text.replace(/[\\<>*_`\[\]]/g, '\\$&')).join('\n\n');
    }
    if (format === true || format === 'timestamps') {
      return segments.map(seg => '[' + seg.timestamp + '] ' + seg.text).join('\n');
    }
    const lines = [];
    let line = '';
    let previous;
    for (const seg of segments) {
      const text = seg.text.replace(/\s+/g, ' ').trim();
      if (!text) continue;
      if (format === 'paragraphs' && line) {
        const gap = seg.startMs - previous.startMs;
        if (gap >= 8000 || line.length >= 650 ||
            (line.length >= 260 && /[.!?।。！？]["'”)]?$/.test(line))) {
          lines.push(line);
          line = '';
        }
      }
      line += (line ? ' ' : '') + text;
      previous = seg;
    }
    if (line) lines.push(line);
    return lines.join('\n\n');
  }

  function videoIdFromUrl(url) {
    if (!isSupportedYouTubeUrl(url)) return null;
    const parsed = new URL(url);
    return parsed.searchParams.get('v') ||
      parsed.pathname.match(/^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})/)?.[1] || null;
  }

  // Match literal phrases even across caption boundaries.
  function findMatches(segments, query) {
    const needle = query.trim().replace(/\s+/g, ' ');
    if (!needle) return [];
    const pattern = new RegExp(needle.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'), 'giu');
    const text = segments.map(s => s.text).join(' ');
    const matches = [];
    let index = 0;
    let start = 0;
    for (const hit of text.matchAll(pattern)) {
      while (index < segments.length - 1 && start + segments[index].text.length < hit.index) {
        start += segments[index++].text.length + 1;
      }
      const end = hit.index + hit[0].length;
      matches.push({
        segment: segments[index],
        quote: text.slice(start, Math.max(end, start + segments[index].text.length)),
        before: text.slice(Math.max(start, hit.index - 42), hit.index),
        match: hit[0],
        after: text.slice(end, Math.min(end + 65, start + segments[index].text.length)),
      });
    }
    return matches;
  }

  /**
   * Sanitizes a video title into a safe .txt filename stem.
   */
  function sanitizeFilename(title) {
    const cleaned = String(title || '')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .replace(/[\x00-\x1f]/g, '')
      .trim()
      .slice(0, 80)
      .replace(/\.+$/, '')
      .replace(/^(con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/i, '_$1');
    return cleaned || 'transcript';
  }

  /**
   * Checks whether a URL belongs to a supported YouTube host.
   */
  function isSupportedYouTubeUrl(rawUrl) {
    if (!rawUrl) return false;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return false;
      }
      return (
        parsed.hostname === 'www.youtube.com' ||
        parsed.hostname === 'youtube.com' ||
        parsed.hostname === 'm.youtube.com'
      );
    } catch {
      return false;
    }
  }

  /**
   * Builds a stable option value key for a native or translated caption option.
   */
  function buildLanguageKey(option) {
    if (!option || !option.languageCode) return '';
    if (option.isTranslated) {
      return `tlang:${option.languageCode}`;
    }
    return `native:${option.languageCode}:${option.vssId || ''}`;
  }

  /**
   * Parses a language option key back into a target language descriptor.
   */
  function parseLanguageKey(key) {
    if (!key || typeof key !== 'string') return null;
    if (key.startsWith('tlang:')) {
      return {
        languageCode: key.slice('tlang:'.length),
        isTranslated: true,
        vssId: '',
      };
    }
    if (key.startsWith('native:')) {
      const rest = key.slice('native:'.length);
      const colonIdx = rest.indexOf(':');
      if (colonIdx === -1) {
        return { languageCode: rest, isTranslated: false, vssId: '' };
      }
      return {
        languageCode: rest.slice(0, colonIdx),
        isTranslated: false,
        vssId: rest.slice(colonIdx + 1),
      };
    }
    return null;
  }

  const api = {
    formatTranscript,
    videoLink,
    findMatches,
    videoIdFromUrl,
    sanitizeFilename,
    isSupportedYouTubeUrl,
    buildLanguageKey,
    parseLanguageKey,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.TranscriptUtils = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
