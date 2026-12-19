function createPopupController({
  document,
  chrome,
  navigator,
  utils,
  extractTranscriptFromPage,
  urlApi = URL,
}) {
  const statusBadge = document.getElementById('status-badge');
  const videoInfo = document.getElementById('video-info');
  const videoTitleEl = document.getElementById('video-title');
  const transcriptMetaEl = document.getElementById('transcript-meta');
  const languageRow = document.getElementById('language-row');
  const languageSelect = document.getElementById('language-select');
  const messageBox = document.getElementById('message-box');
  const contentArea = document.getElementById('content-area');
  const format = document.getElementById('format');
  const formatRow = document.getElementById('format-row');
  const source = document.getElementById('source');
  const auto = document.getElementById('auto');
  const query = document.getElementById('query');
  const results = document.getElementById('results');
  const count = document.getElementById('count');
  const refresh = document.getElementById('refresh');
  const trackLabelEl = document.getElementById('track-label');
  const previewEl = document.getElementById('transcript-preview');
  const copyBtn = document.getElementById('copy-btn');
  const downloadBtn = document.getElementById('download-btn');

  let currentTranscript = null;
  let activeTabId = null;
  let busy = false;
  let preferredLanguage = '';
  let cache = [];
  let lastRequest = {};
  let searchTimer;
  const isSubtitle = () => ['srt', 'vtt'].includes(format.value);
  const extension = () => isSubtitle() || format.value === 'md' ? format.value : 'txt';


  function setStatus(text, type) {
    statusBadge.textContent = text;
    statusBadge.className = `badge badge-${type}`;
  }

  function showError(message) {
    setStatus('Unavailable', 'error');
    messageBox.textContent = message;
    messageBox.classList.remove('hidden');
    if (currentTranscript) {
      languageSelect.value = currentTranscript.selectedLanguageKey;
      setStatus('Previous track', 'ready');
      return;
    }
    contentArea.classList.add('hidden');
  }

  function hideError() {
    messageBox.textContent = '';
    messageBox.classList.add('hidden');
  }

  function setBusy(busy) {
    for (const control of [languageSelect, format, auto, source, refresh, query]) {
      control.disabled = busy;
    }
    source.disabled = busy || isSubtitle();
    copyBtn.disabled = busy;
    downloadBtn.disabled = busy;
  }

  function populateLanguageSelect(availableLanguages, selectedKey) {
    if (!Array.isArray(availableLanguages) || availableLanguages.length === 0) {
      languageRow.classList.add('hidden');
      languageSelect.textContent = '';
      return;
    }

    languageSelect.textContent = '';
    const nativeLangs = availableLanguages.filter((l) => !l.isTranslated);
    const translatedLangs = availableLanguages.filter((l) => l.isTranslated);

    const appendOptions = (parent, list) => {
      for (const lang of list) {
        const opt = document.createElement('option');
        opt.value = lang.key;
        opt.textContent = lang.name;
        parent.appendChild(opt);
      }
    };

    if (translatedLangs.length > 0 && nativeLangs.length > 0) {
      const nativeGroup = document.createElement('optgroup');
      nativeGroup.label = 'Original Captions';
      appendOptions(nativeGroup, nativeLangs);
      languageSelect.appendChild(nativeGroup);

      const transGroup = document.createElement('optgroup');
      transGroup.label = 'Auto-Translate';
      appendOptions(transGroup, translatedLangs);
      languageSelect.appendChild(transGroup);
    } else {
      appendOptions(languageSelect, availableLanguages);
    }

    if (!selectedKey && currentTranscript) {
      const panelOption = document.createElement('option');
      panelOption.textContent = 'YouTube panel';
      panelOption.value = '';
      panelOption.disabled = true;
      panelOption.selected = true;
      languageSelect.appendChild(panelOption);
    }
    if (selectedKey && availableLanguages.some((l) => l.key === selectedKey)) {
      languageSelect.value = selectedKey;
    }

    languageRow.classList.remove('hidden');
  }

  async function copyToClipboard(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const helper = document.createElement('textarea');
      helper.value = text;
      helper.style.position = 'fixed';
      helper.style.opacity = '0';
      document.body.appendChild(helper);
      helper.focus();
      helper.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      helper.remove();
      return ok;
    }
  }

  async function seek(segment) {
    if (busy) return;
    try {
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: activeTabId },
        args: [currentTranscript.videoId, segment.startMs / 1000],
        func: (videoId, seconds) => {
          const url = new URL(location.href);
          const id = url.searchParams.get('v') || url.pathname.split('/')[2];
          const video = document.querySelector('ytd-reel-video-renderer[is-active] video') ||
            document.querySelector('#movie_player video, video');
          if (id !== videoId || !video || document.querySelector('.ad-showing')) return false;
          video.currentTime = seconds;
          return true;
        },
      });
      if (!result) throw new Error();
      setStatus('At ' + segment.timestamp, 'ready');
    } catch {
      setStatus('Cannot seek', 'error');
    }
  }

  function search() {
    clearTimeout(searchTimer);
    results.textContent = '';
    previewEl.setSelectionRange?.(0, 0);
    results.scrollTop = 0;
    count.textContent = '';
    if (!query.value.trim()) {
      results.classList.add('hidden');
      previewEl.classList.remove('hidden');
      copyBtn.textContent = 'Copy Transcript';
      return;
    }
    results.classList.remove('hidden');
    previewEl.classList.add('hidden');
    copyBtn.textContent = 'Copy Full Transcript';
    const matches = utils.findMatches(currentTranscript.segments, query.value);
    count.textContent = matches.length + (matches.length === 1 ? ' match' : ' matches');
    if (!matches.length) results.textContent = 'No matches. Try a shorter phrase.';
    let offset = 0;
    const more = document.createElement('button');
    more.textContent = 'Show more matches';
    function nextPage() {
      more.remove();
      for (const hit of matches.slice(offset, offset + 40)) {
        const row = document.createElement('button');
        row.title = 'Jump to ' + hit.segment.timestamp;
        for (const [tag, text] of [['time', hit.segment.timestamp], ['span', hit.before],
          ['mark', hit.match], ['span', hit.after]]) {
          const part = document.createElement(tag);
          part.textContent = text;
          row.appendChild(part);
        }
        row.addEventListener('click', () => seek(hit.segment));
        const quote = document.createElement('button');
        quote.className = 'quote';
        quote.textContent = 'Quote';
        quote.title = 'Copy caption with a timestamped video link';
        quote.setAttribute('aria-label', 'Copy quote and link at ' + hit.segment.timestamp);
        quote.addEventListener('click', async () => {
          if (busy) return;
          const url = utils.videoLink(currentTranscript.videoId, hit.segment.startMs);
          const ok = await copyToClipboard('“' + hit.quote + '”\n' + currentTranscript.title + '\n' + url);
          setStatus(ok ? 'Quote copied' : 'Copy failed', ok ? 'success' : 'error');
        });
        const pair = document.createElement('div');
        pair.className = 'match';
        pair.append(row, quote);
        results.appendChild(pair);
      }
      offset += 40;
      if (offset < matches.length) results.appendChild(more);
    }
    more.addEventListener('click', nextPage);
    nextPage();
  }

  function updatePreviewAndMeta() {
    if (!currentTranscript) return;
    const { segments, title, videoId } = currentTranscript;
    source.disabled = isSubtitle();
    source.parentElement.classList.toggle('hidden', isSubtitle());
    downloadBtn.textContent = 'Save .' + extension();
    const header = !isSubtitle() && source.checked && videoId
      ? title + '\n' + utils.videoLink(videoId) + '\n\n'
      : '';
    previewEl.value = header + utils.formatTranscript(segments, format.value, videoId);
    const words = segments.reduce((sum, seg) => sum + (seg.text.match(/\S+/g)?.length || 0), 0);
    transcriptMetaEl.textContent = segments.length + ' segments · ' + words.toLocaleString() + ' words';
  }

  async function copyCurrentTranscript(isAutoCopy = false) {
    if (!currentTranscript) return false;
    if (isAutoCopy && !auto.checked) {
      setStatus('Ready', 'ready');
      return false;
    }
    const { selectionStart, selectionEnd, value } = previewEl;
    const selection = !isAutoCopy && !query.value.trim() && selectionEnd > selectionStart;
    const copied = await copyToClipboard(selection ? value.slice(selectionStart, selectionEnd) : value);
    if (copied) setStatus('Copied!', 'success');
    else setStatus('Copy failed', 'error');
    return copied;
  }

  function downloadTranscript() {
    if (!currentTranscript) return;
    const text = previewEl.value;
    const safeTitle = utils.sanitizeFilename(currentTranscript.title || 'youtube-transcript');

    const mime = { vtt: 'text/vtt', srt: 'application/x-subrip', md: 'text/markdown' };
    const blob = new Blob([text], { type: (mime[extension()] || 'text/plain') + ';charset=utf-8' });
    const url = urlApi.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const lang = utils.parseLanguageKey(currentTranscript.selectedLanguageKey)?.languageCode;
    const suffix = isSubtitle() && lang ? '.' + utils.sanitizeFilename(lang) : '';
    link.download = safeTitle + suffix + '.' + extension();
    document.body.appendChild(link);
    link.click();
    link.remove();
    urlApi.revokeObjectURL(url);
  }

  function clearVideo() {
    clearTimeout(searchTimer);
    currentTranscript = null;
    activeTabId = null;
    lastRequest = {};
    for (const el of [videoInfo, languageRow, formatRow, contentArea]) el.classList.add('hidden');
  }

  // Cache only successful results in extension session memory. Never store caption URLs.
  async function runExtraction(options, force = false) {
    if (busy) return;
    busy = true;
    setBusy(true);
    hideError();
    setStatus('Loading…', 'loading');
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const videoId = utils.videoIdFromUrl(tab?.url);
      if (!tab?.id || !videoId) {
        clearVideo();
        throw new Error('Open a YouTube video page to copy its transcript.');
      }
      if (activeTabId !== tab.id || (currentTranscript && currentTranscript.videoId !== videoId)) {
        clearVideo();
        activeTabId = tab.id;
        options = { preferredLanguage };
      }
      const target = options.targetLang;
      const key = utils.buildLanguageKey(target);
      cache = cache.filter(entry => entry.tabId === tab.id && entry.data.videoId === videoId &&
        Date.now() - entry.time < 300000);
      const cached = !force && cache.find(entry => key ? entry.data.selectedLanguageKey === key :
        entry.preference === options.preferredLanguage);
      let result = cached?.data;
      if (!result) {
        const [frame] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          world: 'MAIN',
          func: extractTranscriptFromPage,
          args: [options],
        });
        result = frame?.result;
        const [latest] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (latest?.id !== tab.id || utils.videoIdFromUrl(latest.url) !== videoId ||
            (result?.videoId && result.videoId !== videoId)) {
          clearVideo();
          throw new Error('The video changed. Reload captions to continue.');
        }
      }
      if (!currentTranscript && result?.title && result?.error) {
        videoTitleEl.textContent = result.title;
        videoInfo.classList.remove('hidden');
        transcriptMetaEl.textContent = trackLabelEl.textContent = '';
        populateLanguageSelect(result.availableLanguages, result.selectedLanguageKey);
      }
      if (result?.error || !result?.segments?.length) {
        throw new Error(result?.error || 'No captions found. Try reloading captions.');
      }
      if (key && result.selectedLanguageKey !== key) {
        throw new Error('This caption track is unavailable. Try a different language.');
      }
      currentTranscript = result;
      lastRequest = options;
      if (target) {
        preferredLanguage = target.languageCode;
        savePreferences({ preferredLanguage });
      }
      if (force) cache = [];
      if (!cached || target) {
        const entry = { tabId: tab.id, time: cached?.time ?? Date.now(), data: result };
        const selected = utils.parseLanguageKey(result.selectedLanguageKey);
        if (!preferredLanguage || selected?.languageCode === preferredLanguage) {
          entry.preference = preferredLanguage;
        }
        cache = [entry, ...cache.filter(item => item.data.selectedLanguageKey !== result.selectedLanguageKey)].slice(0, 3);
        chrome.storage.session?.set({ transcriptCache: cache }).catch(() => {});
      }
      populateLanguageSelect(result.availableLanguages, result.selectedLanguageKey);
      videoTitleEl.textContent = videoTitleEl.title = result.title || 'YouTube video';
      trackLabelEl.textContent = result.trackName || '';
      for (const el of [videoInfo, formatRow, contentArea]) el.classList.remove('hidden');
      query.value = '';
      search();
      updatePreviewAndMeta();
      await copyCurrentTranscript(true);
    } catch (err) {
      showError(err?.message || 'Could not load captions. Reload the video and try again.');
    } finally {
      busy = false;
      setBusy(false);
    }
  }

  function savePreferences(settings) {
    chrome.storage.local.set(settings).catch(() => setStatus('Settings unsaved', 'error'));
  }

  async function handleToggleChange() {
    savePreferences({ format: format.value, includeSource: source.checked });
    updatePreviewAndMeta();
    await copyCurrentTranscript(true);
  }

  async function handleLanguageChange() {
    const targetLang = utils.parseLanguageKey(languageSelect.value);
    if (targetLang) await runExtraction({ targetLang });
  }

  async function init() {
    setBusy(true);
    const [stored, session] = await Promise.all([
      chrome.storage.local.get(['format', 'includeSource', 'autoCopy', 'includeTimestamps', 'preferredLanguage']).catch(() => ({})),
      chrome.storage.session?.get('transcriptCache').catch(() => ({})),
    ]);
    cache = session?.transcriptCache || [];
    preferredLanguage = stored.preferredLanguage || '';
    format.value = stored.format || (stored.includeTimestamps ? 'timestamps' : 'plain');
    source.checked = Boolean(stored.includeSource);
    auto.checked = stored.autoCopy !== false;
    await runExtraction({ preferredLanguage });
  }

  previewEl.addEventListener('selectionchange', () => {
    if (!query.value.trim()) {
      copyBtn.textContent = previewEl.selectionEnd > previewEl.selectionStart ? 'Copy Selection' : 'Copy Transcript';
    }
  });
  auto.addEventListener('change', () => {
    savePreferences({ autoCopy: auto.checked });
    setStatus(auto.checked ? 'Auto-copy on' : 'Auto-copy off', 'ready');
  });
  format.addEventListener('change', handleToggleChange);
  source.addEventListener('change', handleToggleChange);
  query.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(search, 90);
  });
  query.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      search();
      results.querySelector('button')?.click();
    }
  });
  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && currentTranscript) {
      event.preventDefault();
      query.focus();
      query.select();
    }
  });
  refresh.addEventListener('click', () => runExtraction(lastRequest, true));
  languageSelect.addEventListener('change', handleLanguageChange);
  copyBtn.addEventListener('click', () => copyCurrentTranscript(false));
  downloadBtn.addEventListener('click', downloadTranscript);

  return {
    init,
    handleToggleChange,
    handleLanguageChange,
    copyCurrentTranscript,
    downloadTranscript,
    getState: () => ({ currentTranscript, activeTabId }),
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { createPopupController };
} else {
  const controller = createPopupController({
    document,
    chrome,
    navigator,
    utils: globalThis.TranscriptUtils,
    extractTranscriptFromPage: globalThis.extractTranscriptFromPage,
  });
  controller.init();
}
