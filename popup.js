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
  const timestampsToggle = document.getElementById('timestamps-toggle');
  const trackLabelEl = document.getElementById('track-label');
  const previewEl = document.getElementById('transcript-preview');
  const copyBtn = document.getElementById('copy-btn');
  const downloadBtn = document.getElementById('download-btn');

  let currentTranscript = null;
  let activeTabId = null;

  function setStatus(text, type) {
    statusBadge.textContent = text;
    statusBadge.className = `badge badge-${type}`;
  }

  function showError(message) {
    setStatus('Unavailable', 'error');
    messageBox.textContent = message;
    messageBox.classList.remove('hidden');
    contentArea.classList.add('hidden');
  }

  function hideError() {
    messageBox.textContent = '';
    messageBox.classList.add('hidden');
  }

  function setBusy(busy) {
    languageSelect.disabled = busy;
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

  function updatePreviewAndMeta() {
    if (!currentTranscript) return;
    const formatted = utils.formatTranscript(
      currentTranscript.segments,
      timestampsToggle.checked
    );
    previewEl.value = formatted;

    const wordCount = formatted ? formatted.split(/\s+/).filter(Boolean).length : 0;
    const lineCount = currentTranscript.segments.length;
    transcriptMetaEl.textContent = `${lineCount} segments · ${wordCount.toLocaleString()} words`;
  }

  async function copyCurrentTranscript(isAutoCopy = false) {
    if (!currentTranscript) return false;
    const text = utils.formatTranscript(
      currentTranscript.segments,
      timestampsToggle.checked
    );
    const copied = await copyToClipboard(text);

    if (copied) {
      setStatus('Copied!', 'success');
      copyBtn.textContent = 'Copied to Clipboard';
      setTimeout(() => {
        copyBtn.textContent = 'Copy Transcript';
      }, 1800);
    } else {
      setStatus(isAutoCopy ? 'Ready' : 'Copy Failed', 'ready');
      copyBtn.textContent = 'Copy Transcript';
    }
    return copied;
  }

  function downloadTranscript() {
    if (!currentTranscript) return;
    const text = utils.formatTranscript(
      currentTranscript.segments,
      timestampsToggle.checked
    );
    const safeTitle = utils.sanitizeFilename(currentTranscript.title || 'youtube-transcript');

    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = urlApi.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${safeTitle}.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    urlApi.revokeObjectURL(url);
  }

  async function runExtraction(extractOptions) {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: activeTabId },
      world: 'MAIN',
      func: extractTranscriptFromPage,
      args: [extractOptions],
    });

    if (result?.title) {
      videoTitleEl.textContent = result.title;
      videoInfo.classList.remove('hidden');
    }

    if (Array.isArray(result?.availableLanguages) && result.availableLanguages.length > 0) {
      populateLanguageSelect(result.availableLanguages, result.selectedLanguageKey);
    }

    if (!result || result.error) {
      showError(result?.error || 'Could not extract transcript for this video.');
      return false;
    }

    hideError();
    currentTranscript = result;
    trackLabelEl.textContent = result.trackName || '';
    contentArea.classList.remove('hidden');

    updatePreviewAndMeta();
    await copyCurrentTranscript(true);
    return true;
  }

  async function handleToggleChange() {
    await chrome.storage.local.set({ includeTimestamps: timestampsToggle.checked });
    updatePreviewAndMeta();
    await copyCurrentTranscript(false);
  }

  async function handleLanguageChange() {
    if (!activeTabId) return;
    const targetLang = utils.parseLanguageKey(languageSelect.value);
    if (!targetLang) return;

    await chrome.storage.local.set({ preferredLanguage: targetLang.languageCode });
    setStatus('Loading…', 'loading');
    setBusy(true);

    try {
      await runExtraction({ targetLang });
    } catch (err) {
      showError(err?.message || 'Failed to load the selected caption language.');
    } finally {
      setBusy(false);
    }
  }

  async function init() {
    const stored = await chrome.storage.local.get({
      includeTimestamps: false,
      preferredLanguage: '',
    });
    timestampsToggle.checked = Boolean(stored.includeTimestamps);

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url) {
      showError('Could not inspect the current browser tab.');
      return;
    }

    if (!utils.isSupportedYouTubeUrl(tab.url)) {
      showError('Open a YouTube video page to copy its transcript.');
      return;
    }

    activeTabId = tab.id;
    setBusy(true);
    try {
      await runExtraction({ preferredLanguage: stored.preferredLanguage || '' });
    } catch (err) {
      showError(err?.message || 'Failed to access the YouTube page.');
    } finally {
      setBusy(false);
    }
  }

  timestampsToggle.addEventListener('change', handleToggleChange);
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
