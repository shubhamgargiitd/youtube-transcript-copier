# YouTube Transcript Copier 1.1

In Chrome, open `chrome://extensions`. If the extension is already loaded from this directory, click its reload icon. Otherwise enable Developer mode, click **Load unpacked**, and choose the directory containing manifest.json.

## Copy a transcript

Open a captioned YouTube video and click the extension icon. The suggested shortcut is **Alt+Shift+Y**. If another extension uses it, assign a shortcut at `chrome://extensions/shortcuts`.

Auto-copy is on by default. Opening the popup, changing language or output settings, and reloading captions will replace the clipboard on success. Turn off **Auto-copy** to copy manually. Highlight part of the preview for **Copy Selection**. Save always downloads the whole transcript.

- Use **Ctrl+F** inside the popup to find a phrase, including phrases split across captions. Click a result to seek, or press Enter for the first match. **Quote** copies the caption with a timestamped source link.
- Plain text, paragraphs and timestamped lines save as TXT. Markdown links each caption to the video. Include title & URL adds context to these formats.
- SRT and WebVTT use caption timings. Missing end times are estimated from the next start, capped at four seconds. Check timing before publishing subtitles.
- Language choices depend on YouTube. If a translation fails, the last working transcript stays available. The reload icon fetches fresh captions. When a video has no captions or transcript, this extension does not generate speech recognition.

## Privacy and local development

The extension uses activeTab when invoked. It reads the current YouTube page and can request captions from YouTube. It may briefly toggle captions or open the transcript panel during fallback. No analytics, background listener or third-party transcription service is included.

Chrome local extension storage holds preferences. Session storage holds up to three caption results for the last cached video and tab. Results more than five minutes old are not reused. Cached text may remain in session memory until replaced or the extension or browser restarts.

No build step or dependencies are required. Run `node --test` with Node.js 22 from this directory.
