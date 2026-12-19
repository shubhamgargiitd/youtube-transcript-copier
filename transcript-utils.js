(function (root) {
  'use strict';

  /**
   * Formats transcript segments either as continuous prose or timestamped lines.
   */
  function formatTranscript(segments, includeTimestamps) {
    if (!Array.isArray(segments) || segments.length === 0) return '';
    if (includeTimestamps) {
      return segments.map((seg) => `[${seg.timestamp}] ${seg.text}`).join('\n');
    }
    return segments
      .map((seg) => seg.text)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Sanitizes a video title into a safe .txt filename stem.
   */
  function sanitizeFilename(title) {
    const cleaned = String(title || '')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .trim()
      .slice(0, 80);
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
