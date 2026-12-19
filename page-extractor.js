/**
 * Executed in the active YouTube tab's MAIN world via chrome.scripting.executeScript
 * so it has direct access to YouTube's player state, performance entries, and DOM.
 * Must remain completely self-contained with no external closure dependencies.
 */
async function extractTranscriptFromPage(options = {}) {
  if (!['www.youtube.com', 'youtube.com', 'm.youtube.com'].includes(new URL(window.location.href).hostname)) {
    return { error: 'Open a YouTube video page to copy its transcript.' };
  }
  const request = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(6000) });
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const formatMs = (ms) => {
    const totalSeconds = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const secStr = String(seconds).padStart(2, '0');
    if (hours > 0) {
      return `${hours}:${String(minutes).padStart(2, '0')}:${secStr}`;
    }
    return `${minutes}:${secStr}`;
  };

  const decodeEntities = (input) => {
    if (!input) return '';
    const named = {
      amp: '&',
      lt: '<',
      gt: '>',
      quot: '"',
      apos: "'",
      nbsp: ' ',
    };
    return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity) => {
      if (entity[0] === '#') {
        const isHex = entity[1] === 'x' || entity[1] === 'X';
        const code = parseInt(entity.slice(isHex ? 2 : 1), isHex ? 16 : 10);
        return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : match;
      }
      return named[entity] ?? match;
    });
  };

  const cleanText = (text) =>
    decodeEntities(String(text || '').replace(/<\/?(?:i|b|u|s|font|br|ruby|rt)\b[^>]*>/gi, ' '))
      .replace(/\s+/g, ' ')
      .trim();

  const buildLangKey = (opt) => {
    if (!opt || !opt.languageCode) return '';
    return opt.isTranslated
      ? `tlang:${opt.languageCode}`
      : `native:${opt.languageCode}:${opt.vssId || ''}`;
  };

  const getVideoId = () => {
    const url = new URL(window.location.href);
    const vParam = url.searchParams.get('v');
    if (vParam) return vParam;
    const match = url.pathname.match(/^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})/);
    return match ? match[1] : null;
  };

  const getVideoTitle = () => {
    const selectors = [
      'h1.ytd-watch-metadata yt-formatted-string',
      '#title h1 yt-formatted-string',
      'ytd-reel-video-renderer[is-active] h2.title',
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el?.textContent?.trim()) return el.textContent.trim();
    }
    return document.title.replace(/\s*-\s*YouTube$/, '').trim() || 'YouTube Video';
  };

  const videoId = getVideoId();
  if (!videoId) {
    return { error: 'Open a YouTube video page (watch or Shorts) to copy its transcript.' };
  }

  const title = getVideoTitle();

  let cachedWatchHtml = null;
  const fetchWatchHtml = async () => {
    if (cachedWatchHtml !== null) return cachedWatchHtml;
    try {
      const res = await request(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`, {
        credentials: 'include',
      });
      cachedWatchHtml = res.ok ? await res.text() : '';
    } catch {
      cachedWatchHtml = '';
    }
    return cachedWatchHtml;
  };

  const getApiKey = async () => {
    const cfg = window.ytcfg?.data_ || {};
    let apiKey = window.ytcfg?.get?.('INNERTUBE_API_KEY') || cfg.INNERTUBE_API_KEY;
    if (!apiKey) {
      const html = await fetchWatchHtml();
      apiKey = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1] || '';
    }
    return apiKey;
  };

  const parseJsonArrayAt = (source, keyName) => {
    const marker = `"${keyName}":`;
    const idx = source.indexOf(marker);
    if (idx === -1) return null;
    const start = source.indexOf('[', idx + marker.length);
    if (start === -1) return null;

    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < source.length; i++) {
      const ch = source[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '[') {
        depth++;
      } else if (ch === ']') {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(source.slice(start, i + 1));
          } catch {
            return null;
          }
        }
      }
    }
    return null;
  };

  const makeSegment = (text, startMs, duration) => {
    const segment = { text, startMs, timestamp: formatMs(startMs) };
    if (Number.isFinite(duration) && duration > 0) segment.durationMs = Math.round(duration);
    return segment;
  };

  const parseTimedTextPayload = (raw) => {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return [];

    // Format 1: JSON3
    if (trimmed.startsWith('{')) {
      try {
        const data = JSON.parse(trimmed);
        const segments = [];
        for (const ev of data.events || []) {
          if (!ev.segs) continue;
          const text = cleanText(ev.segs.map((s) => s.utf8 || '').join(''));
          if (!text) continue;
          const startMs = Number(ev.tStartMs || 0);
          segments.push(makeSegment(text, startMs, Number(ev.dDurationMs)));
        }
        return segments;
      } catch {
        return [];
      }
    }

    // Format 2: srv1 XML (<text start="1.5" dur="2.0">...</text>)
    const segments = [];
    const textRegex = /<text\s+[^>]*start="([^"]+)"[^>]*>([\s\S]*?)<\/text>/g;
    let m;
    while ((m = textRegex.exec(trimmed)) !== null) {
      const startMs = Math.round(parseFloat(m[1]) * 1000);
      const text = cleanText(m[2]);
      if (text) {
        segments.push(makeSegment(text, startMs, Number(m[0].match(/\bdur="([^"]+)"/)?.[1]) * 1000));
      }
    }
    if (segments.length > 0) return segments;

    // Format 3: srv3 XML (<p t="1500" d="2000">...</p>)
    const pRegex = /<p\s+[^>]*t="(\d+)"[^>]*>([\s\S]*?)<\/p>/g;
    while ((m = pRegex.exec(trimmed)) !== null) {
      const startMs = Number(m[1]);
      const text = cleanText(m[2]);
      if (text) {
        segments.push(makeSegment(text, startMs, Number(m[0].match(/\bd="(\d+)"/)?.[1])));
      }
    }
    return segments;
  };

  const fetchTimedTextUrl = async (rawUrl) => {
    if (!rawUrl) return [];
    try {
      const urlObj = new URL(rawUrl, 'https://www.youtube.com');
      urlObj.searchParams.set('fmt', 'json3');
      const res = await request(urlObj.toString(), { credentials: 'include' });
      if (res.ok) {
        const segs = parseTimedTextPayload(await res.text());
        if (segs.length > 0) return segs;
      }
    } catch {
      // Fall back to original format below
    }

    try {
      const res = await request(rawUrl, { credentials: 'include' });
      if (res.ok) {
        return parseTimedTextPayload(await res.text());
      }
    } catch {
      // Ignore
    }
    return [];
  };

  // Discover web captionTracks & translationLanguages
  let webTracks = null;
  let translationLanguages = [];
  const player = document.getElementById('movie_player');
  const playerResp = player?.getPlayerResponse?.();

  if (playerResp?.videoDetails?.videoId === videoId) {
    const renderer = playerResp?.captions?.playerCaptionsTracklistRenderer;
    if (renderer?.captionTracks) webTracks = renderer.captionTracks;
    if (renderer?.translationLanguages) translationLanguages = renderer.translationLanguages;
  }

  if (!webTracks && window.ytInitialPlayerResponse?.videoDetails?.videoId === videoId) {
    const renderer = window.ytInitialPlayerResponse?.captions?.playerCaptionsTracklistRenderer;
    if (renderer?.captionTracks) webTracks = renderer.captionTracks;
    if (renderer?.translationLanguages) translationLanguages = renderer.translationLanguages;
  }

  if (!webTracks || (translationLanguages.length === 0 && webTracks.some((t) => t.isTranslatable))) {
    const html = await fetchWatchHtml();
    if (html) {
      if (!webTracks) webTracks = parseJsonArrayAt(html, 'captionTracks');
      if (translationLanguages.length === 0) {
        translationLanguages = parseJsonArrayAt(html, 'translationLanguages') || [];
      }
    }
  }

  // Fetch ANDROID client player tracks (works without pot for native tracks)
  let androidTracksCache = null;
  const getAndroidTracks = async () => {
    if (androidTracksCache !== null) return androidTracksCache;
    try {
      const apiKey = await getApiKey();
      if (!apiKey) {
        androidTracksCache = [];
        return androidTracksCache;
      }
      const res = await request(
        `https://www.youtube.com/youtubei/v1/player?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            context: {
              client: {
                clientName: 'ANDROID',
                clientVersion: '20.10.38',
                hl: document.documentElement?.lang || 'en',
                gl: 'US',
              },
            },
            videoId,
          }),
        }
      );
      if (!res.ok) {
        androidTracksCache = [];
        return androidTracksCache;
      }
      const data = await res.json();
      androidTracksCache = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    } catch {
      androidTracksCache = [];
    }
    return androidTracksCache;
  };

  if (!Array.isArray(webTracks) || webTracks.length === 0) {
    const androidTracks = await getAndroidTracks();
    if (androidTracks.length > 0) {
      webTracks = androidTracks;
    }
  }

  const normalizedNativeTracks = (Array.isArray(webTracks) ? webTracks : []).map((t) => ({
    languageCode: t.languageCode,
    vssId: t.vssId || '',
    kind: t.kind || '',
    name: t.name?.simpleText || t.name?.runs?.map((r) => r.text).join('') || t.languageCode,
    isTranslatable: Boolean(t.isTranslatable),
    isTranslated: false,
    baseUrl: t.baseUrl,
  }));

  const canTranslate = normalizedNativeTracks.some((t) => t.isTranslatable);
  const normalizedTranslations = canTranslate
    ? (Array.isArray(translationLanguages) ? translationLanguages : [])
        .map((lang) => ({
          languageCode: lang.languageCode,
          vssId: '',
          kind: 'translation',
          name:
            lang.languageName?.simpleText ||
            lang.languageName?.runs?.map((r) => r.text).join('') ||
            lang.languageCode,
          isTranslated: true,
        }))
        .filter((t) => t.languageCode)
    : [];

  const availableLanguages = [
    ...normalizedNativeTracks.map((t) => ({
      key: buildLangKey(t),
      languageCode: t.languageCode,
      vssId: t.vssId,
      name: t.name,
      isTranslated: false,
      kind: t.kind,
    })),
    ...normalizedTranslations.map((t) => ({
      key: buildLangKey(t),
      languageCode: t.languageCode,
      vssId: '',
      name: t.name,
      isTranslated: true,
      kind: 'translation',
    })),
  ];

  const findBestNativeTrack = (tracks, langCode, vssId) => {
    if (!tracks.length) return null;
    if (vssId) {
      const exactVss = tracks.find((t) => t.vssId === vssId);
      if (exactVss) return exactVss;
    }
    if (langCode) {
      const norm = langCode.toLowerCase();
      const base = norm.split('-')[0];
      return (
        tracks.find((t) => t.kind !== 'asr' && t.languageCode.toLowerCase() === norm) ||
        tracks.find((t) => t.languageCode.toLowerCase() === norm) ||
        tracks.find(
          (t) => t.kind !== 'asr' && t.languageCode.toLowerCase().split('-')[0] === base
        ) ||
        tracks.find((t) => t.languageCode.toLowerCase().split('-')[0] === base) ||
        null
      );
    }
    return null;
  };

  const resolveTargetLanguage = () => {
    // 1. Explicit selection from popup dropdown
    if (options?.targetLang?.languageCode) {
      const req = options.targetLang;
      if (!req.isTranslated) {
        const nativeMatch = findBestNativeTrack(
          normalizedNativeTracks,
          req.languageCode,
          req.vssId
        );
        if (nativeMatch) {
          return {
            ...nativeMatch,
            key: buildLangKey(nativeMatch),
            baseTrack: nativeMatch,
          };
        }
      }
      if (canTranslate) {
        const transMatch =
          normalizedTranslations.find((t) => t.languageCode === req.languageCode) || {
            languageCode: req.languageCode,
            name: req.languageCode,
            isTranslated: true,
            vssId: '',
          };
        const baseTrack =
          normalizedNativeTracks.find((t) => t.isTranslatable) || normalizedNativeTracks[0];
        return {
          ...transMatch,
          key: buildLangKey(transMatch),
          baseTrack,
        };
      }
    }

    // 2. Saved language preference from extension storage
    if (options?.preferredLanguage && normalizedNativeTracks.length > 0) {
      const nativeMatch = findBestNativeTrack(normalizedNativeTracks, options.preferredLanguage);
      if (nativeMatch) {
        return {
          ...nativeMatch,
          key: buildLangKey(nativeMatch),
          baseTrack: nativeMatch,
        };
      }
      if (canTranslate) {
        const transMatch = normalizedTranslations.find(
          (t) => t.languageCode === options.preferredLanguage
        );
        if (transMatch) {
          const baseTrack =
            normalizedNativeTracks.find((t) => t.isTranslatable) || normalizedNativeTracks[0];
          return {
            ...transMatch,
            key: buildLangKey(transMatch),
            baseTrack,
          };
        }
      }
    }

    // 3. Currently active caption track in the YouTube video player
    const activePlayerTrack = player?.getOption?.('captions', 'track');
    if (activePlayerTrack?.translationLanguage?.languageCode && canTranslate) {
      const tCode = activePlayerTrack.translationLanguage.languageCode;
      const transMatch = normalizedTranslations.find((t) => t.languageCode === tCode) || {
        languageCode: tCode,
        name: activePlayerTrack.translationLanguage.languageName || tCode,
        isTranslated: true,
        vssId: '',
      };
      const baseTrack =
        findBestNativeTrack(
          normalizedNativeTracks,
          activePlayerTrack.languageCode,
          activePlayerTrack.vssId
        ) ||
        normalizedNativeTracks.find((t) => t.isTranslatable) ||
        normalizedNativeTracks[0];
      if (baseTrack) {
        return {
          ...transMatch,
          key: buildLangKey(transMatch),
          baseTrack,
        };
      }
    }
    if (activePlayerTrack?.languageCode && normalizedNativeTracks.length > 0) {
      const nativeMatch = findBestNativeTrack(
        normalizedNativeTracks,
        activePlayerTrack.languageCode,
        activePlayerTrack.vssId
      );
      if (nativeMatch) {
        return {
          ...nativeMatch,
          key: buildLangKey(nativeMatch),
          baseTrack: nativeMatch,
        };
      }
    }

    // 4. Default: native English -> first manual track -> first native track
    if (normalizedNativeTracks.length > 0) {
      const pageLang = (document.documentElement?.lang || 'en').split('-')[0].toLowerCase();
      const defaultNative =
        findBestNativeTrack(normalizedNativeTracks, pageLang) ||
        findBestNativeTrack(normalizedNativeTracks, 'en') ||
        normalizedNativeTracks.find((t) => t.kind !== 'asr') ||
        normalizedNativeTracks[0];
      return {
        ...defaultNative,
        key: buildLangKey(defaultNative),
        baseTrack: defaultNative,
      };
    }

    return null;
  };

  const buildUrlWithPot = (baseUrl, pot, tlangCode) => {
    const u = new URL(baseUrl, 'https://www.youtube.com');
    if (pot && !u.searchParams.has('pot')) {
      u.searchParams.set('pot', pot);
    }
    if (tlangCode) {
      u.searchParams.set('tlang', tlangCode);
    }
    return u.toString();
  };

  const parseTimestamp = (stamp) => {
    const parts = stamp.split(':');
    return parts.reduce((seconds, n) => seconds * 60 + Number(n), 0) * 1000 || 0;
  };

  const readDomSegments = () => {
    const panelSelectors = [
      'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"]',
      'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-transcript"]',
    ];
    let panel = null;
    for (const sel of panelSelectors) {
      const candidate = document.querySelector(sel);
      if (candidate) {
        panel = candidate;
        break;
      }
    }

    const root = panel || document;
    const modernNodes = root.querySelectorAll('transcript-segment-view-model');
    if (modernNodes.length > 0) {
      const segs = [];
      for (const node of modernNodes) {
        const ts =
          node.querySelector('.ytwTranscriptSegmentViewModelTimestamp')?.textContent?.trim() ||
          '0:00';
        const text = cleanText(
          node.querySelector('span[role="text"], .yt-core-attributed-string')?.textContent || ''
        );
        if (text) segs.push({ text, startMs: parseTimestamp(ts), timestamp: ts });
      }
      if (segs.length > 0) return segs;
    }

    const legacyNodes = root.querySelectorAll('ytd-transcript-segment-renderer');
    if (legacyNodes.length > 0) {
      const segs = [];
      for (const node of legacyNodes) {
        const ts = node.querySelector('.segment-timestamp')?.textContent?.trim() || '0:00';
        const text = cleanText(node.querySelector('.segment-text')?.textContent || '');
        if (text) segs.push({ text, startMs: parseTimestamp(ts), timestamp: ts });
      }
      if (segs.length > 0) return segs;
    }

    return [];
  };

  const tryDomTranscriptPanel = async () => {
    const panelSelectors = [
      'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"]',
      'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-transcript"]',
    ];

    const expandedPanel = panelSelectors
      .map((sel) => document.querySelector(sel))
      .find((el) => el?.getAttribute('visibility') === 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED');

    if (expandedPanel) {
      const existing = readDomSegments();
      if (existing.length > 0) return existing;
    }

    const findShowTranscriptBtn = () =>
      document.querySelector('ytd-video-description-transcript-section-renderer button') ||
      document.querySelector('button[aria-label="Show transcript"]');

    let btn = findShowTranscriptBtn();
    if (!btn) {
      const expandBtn = document.querySelector('ytd-text-inline-expander #expand');
      if (expandBtn) {
        expandBtn.click();
        await sleep(250);
        btn = findShowTranscriptBtn();
      }
    }

    if (!btn) return null;

    btn.click();

    let segments = [];
    for (let i = 0; i < 24; i++) {
      await sleep(150);
      segments = readDomSegments();
      if (segments.length > 0) break;
    }

    if (!expandedPanel) {
      const closeBtn = document.querySelector(
        'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"] #visibility-button button, ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-transcript"] #visibility-button button'
      );
      closeBtn?.click();
    }

    return segments.length > 0 ? segments : null;
  };

  const target = resolveTargetLanguage();

  let usedTarget = target;
  const fetchWithTarget = async (activeTarget) => {
    if (!activeTarget) return null;

    const findTimedTextResourceInfoFor = (t) => {
      const entries =
        typeof performance !== 'undefined' && performance.getEntriesByType
          ? performance.getEntriesByType('resource')
          : [];
      let pot = null;
      let exactTranslatedUrl = null;

      for (let i = entries.length - 1; i >= 0; i--) {
        const name = entries[i]?.name;
        if (!name || !name.includes('/api/timedtext') || !name.includes(`v=${videoId}`)) {
          continue;
        }
        try {
          const u = new URL(name);
          const entryPot = u.searchParams.get('pot');
          if (entryPot && !pot) pot = entryPot;
          if (
            t?.isTranslated &&
            u.searchParams.get('tlang') === t.languageCode &&
            !exactTranslatedUrl
          ) {
            exactTranslatedUrl = name;
          }
          if (pot && (!t?.isTranslated || exactTranslatedUrl)) break;
        } catch {
          // Ignore malformed URLs
        }
      }
      return { pot, exactTranslatedUrl };
    };

    const tryWeb = async (potInfo) => {
      if (activeTarget.isTranslated && potInfo.exactTranslatedUrl) {
        const segs = await fetchTimedTextUrl(potInfo.exactTranslatedUrl);
        if (segs.length > 0) return segs;
      }
      const baseUrl = activeTarget.baseTrack?.baseUrl;
      if (!baseUrl) return null;

      if (potInfo.pot || !baseUrl.includes('exp=xpe')) {
        const url = buildUrlWithPot(
          baseUrl,
          potInfo.pot,
          activeTarget.isTranslated ? activeTarget.languageCode : null
        );
        const segs = await fetchTimedTextUrl(url);
        if (segs.length > 0) return segs;
      }
      return null;
    };

    const initialInfo = findTimedTextResourceInfoFor(activeTarget);
    if (initialInfo.exactTranslatedUrl || initialInfo.pot) {
      const segs = await tryWeb(initialInfo);
      if (segs) return segs;
    }

    if (!activeTarget.isTranslated) {
      const androidTracks = await getAndroidTracks();
      const match = findBestNativeTrack(
        androidTracks,
        activeTarget.languageCode,
        activeTarget.vssId
      );
      if (match?.baseUrl) {
        const segs = await fetchTimedTextUrl(match.baseUrl);
        if (segs.length > 0) return segs;
      }
    }

    if (!initialInfo.exactTranslatedUrl && !initialInfo.pot) {
      const directWeb = await tryWeb(initialInfo);
      if (directWeb) return directWeb;
    }

    // Harvest a live pot token by briefly toggling player CC
    const ccBtn = document.querySelector('.ytp-subtitles-button');
    if (ccBtn) {
      const wasPressed = ccBtn.getAttribute('aria-pressed') === 'true';
      const prevTrack = player?.getOption?.('captions', 'track');
      try {
        try {
          player?.loadModule?.('captions');
        } catch {
          // Ignore
        }
        if (!wasPressed) {
          ccBtn.click();
          await sleep(250);
        }
        if (activeTarget.isTranslated && player?.setOption && activeTarget.baseTrack) {
          player.setOption('captions', 'track', {
            languageCode: activeTarget.baseTrack.languageCode,
            translationLanguage: {
              languageCode: activeTarget.languageCode,
              languageName: activeTarget.name,
            },
          });
        }

        for (let i = 0; i < 12; i++) {
          await sleep(150);
          const harvested = findTimedTextResourceInfoFor(activeTarget);
          if (harvested.exactTranslatedUrl || harvested.pot) {
            const segs = await tryWeb(harvested);
            if (segs) return segs;
            break;
          }
        }
      } catch {
        // Ignore player errors
      } finally {
        try {
          if (activeTarget.isTranslated && player?.setOption && prevTrack) {
            player.setOption('captions', 'track', prevTrack);
          }
          if (!wasPressed && ccBtn.getAttribute('aria-pressed') === 'true') {
            ccBtn.click();
          }
        } catch {
          // Ignore restore errors
        }
      }
    }

    return null;
  };

  let segments = await fetchWithTarget(usedTarget);

  // If auto-selected translation failed on initial popup open, fall back cleanly to native track
  if (!segments && !options?.targetLang && usedTarget?.isTranslated && usedTarget.baseTrack) {
    const nativeFallback = {
      ...usedTarget.baseTrack,
      key: buildLangKey(usedTarget.baseTrack),
      baseTrack: usedTarget.baseTrack,
    };
    usedTarget = nativeFallback;
    segments = await fetchWithTarget(usedTarget);
  }

  // Final fallback: read YouTube's transcript panel DOM
  if (!segments && !options?.targetLang) {
    segments = await tryDomTranscriptPanel();
    // The panel can display a different language than the requested track.
    if (segments) usedTarget = null;
  }

  if (!segments || segments.length === 0) {
    return {
      videoId,
      title,
      availableLanguages,
      selectedLanguageKey: usedTarget?.key || '',
      error: usedTarget?.isTranslated
        ? `Could not load translated captions for "${usedTarget.name}". Try selecting an original caption language.`
        : 'No transcript or captions were found for this video.',
    };
  }

  return {
    videoId,
    title,
    trackName: !usedTarget ? 'YouTube panel' : usedTarget.isTranslated ? `${usedTarget.name} (Translated)` : usedTarget?.name || '',
    availableLanguages,
    selectedLanguageKey: usedTarget?.key || '',
    segments,
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { extractTranscriptFromPage };
}
